# On-device iOS signer

The website ships the generated files in `src/ios/wasm`. The repository stores the WebAssembly binary as `.wasm.gz` with its SHA-256 checksum. The development, build, check and test commands restore and verify the binary automatically. Running the website does not require Rust. Rebuilding those files requires Node.js 24 or newer, Git, a Rust toolchain with the `wasm32-unknown-unknown` target and `wasm-bindgen-cli` matching `0.2.128`.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.128 --locked
pnpm build:signer
pnpm test
pnpm build
```

The checked build used Rust `1.101.0`. `Cargo.lock` pins dependencies. `prepare.ts` fetches `jveko/zsign-rs` at revision `ecf3c3595832351217ebf85464bd89bd7da27b5f`, restores its core crate into the disposable `signer/target/zsign` directory, applies `browser.patch` and copies the public Apple certificates. `build.ts` compiles release WebAssembly and generates the JavaScript bindings, compressed binary and checksum. Rebuilds replace the generated assets. Keep changes to the upstream crate in `browser.patch` because preparation restores the pinned files.

The patch connects certificate validity checks to the browser clock, adds Apple G2/G3 roots and WWDR G6, supports P-384 profile certificate chains, restricts profile signer purposes, checks profile chains at their signed creation time, exposes the required parsers, uses Apple’s tagged entitlement dictionary ordering, validates executable file ranges and clears temporary PKCS#12 buffers. Signing uses the pinned library’s RSA or P-256 implementations.

## Operation

`src/ios/sign.ts` loads one identity and verifies each supplied profile before traversing the IPA. Every app and extension requires a matching profile. Development and ad hoc profiles must list registered devices; in-house enterprise profiles instead declare `ProvisionsAllDevices: true` and require an Apple Distribution identity. Device restrictions from any selected development or ad hoc profile still apply when other bundles use enterprise profiles. Existing entitlement requests must be authorized by each profile. Both the XML profile and its separately signed `DER-Encoded-Profile` must agree on signing permissions, distribution scope and certificate membership.

Resources are decompressed, CRC checked and hashed in chunks. Their compressed ZIP bytes are reused after validation. Executables are processed individually in WebAssembly, their previous signature is replaced, XML and DER entitlements are emitted, and the completed signature is checked before packaging. Signed code streams directly from WASM into ZIP compression in 64 KiB chunks. Compressed output is collected in small Blob batches. Patch-and-sign changes the executable in that same buffer, avoiding an intermediate patched IPA. New resource manifests cover the resulting nested code. The output contains the app bundle with fresh profiles and signatures. Outer archive metadata and stale signature files are excluded.

Existing CodeDirectories may contain supplementary pre-encryption hash tables. Their ranges must fit the directory, avoid its header and remain separate from the primary hash table. Reading that metadata does not decrypt an executable. Device executables must be unencrypted; new output still passes code-page, entitlement, resource and CMS verification.

The worker terminates on completion, failure, cancellation or page exit. Password and identity input buffers are cleared where possible. JavaScript strings, browser Blob backing storage and allocator copies prevent a secure-erasure guarantee. The patcher does not send signing inputs to a server or persist them in local storage, IndexedDB or cookies. Loading the worker and WebAssembly fetches application assets from the same deployment.

Apple Root CA, Apple Root CA G2 and G3 are the production trust anchors. Test trust is confined to a temporary copy built by the integration runner. There is no production switch for a custom trust anchor. Local verification does not check online revocation or guarantee Apple will install or launch the app.

## Supported inputs and limits

- An unencrypted, thin, little-endian ARM64 iOS device IPA with one app.
- Development or ad hoc profiles for registered devices, or enterprise profiles with `ProvisionsAllDevices: true`, retaining the original bundle IDs. App Store profiles are unsupported for direct installation.
- App extensions under `PlugIns`, frameworks under the app or extension’s `Frameworks` folder, and loose dynamic libraries in supported bundle locations.
- iOS extensions and frameworks may omit `CFBundlePackageType`. Extensions without it must declare `NSExtensionPointIdentifier` inside an `NSExtension` dictionary. Explicit conflicting types are rejected, and the original Info.plist bytes are preserved.
- One `.p12` or `.pfx` identity up to 4 MiB. Up to 64 profiles, at most 4 MiB each and 16 MiB together.
- Archives up to 100,000 entries, 1 GiB per entry and 4 GiB uncompressed total, subject to browser memory and ZIP32 output limits. Practical iPhone limits can be substantially smaller.

Watch apps, App Clips, symlinks, universal executables, encrypted binaries and unsupported nested code are rejected. This implementation does not change bundle IDs, grant unavailable entitlements or provide an installation mechanism.

## Integration tests

OpenSSL 3 is required in addition to the build tools.

```sh
pnpm test:signer
pnpm test:signer --real-ipa=/absolute/path/to/an/unpatched-Phoenix.ipa
```

The runner creates synthetic RSA and EC identities, signed XML and DER profiles and nested Mach-O fixtures. It builds a separate signer under a temporary directory and verifies development, ad hoc, enterprise, P-256, legacy PKCS#12, Unicode-password, empty-password, P-384-profile and Phoenix patch-and-sign outputs. A Discord-style fixture covers widget, notification and framework metadata without package types and checks that their Info.plist bytes remain unchanged. Enterprise runs cover an absent UDID and a UDID not listed in the profile. Mismatched XML and DER distribution flags are rejected. An independent TypeScript parser checks page hashes, special slots, executable ranges, entitlement agreement and resource seals. OpenSSL checks every output CMS signature. The production binary is separately checked for rejection of the synthetic identities and profiles and must remain unchanged throughout the run.

Temporary keys and IPAs are removed even on failure. Use `pnpm test:signer --keep` only to retain synthetic fixtures for debugging. The command prints their temporary location. These tests do not install trust on the host or prove native iOS installation.

The optional real-IPA check places the PhoenixFatClient and DiscordExtensionShared frameworks into the synthetic app, then patches, signs, compresses and independently verifies them. It verifies the large real code files without needing personal signing credentials. `--keep` also retains that input as `real-input.ipa` for a loopback browser test. The real app's installation and capability coverage require separate device testing.

## Third-party material

The upstream core is MIT licensed. Its license is preserved in [LICENSE.zsign](LICENSE.zsign). Rust dependency versions and license texts are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The added public Apple certificates are identified in [certificates/README.md](certificates/README.md).
