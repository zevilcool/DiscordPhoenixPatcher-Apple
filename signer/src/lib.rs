use der::Encode;
use sha1::Sha1;
use sha2::{Digest, Sha256};
use wasm_bindgen::prelude::*;
use x509_cert::Certificate;
use zeroize::Zeroizing;
use zsign_core::{CodeResourcesBuilder, SigningCredentials};

mod executable;
mod profile;

type Result<T> = std::result::Result<T, JsError>;

fn marker(cert: &Certificate, oid: &str) -> bool {
    cert.tbs_certificate
        .extensions
        .iter()
        .flatten()
        .any(|ext| ext.extn_id.to_string() == oid && ext.extn_value.as_bytes() == [5, 0])
}

#[wasm_bindgen]
pub struct Identity {
    credentials: SigningCredentials,
    #[wasm_bindgen(readonly)]
    pub development: bool,
}

#[wasm_bindgen]
impl Identity {
    #[wasm_bindgen(constructor)]
    pub fn new(p12: Vec<u8>, password: String) -> Result<Self> {
        let p12 = Zeroizing::new(p12);
        let password = Zeroizing::new(password);
        let credentials = SigningCredentials::from_p12(&p12, &password).map_err(|error| {
            let reason = error.to_string();
            JsError::new(if matches!(error, zsign_core::Error::InvalidPassword) {
                "Could not unlock the .p12. Check its password and try again."
            } else if reason.contains("expired") || reason.contains("not yet valid") || reason.contains("outside validity") {
                "The certificate or its issuer has expired or is not yet valid. Check the date on this device."
            } else {
                "Choose a valid Apple .p12 containing one iOS signing certificate and its private key."
            })
        })?;
        let development = marker(&credentials.certificate, "1.2.840.113635.100.6.1.2");
        let distribution = marker(&credentials.certificate, "1.2.840.113635.100.6.1.4");
        if development == distribution
            || credentials.cert_chain.len() != 2
            || !marker(&credentials.cert_chain[0], "1.2.840.113635.100.6.2.1")
            || credentials.team_id.as_deref().is_none_or(str::is_empty)
        {
            return Err(JsError::new(
                "An Apple Development or Apple Distribution certificate for iOS is required.",
            ));
        }
        Ok(Self {
            credentials,
            development,
        })
    }

    #[wasm_bindgen(getter)]
    pub fn team(&self) -> String {
        self.credentials.team_id.clone().unwrap_or_default()
    }

    #[wasm_bindgen(getter)]
    pub fn expires(&self) -> f64 {
        std::iter::once(&self.credentials.certificate)
            .chain(self.credentials.cert_chain.iter())
            .map(|cert| {
                cert.tbs_certificate
                    .validity
                    .not_after
                    .to_date_time()
                    .unix_duration()
                    .as_secs()
            })
            .min()
            .unwrap_or(0) as f64
            * 1000.0
    }

    pub fn certificate(&self) -> Result<Vec<u8>> {
        Ok(self.credentials.certificate.to_der()?)
    }
}

#[wasm_bindgen]
pub fn verify_profile(bytes: &[u8]) -> Result<Vec<u8>> {
    profile::verify(bytes)
}

#[wasm_bindgen]
#[derive(Default)]
pub struct Resources {
    builder: CodeResourcesBuilder,
    sha1: Sha1,
    sha256: Sha256,
}

#[wasm_bindgen]
impl Resources {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn update(&mut self, chunk: &[u8]) {
        self.sha1.update(chunk);
        self.sha256.update(chunk);
    }

    pub fn finish_file(&mut self, name: &str) -> Result<()> {
        let added = self.builder.add_file(
            name,
            self.sha1.finalize_reset().into(),
            self.sha256.finalize_reset().into(),
        );
        if !added {
            return Err(JsError::new("Unexpected signature metadata in the app."));
        }
        Ok(())
    }

    pub fn build(&self) -> Result<Vec<u8>> {
        Ok(self.builder.build()?)
    }
}
