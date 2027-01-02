# Native acceptance gate

Current live Phoenix integration state: unverified. Version 0.0.11 implements
an AppKit draft adapter, native settings menu and private jitless plugin host
for ClearURLs, SendTimestamps and Unindent. Its standalone macOS harness verifies
the documented input boundary and real plugin-worker round trip. The actual
Phoenix input methods and accessibility tree must still pass the manual checks
in ../DIRECT-LOADER.md. Native send/edit/reply semantic hooks remain unimplemented.

The supplied 0.0.9 report records a successful bootstrap after manual Finder
launch, while the UI remained blocked by the local rollout gate. Version 0.0.10
adds the main patcher's pinned client rollout changes before re-signing. The
0.0.10 report records matching bootstrap startup after a Darwin compiler fix,
now in the source. The tester reports a stable window and no No Access screen
in the current view. Signed-in channels remain unverified. It establishes no
message hooks or Vencord UI. See ../MAC-TEST-RESULTS-0.0.10.md.

The direct installer collects a build-specific constructor report after launch.
That report establishes bootstrap execution only, not a working UI or hooks.
See ../DIRECT-LOADER.md. Keep nativeHooksVerified false until the full gate below
has passed.

Version 0.0.3 adds scripts/native-gate.sh, which builds and signs a bridge dylib
and links it into our own test executable. Passing it proves that independent
test only. See MAC-BUILD.md for the separate companion app packager. Neither
tool loads code into Phoenix or sets nativeHooksVerified=true.

The Mac tester should first run scripts/probe-mac.sh and retain its report. The
report alone does not prove native integration. For the pinned app and each
subsequent supported executable, retain evidence for every check below before
changing nativeHooksVerified or adding capabilities:

- A correctly signed copied app launches with the loader and normal macOS
  protections enabled. The original app stays untouched.
- Native composition, send, edit and reply initialization hooks are identified
  with confirmed ABI, object lifetimes and thread ownership.
- ClearURLs changes a real outgoing send and edit once, with the server-visible
  content matching the transformed draft.
- NoReplyMention reads accurate channel/member snapshots, applies list/role and
  Shift behavior during reply initialization, and preserves manual overrides.
- SendTimestamps changes a real outgoing time shortcut once.
- Cancelled, failed, oversized and timed-out requests do not send, clear or
  corrupt the original draft. The user sees a retryable error.
- A stalled worker is terminated; late responses and old draft revisions cannot
  commit. An explicit retry uses a fresh request and worker.
- Draft edits, channel changes, reconnects, worker crashes and concurrent windows
  cannot apply a result to the wrong composition.
- Disabling/unloading the loader restores ordinary Phoenix behavior. The
  original signed app continues to launch normally.

Record fixture hashes, OS and hardware, signature verification, hook provenance,
test steps and observed results. Do not record account tokens or message content
from other users. Hook and loader implementation is gated on this native work;
the socket harness and comparison tests are not substitutes for it.
