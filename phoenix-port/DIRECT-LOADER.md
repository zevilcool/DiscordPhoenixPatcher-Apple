# Direct Phoenix loader 0.0.10

Version 0.0.10 combines the direct loader with the existing patcher's local
Phoenix rollout-gate patch. Versions 0.0.8 and 0.0.9 included the bootstrap without
changing the access experiment; the supplied 0.0.9 test still showed No Access.
The new installer patches the exact pinned build before re-signing the copy.
The tester reports No Access is absent from their current view. Full access to
signed-in channels still needs a separate check.

Version 0.0.9 fixes extraction of the original distribution ZIP, which includes
discord-packaging.json beside the app. That single metadata file is ignored;
the executable pin and original signature checks still apply. Use this installer
with the same original Phoenix download; there is no need to download it again.

This source installer builds a small native bootstrap library and adds it to a
new copy of Phoenix. It has no Sunbird dependency and downloads no plugins,
runtime, rules or installers. The bootstrap records startup metadata; it does
not enable any of the nine plugin logic ports yet.

The supplied 0.0.9 report records successful bootstrap execution after a manual
Finder launch. Automatic launch failed, and its window showed No Access. This
0.0.10 Mac report records matching bootstrap execution and a window that stays
open according to the tester. The compiler fix for O_NOFOLLOW in that report is
now applied to the source. The published original ZIP remains unchanged. See
MAC-TEST-RESULTS-0.0.10.md for the evidence and limits. Portable tests cover
the C report writer, installer failures, signing orchestration, exact gate
patches and Mach-O header changes. They do not establish signed-in client access
or working Vencord plugins.

## Run on the Mac

Requires an Apple silicon Mac, macOS 13 or later, Xcode Command Line Tools,
Python 3.9 or later, and an Apple signing identity with its private key in the
Mac's keychain. An ad hoc signature is insufficient for this integration path.
The earlier standalone bridge harness remains available for ad hoc tests.

1. Quit the old Vencord Phoenix Direct copy and extract Vencord-Phoenix-direct-loader-0.0.10.zip.
2. Double-click Install-Direct-Loader.command. It prints the scope before building.
3. If several signing identities exist, select one by number. Approve macOS's
   keychain access prompt if it appears during signing.
4. Drag the original Phoenix 2.0.102043 Apple silicon ZIP or unmodified app into
   the terminal and press Return. The changed app from the 0.0.7 report is not
   accepted; use the original archive supplied alongside this installer.
5. The installer creates ~/Applications/Vencord Phoenix Direct 0.0.10.app, verifies its
   signatures, and opens it with a separate development data profile.
   If automatic launch fails, open this exact copy through Finder and press
   Return in the installer to collect its startup report.
6. Send back the Vencord-Phoenix-direct-loader-*.zip written to your Desktop.
   If no Desktop directory exists, the report is written to your home directory.
   Include whether the No Access screen is gone after sign-in.

If there is no Apple signing identity, create an Apple Development certificate
in Xcode Settings > Accounts first. The installer stops before changing an app
when an identity is missing. It does not substitute an ad hoc signature.

For a terminal build without launching, from the extracted folder:

    python3 scripts/direct_loader.py --app "/path/to/original.zip"

Use --identity with the certificate name or identifier if several identities
exist. Use --output with a new .app path for another build; existing outputs
are never replaced. Add --launch to open the copy and collect a startup report.

## What this build changes

The original executable must match SHA-256
4b9163c7d778e63e56549e892d70b982886a978c10c50ce1d4854ee043297437.
Only a private staging copy is edited. A load command for
@executable_path/../Frameworks/libVencordPhoenix.dylib is placed in verified
zero-filled header padding. Existing sections and library ordinals are retained.
The two local rollout evaluators identified by the existing patcher are patched
using data/direct-access-gate.json. Their original bytes, executable ranges and
the expected result hash must match before any executable bytes change. The
combined loader and gate result is hashed again, then the copy is re-signed
before it is published. The manifest records the patcher's source hashes.

The copy has bundle identifier org.vencord.phoenix.direct.dev and uses
~/Library/Application Support/VencordPhoenix/direct-data through its signed
launch environment. Open it through Finder or this installer to apply that
environment. Sign in separately if needed. Original publisher identity,
keychain groups and profile-specific entitlements are removed from the copy.
Existing device permissions and required executable-memory entitlements are
retained per code object. The copied libraries and app must all verify with
the same Apple Team ID and hardened runtime. The installer adds no library
validation or DYLD environment exception.

## What the report establishes

Each compiled library has a random build identifier. The startup check only
accepts a private report with that identifier from a macOS library build in a
process whose executable name matches Phoenix. Portable C tests have a separate
build mode and cannot satisfy this check. Reports contain metadata and counters,
without message content, account identifiers, tokens or process memory.

bootstrapObserved means that the constructor ran in the matching process. It
does not establish that the window finished opening, login works, or plugins
work. nativeHooksVerified and phoenixAcceptanceVerified remain false, and
verifiedPhoenixPlugins remains zero. clientRolloutGatePatched records that the
declared binary changes were applied; clientRolloutGateVerifiedInPhoenix remains
false until the result has been observed in a Mac test. A missing startup report is reported as a
failure to observe the bootstrap; the signed app is retained for diagnosis.

Still required: confirmed native send/edit ABI and ownership, draft-preserving
cancellation, actual ClearURLs transformations, disable/unload behavior and the
other checks in native/ACCEPTANCE.md in the full development workspace. No Rust
function address or layout is guessed by this bootstrap.

To remove the prototype, delete its copied .app. Its separate data and startup
reports are under ~/Library/Application Support/VencordPhoenix; retain them if
you want to diagnose the build.
