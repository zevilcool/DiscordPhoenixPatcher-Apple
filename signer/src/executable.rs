use plist::Value;
use sha2::{Digest, Sha256};
use wasm_bindgen::prelude::*;
use zsign_core::{
    codesign::{
        build_der_entitlements_blob, build_entitlements_blob, build_requirements_blob,
        build_signature_blob,
        constants::{CS_EXECSEG_ALLOW_UNSIGNED, CS_EXECSEG_MAIN_BINARY, PAGE_SIZE},
        der::plist_to_der,
        verify::{
            der_entitlements_to_plist, parse_superblob, PageCheck, SignatureInputs,
            SpecialSlotCheck,
        },
        CodeDirectoryBuilder, SuperBlobBuilder,
    },
    crypto::cms,
    macho::{align_to, verify::verify_slice, writer::prepare_code_in_place, ArchSlice, MachOFile},
};

use crate::{Identity, Resources, Result};

const MAX_ENTITLEMENTS: usize = 256 * 1024;

#[wasm_bindgen]
pub struct Executable {
    bytes: Vec<u8>,
    size: usize,
}

fn validate(file: &MachOFile) -> Result<&ArchSlice> {
    let slice = &file.slices()[0];
    let meta = &slice.metadata;
    if file.is_fat() || slice.cpu_type != 0x0100_000c || !slice.is_64 || meta.is_big_endian {
        return Err(JsError::new(
            "Choose a single-architecture ARM64 iOS device build.",
        ));
    }
    if slice.encryption.is_some_and(|e| e.cryptid != 0) {
        return Err(JsError::new("Encrypted iOS executables are unsupported."));
    }
    let (_, start, vm_size, length) = meta
        .linkedit_cmd
        .ok_or_else(|| JsError::new("Missing __LINKEDIT segment."))?;
    if slice.text_segment_size == 0
        || slice
            .text_segment_fileoff
            .saturating_add(slice.text_segment_size)
            > start
        || start < meta.max_load_cmd_end as u64
        || start > slice.code_length as u64
        || length > vm_size
        || start.checked_add(length) != Some(slice.size as u64)
        || slice
            .code_length
            .checked_add(slice.code_sig_size.unwrap_or(0) as usize)
            != Some(slice.size)
    {
        return Err(JsError::new("Invalid __LINKEDIT or code signature range."));
    }
    Ok(slice)
}

#[wasm_bindgen]
impl Executable {
    #[wasm_bindgen(constructor)]
    pub fn new(size: usize) -> Result<Self> {
        if !(32..=1024 * 1024 * 1024).contains(&size) {
            return Err(JsError::new("Unsupported executable size."));
        }
        let mut bytes = Vec::new();
        let extra = size.div_ceil(PAGE_SIZE) * 32 + MAX_ENTITLEMENTS * 2 + 65536;
        bytes
            .try_reserve_exact(size + extra)
            .map_err(|_| JsError::new("Not enough memory to sign this executable."))?;
        Ok(Self { bytes, size })
    }

    pub fn append(&mut self, chunk: &[u8]) -> Result<()> {
        if self.bytes.len() + chunk.len() > self.size {
            return Err(JsError::new("Executable exceeds its declared size."));
        }
        self.bytes.extend_from_slice(chunk);
        Ok(())
    }

    // Borrowed only between calls into WASM. A subsequent allocation may move it.
    pub fn address(&self) -> usize {
        self.bytes.as_ptr() as usize
    }

    pub fn entitlements(&self, offset: usize) -> Result<Vec<u8>> {
        let signature = self
            .bytes
            .get(offset..)
            .ok_or_else(|| JsError::new("Invalid code signature offset."))?;
        requested_entitlements(signature)
    }

    pub fn seal(&self, parent: &mut Resources, name: &str) -> Result<()> {
        parent.update(&self.bytes);
        parent.finish_file(name)
    }

    pub fn sign(
        &mut self,
        identity: &Identity,
        id: &str,
        info: &[u8],
        resources: &[u8],
        xml: &[u8],
    ) -> Result<usize> {
        if self.bytes.len() != self.size
            || info.is_empty() != resources.is_empty()
            || xml.len() > MAX_ENTITLEMENTS
        {
            return Err(JsError::new(
                "Incomplete executable, bundle resources or oversized entitlements.",
            ));
        }
        let file = MachOFile::parse(std::mem::take(&mut self.bytes))?;
        let slice = validate(&file)?.clone();
        if slice.is_executable == xml.is_empty() || (slice.is_executable && info.is_empty()) {
            return Err(JsError::new(
                "Only app and extension executables may carry entitlements.",
            ));
        }
        let credentials = &identity.credentials;
        let mut flags = 0;
        let mut xml_blob = Vec::new();
        let mut der_blob = Vec::new();
        if slice.is_executable {
            flags = CS_EXECSEG_MAIN_BINARY;
            let ent: plist::Dictionary = plist::from_bytes(xml)?;
            if ent.get("get-task-allow").and_then(Value::as_boolean) == Some(true) {
                flags |= CS_EXECSEG_ALLOW_UNSIGNED;
            }
            xml_blob = build_entitlements_blob(xml);
            der_blob = build_der_entitlements_blob(&plist_to_der(xml)?);
        }

        let mut bytes = file.into_data();
        let pages = slice.code_length.div_ceil(PAGE_SIZE);
        let reserve = align_to(
            pages * 32
                + id.len()
                + 1024
                + xml_blob.len()
                + der_blob.len()
                + cms::estimate_cms_size(credentials),
            16,
        );
        let end = align_to(slice.code_length, 16) + reserve;
        bytes.resize(end, 0);
        prepare_code_in_place(&mut bytes, &slice.metadata, slice.code_length, reserve)?;

        let requirements = build_requirements_blob();
        let mut directory = CodeDirectoryBuilder::new(id, &bytes)
            .team_id(identity.team())
            .exec_seg_base(slice.text_segment_fileoff)
            .exec_seg_limit(slice.text_segment_size)
            .exec_seg_flags(flags)
            .requirements_hash(Sha256::digest(&requirements).to_vec());
        let mut signature = SuperBlobBuilder::new().requirements(requirements);
        if !info.is_empty() {
            directory = directory
                .info_hash(Sha256::digest(info).to_vec())
                .resources_hash(Sha256::digest(resources).to_vec());
        }
        if slice.is_executable {
            directory = directory
                .entitlements_hash(Sha256::digest(&xml_blob).to_vec())
                .der_entitlements_hash(Sha256::digest(&der_blob).to_vec());
            signature = signature.entitlements(xml_blob).der_entitlements(der_blob);
        }
        let mut hashes = Vec::with_capacity(pages * 32);
        for page in bytes.chunks(PAGE_SIZE) {
            hashes.extend_from_slice(&Sha256::digest(page));
        }
        let cd = directory.build_sha256_from_hashes(&hashes);
        let cms = cms::sign_code_directory(&cd, credentials, None, &Sha256::digest(&cd).into())?;
        let blob = signature
            .code_directory_sha256(cd)
            .cms_signature(build_signature_blob(&cms))
            .build();
        if blob.len() > reserve {
            return Err(JsError::new(
                "The code signature is too large for the executable.",
            ));
        }
        bytes.extend_from_slice(&blob);
        bytes.resize(end, 0);

        let file = MachOFile::parse(bytes)?;
        let signed = validate(&file)?;
        let input = SignatureInputs {
            info_plist: (!info.is_empty()).then_some(info),
            code_resources: (!resources.is_empty()).then_some(resources),
        };
        let report = verify_slice(file.data(), signed, &input)?;
        let matched = |slot| report.special_slots.get(slot) == Some(&SpecialSlotCheck::Matched);
        if !report.is_valid()
            || report.adhoc
            || report.identifier.as_deref() != Some(id)
            || report.pages != PageCheck::Matched
            || !matched(1)
            || (!info.is_empty() && !(matched(0) && matched(2)))
            || (slice.is_executable && !(matched(4) && matched(6)))
            || !report.cms.is_some_and(|cms| {
                cms.valid && cms.anchored && cms.signer_ou == credentials.team_id
            })
        {
            return Err(JsError::new("Could not verify the new code signature."));
        }
        self.bytes = file.into_data();
        Ok(end)
    }
}

fn requested_entitlements(signature: &[u8]) -> Result<Vec<u8>> {
    let blob = parse_superblob(signature)?;
    let mut requested = None;
    for entry in blob.entries {
        if !matches!(entry.slot, 5 | 7) {
            continue;
        }
        if entry.payload().len() > MAX_ENTITLEMENTS {
            return Err(JsError::new("Oversized app entitlements."));
        }
        let value: Value = if entry.slot == 5 {
            plist::from_bytes(entry.payload())?
        } else {
            der_entitlements_to_plist(entry.payload())?
        };
        if !matches!(value, Value::Dictionary(_))
            || requested.as_ref().is_some_and(|old| old != &value)
        {
            return Err(JsError::new("The app’s XML and DER entitlements disagree."));
        }
        requested = Some(value);
    }
    let mut buf = Vec::new();
    if let Some(value) = requested {
        value.to_writer_xml(&mut buf)?;
    }
    Ok(buf)
}
