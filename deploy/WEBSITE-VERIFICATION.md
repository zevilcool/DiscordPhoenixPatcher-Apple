# Website download verification

Checked January 1, 2027, on Linux with Node.js 24 and Chromium at 390 × 844.

| Flow                                  | Result                                                                                                                                                                |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iPhone automatic download             | The browser fetched the provider IPA, verified its SHA-256, patched the app and saved an IPA without a user upload. Its output matched the CLI byte for byte.         |
| iPhone archive                        | ZIP integrity passed. Only the PhoenixFatClient and DiscordExtensionShared binaries changed; all other file contents were preserved.                                  |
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

The generated iOS output was 111,760,593 bytes:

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
