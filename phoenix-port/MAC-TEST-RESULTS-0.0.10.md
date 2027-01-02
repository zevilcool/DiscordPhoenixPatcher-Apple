# Direct loader 0.0.10 Mac report

The January 2, 2027 report ZIP has SHA-256:
72c19e22d34e06bd0d33a5d2957e16c9d1f363e86ce6b636749b47a9917666df

The report records bootstrap execution in the Phoenix executable, matching
build ID 49533ced6ffee9a77103622f0265d5ed. The tester confirmed that the app
opens and stays open, with the earlier No Access screen absent in their current
view. Their answer did not distinguish a sign-in page from signed-in channels.
Full post-sign-in access remains unverified.

The tester also reported no Vencord settings or plugins. This matches the
implementation: the native library writes startup metadata only. It implements
no plugin runtime, native message hooks or settings UI. Reinstalling this same
build cannot enable those missing features.

| Check | Supplied evidence |
| --- | --- |
| Mac | ARM64, macOS 27.2.1 |
| Original executable | Matches the pinned Phoenix 2.0.102043 hash |
| Combined patch | Hash and both rollout offsets match the local fixture check |
| Compilation | Succeeds after the tester's three-line Darwin feature-macro fix |
| Signatures | Deep strict verification; 26 code objects, same team and hardened runtime reported |
| Loader | Library hash matches the build record; matching native startup report |
| Window | Tester says it opens and stays open |
| No Access | Tester reports it is absent from the current view |
| Signed-in channels | Not separately confirmed |
| Process path and windows | Queries unavailable; window behavior relies on tester confirmation |
| Automatic launch | Not attempted during this collection; app was already open |
| Local regression tests | 37 passing tests reported by the tester's workspace |
| Original apps | 610 checked files unchanged; previous 0.0.9 copy absent from its former path |
| Vencord | Zero verified plugins; no native message hooks or settings UI |

The original C source defines _POSIX_C_SOURCE, which hid O_NOFOLLOW in the
tester's macOS headers. Their attached patch defines _DARWIN_C_SOURCE on Apple
platforms before the headers. That fix is now applied to the development source,
retaining every O_NOFOLLOW use and the existing signature and executable checks.
The published original 0.0.10 ZIP remains unchanged.
The 19 local direct-loader regression tests pass after this source change,
including portable C compilation, private reports and symlink rejection. This
Linux run does not independently verify compilation against the macOS SDK.

Versions 0.0.9 and 0.0.10 share the separate direct-data development profile.
The tester reports a private pre-test backup; no account data is in this report.
Do not delete that shared profile when removing one test app.

The supplied signing and Mac observations have not been independently
reproduced in this Linux workspace. This report establishes progress on
bootstrap startup and records the tester's access observation. It does not
establish a working Vencord integration. nativeHooksVerified and
phoenixAcceptanceVerified remain false; verifiedPhoenixPlugins remains zero.

The next integration gate is a verified Phoenix adapter connecting actual
composition, send/edit and reply events to the plugin host, with correct thread
ownership, draft retention and disable/unload behavior. The existing companion
settings window and synthetic host tests do not supply those native hooks.
