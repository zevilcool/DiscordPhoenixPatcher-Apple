use plist::{Dictionary, Value};
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use wasm_bindgen::JsError;
use zsign_core::{
    codesign::verify::der_entitlements_to_plist, crypto::cms_verify::verify_cms_envelope,
};

use crate::Result;

fn content(bytes: &[u8]) -> Result<Vec<u8>> {
    let invalid = || JsError::new("Expected an intact iOS provisioning profile signed by Apple.");
    let envelope =
        verify_cms_envelope(bytes, Some(OffsetDateTime::now_utc())).map_err(|_| invalid())?;
    if !envelope.report.valid || !envelope.report.anchored || envelope.report.chain.len() != 3 {
        return Err(invalid());
    }
    envelope.content.ok_or_else(invalid)
}

pub fn verify(bytes: &[u8]) -> Result<Vec<u8>> {
    if bytes.is_empty() || bytes.len() > 4 * 1024 * 1024 {
        return Err(JsError::new(
            "Expected an intact iOS provisioning profile of up to 4 MiB.",
        ));
    }
    let xml = content(bytes)?;
    let outer: Dictionary = plist::from_bytes(&xml)
        .map_err(|_| JsError::new("The provisioning profile content is invalid."))?;
    let embedded = outer
        .get("DER-Encoded-Profile")
        .and_then(Value::as_data)
        .filter(|bytes| !bytes.is_empty())
        .ok_or_else(|| {
            JsError::new(
                "Download a current profile from Apple with its signed DER-Encoded-Profile.",
            )
        })?;
    let der = content(embedded)?;
    if der.first() != Some(&0x31) {
        return Err(JsError::new(
            "The authoritative provisioning profile has an unsupported format.",
        ));
    }
    let value = der_entitlements_to_plist(&der)?;
    let inner = value
        .as_dictionary()
        .ok_or_else(|| JsError::new("The authoritative provisioning profile is invalid."))?;
    for key in [
        "ApplicationIdentifierPrefix",
        "CreationDate",
        "ExpirationDate",
        "Platform",
        "TeamIdentifier",
        "Entitlements",
        "ProvisionedDevices",
        "ProvisionsAllDevices",
        "UUID",
        "Version",
        "PPQCheck",
    ] {
        if outer.get(key) != inner.get(key) {
            return Err(JsError::new(&format!(
                "The profile's XML and DER {key} values disagree. Download the profile again."
            )));
        }
    }
    let certificates = outer
        .get("DeveloperCertificates")
        .and_then(Value::as_array)
        .ok_or_else(|| JsError::new("The profile has no signing certificates."))?;
    let hashes = certificates
        .iter()
        .map(|cert| {
            cert.as_data()
                .map(|bytes| Value::Data(Sha256::digest(bytes).to_vec()))
        })
        .collect::<Option<Vec<_>>>()
        .ok_or_else(|| JsError::new("The profile's signing certificates are invalid."))?;
    if inner.get("DeveloperCertificates") != Some(&Value::Array(hashes)) {
        return Err(JsError::new(
            "The profile's XML and DER signing certificates disagree.",
        ));
    }
    Ok(xml)
}
