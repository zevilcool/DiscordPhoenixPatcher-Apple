# Public Apple certificates

These DER certificates are public verification material from [Apple’s certificate authority](https://www.apple.com/certificateauthority/). They contain no private keys.

| File                 | Purpose                                                  | Expires    |
| -------------------- | -------------------------------------------------------- | ---------- |
| `AppleRootCA-G2.cer` | Apple Root CA G2 trust anchor                            | 2039-04-30 |
| `AppleRootCA-G3.cer` | Apple Root CA G3 trust anchor                            | 2039-04-30 |
| `AppleWWDRCAG6.cer`  | WWDR G6 intermediate for compatible developer identities | 2036-03-19 |

The pinned upstream core also includes the legacy Apple Root CA and WWDR intermediates. `apple-ca.rs` includes the additional certificates at build time. Updating trust material requires a source change, rebuild and review. The browser does not fetch replacement roots or intermediates while handling signing files.
