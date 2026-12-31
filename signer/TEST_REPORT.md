# iOS signing verification

Checked on December 31, 2026, on Linux with Node.js 24 and the VM's Chromium browser. Browser checks used a 390 × 844 viewport. These results cover synthetic inputs; they do not establish native iPhone compatibility.

| Check                | Result                                                                                                                                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`          | All 32 regression tests passed; type checking and formatting passed. The generated WASM bindings have two unused-variable hints.                                                                      |
| `pnpm build`         | Production website built successfully.                                                                                                                                                                |
| `pnpm test:signer`   | All 16 signing integration checks passed, covering nine input variants and independently verifying 36 executable signatures with OpenSSL.                                                             |
| Production trust     | The production browser signer rejected the synthetic identity and cleared the selected certificate, profiles and password.                                                                            |
| Cancellation         | The worker terminated, signing credentials and UDID cleared, and the form became available again. Inputs stayed disabled while processing; Cancel remained available.                                 |
| Patch and sign       | The browser generated `Phoenix-patched-signed.ipa`. Independent verification passed for its executable signature, code page and resource seal.                                                        |
| Sign only            | A compressed archive containing four nested executables was signed with device coverage checked. Independent verification passed for all four signatures, eight code pages and 20 resource seals.     |
| Save                 | Clicking Save downloaded the signed IPA. Its SHA-256 matched the browser's output Blob.                                                                                                               |
| Share                | Mocked Web Share calls received the expected file. Cancellation showed no error; failure retained the save link and displayed a fallback message. The option was absent when sharing was unavailable. |
| Page exit and layout | Page-exit cleanup removed the download and signing credentials. The phone-width page had no horizontal overflow.                                                                                      |

Successful browser signing used a temporary site copy with the integration test trust anchors. It was served only on loopback. The production source and built WASM retained their Apple-only trust anchors.

Source-package checks also verified automatic restoration of a missing or damaged generated WASM file. The restored binary has the same SHA-256 as the browser-tested signer. Invalid compressed data and mismatched checksums are rejected before an output file is written.

## Native device checks still required

Use a genuine Apple identity and profiles supplied by the developer team, plus an authorized, unencrypted ARM64 device IPA.

1. Open a trusted HTTPS deployment in Safari on the target iPhone. Choose **iOS**, turn off **Remove account restriction**, and turn on **Sign on this device**.
2. Select the IPA, identity and profiles for the app and every extension. Enter the password and registered device UDID, then tap **Sign IPA**.
3. Save the IPA to Files and, when offered, test the native Share sheet. Install through the team's supported distribution method. Check launch, extensions, voice and notifications.
4. Repeat with **Remove account restriction** enabled and a supported Phoenix development build.
5. Check cancellation and a wrong-password failure. Confirm that the password, certificate, profiles and UDID clear before retrying.

Safari's native save/share behavior, installation, launch, revocation and practical memory limits remain unverified. Signing requires existing credentials and profiles; this project does not create them or provide an installation service. Four-platform VM testing remains stopped at the user's request.
