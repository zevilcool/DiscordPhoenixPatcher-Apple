# Website download verification

Checked January 1, 2027, on Linux with Node.js 24 and Chromium at 390 × 844.

| Flow                                  | Result                                                                                                                                                                |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iPhone automatic download             | The browser fetched the provider IPA, verified its SHA-256, patched the app and saved an IPA without a user upload. Its output matched the CLI byte for byte.         |
| Initial iPhone archive                | ZIP integrity passed. At this stage only the PhoenixFatClient and DiscordExtensionShared binaries changed; the device metadata correction is documented below.        |
| Android automatic download            | The browser fetched the latest alpha parts, merged and patched them, signed the APK and offered installation steps. Android apksigner verified APK v2 signing.        |
| Windows x64, Linux x64, macOS ARM64   | Each browser worker fetched the source from the public backend, patched and packaged it, and saved a ZIP. ZIP integrity passed.                                       |
| Windows ARM64, Linux ARM64, macOS x64 | The same website packaging function processed the backend response and produced ZIPs with valid archive integrity.                                                    |
| Source verification                   | All six desktop packages passed the size and SHA-256 checks from Discord’s manifest. The iOS source passed both server and browser checksum verification.             |
| Phone layout                          | No horizontal overflow on the iOS or Android tab. Android defaults to automatic downloading; local file selection is optional.                                        |
| Cancellation                          | Cancelling iPhone processing terminates the worker and restores the download button. Desktop and Android expose the same worker cancellation.                         |
| API                                   | Public HTTPS health, Pages CORS headers and an exact 32-byte IPA range response passed. Arbitrary download URLs, invalid targets and unapproved origins are rejected. |

The browser Android build was Discord Alpha 361212, package com.discord.phoenix,
ARM64 and English. Desktop builds were development 2.0.102043 except Linux
ARM64, which Discord’s manifest resolved to 2.0.2. The Mac packages reported
the existing warning about an older Media Engine helper name.

The iOS source was Discord 358.0 (125070), requiring iOS 18.0 or later:

    3dc2d33a680757bc30d83033e97cc63b828155b755d892bf9a209b7e441a2cf8

The initial iOS output, before the device metadata correction, was 111,760,593 bytes:

    9c3ab85512175c0a401918079aa49eca67887d10e147998ea0cefe5ca15f3dfb

The regression suite passed 38 checks. The separate signing integration suite
passed all 16 checks with disposable identities and independent OpenSSL
verification. Production signing trust assets remained unchanged. Both the
full website build and Pages build passed; type checking reported no errors
and the two existing hints in generated signer bindings.

These checks cover fetching, patching, packaging and static verification.
They do not establish physical iPhone or Android installation, native Safari
memory limits, macOS re-signing or application launch. iPhone signing still
requires the user’s supported installer or their own identity and profiles.
Patched Mac bundles need a valid local signature. No Vencord port is bundled
in these downloads.

## Enterprise signing and pinned ESign guide

The January 1, 2027 update adds enterprise profiles with signed
`ProvisionsAllDevices: true`. They require an Apple Distribution identity but
do not require a device list or UDID. Development and ad hoc device restrictions
still apply to any app or extension using those profiles. The result identifies
enterprise signing and does not claim to have checked a registered-device list.

All 40 regression tests and 18 signing integration checks passed. Synthetic
enterprise fixtures signed the app, extension, nested framework and dynamic
library with both a blank UDID and an unlisted UDID. Independent OpenSSL and
archive checks passed. Mismatched signed XML/DER distribution flags were
rejected. Production signing WASM and trust assets remained unchanged. Both
website builds passed; type checks had no errors or warnings.

The pinned ESign guide covers signing inside ESign and using the same valid
signing files in Safari. The tester’s named certificate and profile were not
provided, so their validity and app permission coverage have not been checked.
Physical iPhone signing, installation and launch remain unverified.

## Discord extension and framework metadata

The January 1, 2027 fix addresses `Invalid XPC! bundle type` for
`com.hammerandchisel.discord.LockscreenWidget`. Discord 358.0 omits
`CFBundlePackageType` in LockscreenWidget, NotificationService and
PhoenixFatClient.framework. The signer now accepts those omissions in its
supported iOS bundle layouts. Extensions without a package type must have
an `NSExtension` dictionary with a valid `NSExtensionPointIdentifier`.
Explicit conflicting types and missing main-app types remain rejected.
Info.plist bytes are preserved.

Bundle traversal passed against the real source, browser-patched and
automatic-patched IPAs: each contains four extensions and eight frameworks.
The automatic IPA's 13 bundled code files also had the expected ARM64
executable or dynamic-library headers. These checks do not sign the real
IPA with the tester's credentials.

All 43 regression tests and 19 signing integration checks passed. The new
integration fixture signed six nested executables, including widget and
notification extensions and a framework without package types. Independent
verification checked ten code pages, 34 resource seals and every CMS
signature; the original Info.plist bytes were preserved. Production signing
WASM and trust assets remained unchanged. Type checking reported no errors
or warnings and the two existing generated-binding hints.
Both the production website build and GitHub Pages build passed.

## Large iPhone signing tasks and worker failures

The tester reported a stopped worker on an iPhone 12 Pro Max running iOS
27.2.1. The previous handler discarded the underlying error and last progress
step. Worker errors and result-deserialization failures now retain that step,
clear signing credentials and restore the form. An ESign guide link remains
available. The exact native termination has not been reproduced on that phone.

Signed executables now stream directly from WASM into ZIP compression. Output
is collected in small Blob batches, and patch-and-sign uses the existing
executable buffer instead of building an intermediate patched IPA. The
patch-only path reads each changed executable into one buffer and streams its
compression. These changes remove avoidable full-file copies and uncompressed
signed-code Blobs; they do not establish Safari's peak memory usage.

The real framework test also exposed existing CodeDirectories with
supplementary pre-encryption hash tables. The parser now checks their bounds
and separation from primary hashes. New signatures still pass independent
code-page, entitlement, resource and OpenSSL CMS checks. Production Apple
trust anchors are unchanged, and production rejects synthetic identities.

All 46 regression tests and 20 signing integration checks passed. Real
PhoenixFatClient and DiscordExtensionShared binaries were patched and signed
inside the synthetic app; 24,848 code pages verified. The largest signed code
file was 101,370,448 bytes and compressed to 45,454,072 bytes. The compressed
code and resource seals independently verified.

At 390 pixels wide, Chromium completed patch-and-sign for the 47.6 MB fixture
containing those real frameworks. That browser check used temporary synthetic
trust in a loopback-only site copy. Simulated worker and result-decoding
failures retained the last signing step, cleared credentials, restored form
controls and caused no horizontal overflow. Production assets retained the
Apple trust anchors. Physical Safari signing, installation and launch still
require testing on the reported iPhone.

## iPhone device-list rejection

SideInstaller rejected the tester’s iPhone with `DeviceNotSupportedByThinning`.
The pinned Discord 358.0 source and previous patched output both list 82
non-iPhone devices in `UISupportedDevices`, excluding the compatibility IDs
`iPhone13,4` and `iPhone12,5` shown in the tester’s error. The main app already
declares `UIDeviceFamily: [1, 2]`. Its executable and Phoenix frameworks are
ARM64 iPhoneOS binaries. This establishes the metadata rejection; it does not
establish that the iPad-thinned resources are complete for iPhone.

The four compiled asset catalogs were inspected through their BOM rendition
tables. The main catalog contains 1,502 renditions: 1,400 universal and 102
iPad-specific, with 1× and 2× scales. PhoenixFatClient contains 166 universal
renditions, including four at 3×. The widget and share catalogs contain 96
and 11 universal renditions respectively. These observations are limited to
packaged assets, without an original universal archive for comparison. No
missing assets were reconstructed. No replacement iPhone/universal provider
build was established.

Only for the exact pinned source checksum, the patcher removes
`UISupportedDevices` before signing. It retains device families, minimum iOS,
required capabilities and every other plist value. The direct Safari signer
uses the corrected bytes for both the emitted plist and signature seals.
Unknown source IPAs that exclude iPhone are rejected. Model-limited iPhone
sources retain their list and report that the exact hardware was not checked.
Checksum results are cached per immutable Blob so automatic downloading and
metadata preparation do not allocate a second full-file hashing buffer.

The new output is `Discord-Phoenix-358.0-iphone-test.ipa`, 111,764,141 bytes:

    d2d28d10a060ea5fab0761cb6f29dec35c5ba0b15aaec2fc46000d964a286990

ZIP integrity passed. Comparison against the original source found exactly
three changed files: the main Info.plist and the two existing Phoenix patch
targets. All other files, including assets, are byte-for-byte unchanged. The
signing bundle tree prepares the same corrected plist and still discovers
four extensions and eight frameworks.

All 50 regression checks passed with `PHOENIX_TEST_IPA` pointing to the real
source, including the checksum mismatch, unknown iPad source and real archive
comparison cases. All 21 signing integration checks passed with independent
code-page, metadata, resource and CMS verification. Those signing checks use
synthetic identities; the real frameworks are inside a synthetic app. The
tester’s full app has not been signed with their credentials. Production WASM
and Apple trust anchors are unchanged. Type checking has no errors or warnings
and the two existing generated-binding hints. Both website builds passed.

At a 390-pixel viewport, Chromium downloaded the source through the public
backend and generated the new IPA. The saved browser output exactly matched
the CLI checksum above. The test-build warning and recovery guide were
visible. Uploading the older patched IPA produced the expected thinning
rejection and fresh-download instruction. Neither result caused horizontal
overflow. This browser check does not simulate Safari’s native installer.

The download and guide explicitly identify this as an iPhone test build.
Testers must discard older imported IPAs, download the new file and sign that
file again. Physical iPhone installation, complete asset compatibility and
application launch remain unverified.
