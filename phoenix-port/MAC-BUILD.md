# macOS development gate and companion packaging

Version 0.0.8 adds a separate [direct loader source installer](DIRECT-LOADER.md).
It builds a bootstrap in a new signed Phoenix copy and collects startup evidence.
Its macOS compilation and launch still need verification; it enables no plugins.

Version 0.0.7 includes a single automated test batch, an AppKit launcher, a
runtime-bundling packager, and a signed bridge-library test. The macOS source is uncompiled on the Linux development
machine. These are build inputs for a Mac tester, not a prebuilt app or a
working native Phoenix loader.

Use an Apple silicon Mac, Xcode Command Line Tools, Node.js 24 for ARM64, and
pnpm for a source checkout. The tester ZIP includes portable development tools.
From the extracted phoenix-port directory, one command runs the available checks:

```sh
bash scripts/test-all-mac.sh "/Applications/Discord Development.app"
```

Send back the report ZIP printed at the end. See [TEST-ALL.md](TEST-ALL.md) for
report fields, prerequisites, optional arguments and exit codes. The automated
logic tests cover nine partial ports; live Phoenix and exact native UI checks
remain blocked for all 92 milestone plugins.

The fixture probe requires the original pinned Phoenix 2.0.102043 bundle. It
reads the app and does not modify or launch it. The independent native gate
compiles VPBridge as a dylib and links it into our own probe using an ordinary
loader dependency. It verifies both signatures and runs two checks: native
mode must report unverified, and harness mode must
transform the example message through the real Node worker. It never loads
code into Phoenix. Failed builds, signatures, loading or IPC exit with errors.

For a signing identity available in your keychain, supply its exact name as the
second native-gate argument. That mode signs both native files with hardened
runtime and requires their Apple Team IDs to match. Without an identity, signing
uses ordinary ad hoc signatures for local development. Its report explicitly
records that hardened runtime and same-team loading were not verified.
Library loading under that identity is established only when the gate passes;
ad hoc signing is not a distribution signature or proof of Phoenix loading.
The 0.0.6 Mac report exposed a Team ID error from combining ad hoc signatures
with the hardened-runtime flag. The January 1, 2027 report confirms the corrected
0.0.7 ad hoc native harness passes on the tester’s Apple silicon Mac. All 45
Node and 12 Python tests passed. The supplied-identity mode, AppKit companion
packaging and real Phoenix loading remain unverified. See
[Mac test results](MAC-TEST-RESULTS-0.0.7.md).

On success, retain build/mac.probe.json and build/native-gate.probe.json.
Temporary probe binaries are removed afterward. These reports must still say
nativeHooksVerified=false. No system settings or Phoenix signatures are changed,
and no library-validation exception entitlement is added.

## Build a self-contained companion app

Supply an already downloaded, trusted Node.js 24 macOS ARM64 executable, its
expected SHA-256 from your verified source, and the complete LICENSE from the
same Node.js distribution. No runtime is downloaded by this tool. Do not supply
the hash of an unverified binary and treat it as independent verification.

```sh
node scripts/package-mac.mjs "/path/to/node-v24-darwin-arm64/bin/node" \
    EXPECTED_64_CHARACTER_SHA256 "/path/to/node-v24-darwin-arm64/LICENSE" \
    "$HOME/Desktop/Vencord Phoenix Companion.app"
```

An optional final argument selects a signing identity already installed in your
keychain. The packager refuses an existing destination, stages beside the output,
validates the input runtime digest and ARM64 Mach-O header, copies the built host,
worker, UI and license files, and compiles the AppKit launcher. It signs the
bundled runtime with the JIT entitlement and signs the app with hardened runtime.
It does not modify the supplied runtime file.

Before publishing the staged app to the output path, the tool verifies its
signature, executes the bundled runtime to check Node.js 24/ARM64/macOS, and runs
the companion's supervised message-preview smoke test. An error removes the
staging directory. This is how the build detects runtime or signing incompatibility;
it is not assumed to work before the Mac gate runs.

The adjacent .app.report.json records the original and signed runtime hashes,
signature verification and smoke-test result. The bundle's runtime manifest
describes its staging inputs; its signed=false field reflects the staging phase.
The external report records final signing. Reports are emitted only after those
checks pass. The app is not notarized by this script.

Open the resulting app normally. It starts the bundled local companion and opens
the private URL in your default browser. It is a native launcher with a browser
settings window, not an embedded WebKit window. Its menu reopens the companion;
Quit stops the child host, with a two-second shutdown limit. It does not require
a system Node installation at runtime. Settings are stored under:

```text
~/Library/Application Support/Vencord Phoenix/settings.json
```

The launcher itself and Finder behavior still need Mac acceptance. The package
smoke test checks the bundled runtime and worker, not the AppKit lifecycle.
Do not distribute an ad hoc app as a signed/notarized public release.

## Remaining Phoenix gate

Neither a packaged companion nor a passing independent dylib test establishes
Phoenix compatibility. Still required: a loader in an authorized, correctly
signed Phoenix copy; verified native ABI and ownership; real composition,
send/edit/reply hooks; cancellation, draft retention and revision checks; unload
behavior; and live plugin acceptance. See native/ACCEPTANCE.md. The existing
Phoenix app and published website remain unchanged by these build tools.
