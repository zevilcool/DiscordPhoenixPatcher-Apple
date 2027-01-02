# Vencord Phoenix development workspace

This is the first implementation of the approved macOS Apple silicon port. It
contains a buildable Node.js plugin host, nine partial Vencord-derived logic ports,
a local companion settings UI, an Objective-C++ transport harness, and a read-only Mac fixture probe.
Version 0.0.11 adds an AppKit draft integration candidate with an in-app Vencord
menu, native settings and a bundled private jitless host for ClearURLs,
SendTimestamps and Unindent. Use [the native installer and test steps](DIRECT-LOADER.md)
for this candidate. The standalone harness and portable batch below serve
development testing. Live Phoenix draft acceptance remains unverified.

The port has no Sunbird dependency. Version 0.0.8 adds a direct native bootstrap
and a source installer for a separately signed Phoenix copy. The supplied 0.0.9
Mac report records bootstrap startup; confirmed send/edit hooks remain unimplemented.
See [Direct loader](DIRECT-LOADER.md) for its installer and acceptance limits.
Version 0.0.9 accepts the original ZIP's top-level discord-packaging.json metadata
without extracting it or changing the executable-hash and signature checks.
The manual Finder launch left the account blocked by No Access. Version 0.0.10
adds the existing local rollout-gate patch before re-signing the copy. Its Mac
report records matching bootstrap startup after a Darwin feature-macro compiler
fix, now applied to the source. The tester says the app stays open and No Access
is gone from their current view. Signed-in channel access remains unverified.
That 0.0.10 loader did not implement Vencord settings or plugins. See
[0.0.10 Mac results](MAC-TEST-RESULTS-0.0.10.md).

Version 0.0.7 fixes standalone Mac bridge signing and distinguishes changed app
fixtures from test failures. The report includes a 92-plugin results matrix.
See [TEST-ALL.md](TEST-ALL.md) for the tester workflow and [MAC-BUILD.md](MAC-BUILD.md)
for companion packaging and acceptance limits.
The January 1, 2027 Mac report passes all 45 Node and 12 Python tests and the
independent signed native bridge test. The original app fixture and live
Phoenix integration remain blocked. See [Mac test results](MAC-TEST-RESULTS-0.0.7.md).

The original socket host's native mode reports no capabilities and refuses
transformations; its harness mode exercises the port without connecting to
Discord. The new appkit-host is separate and uses documented input methods
to read and replace a bounded plain-text draft. Native network send, edit and
reply hooks remain unidentified and unverified. Neither portable tests nor
AppKit fixture tests establish correct live Phoenix or server-visible behavior.

## Build and test

For a Mac tester, extract the tester ZIP and run from its parent directory:

```sh
bash phoenix-port/scripts/test-all-mac.sh "/Applications/Discord Development.app"
```

Send back the report ZIP printed at the end. The batch tests every implemented
logic port and marks unavailable native checks as blocked. No per-plugin
interaction is required. The tester archive includes portable development tools;
Node.js 24 ARM64, Python 3 and Xcode Command Line Tools must be installed.
There are **0/92 plugins verified inside Phoenix**, from a pinned denominator
of 167 production Vencord plugins. Nine have partial logic implementations.

Use Node.js 24 and pnpm. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build:phoenix
pnpm test:phoenix
```

The development archive can also be used on its own. From its phoenix-port folder:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build --dev
pnpm test
```

Runtime execution has no third-party package dependencies. The tests compare
ported behavior against the unchanged, pinned Vencord plugin source, including
send/edit URL cleaning, list/role/Shift combinations, and time shortcuts. They
also exercise lifecycle readiness, settings import/export, socket permissions,
authentication, malformed events and an infinitely looping plugin worker.

## Mac gate

On an Apple silicon Mac with Xcode Command Line Tools and the exact original
Phoenix 2.0.102043 app, the batch above includes the following fixture probe:

```sh
bash phoenix-port/scripts/probe-mac.sh "/Applications/Discord Development.app"
```

For the standalone archive, omit the leading phoenix-port/ from the script path.
The command verifies the executable hash, bundle identity, architecture, code
signature and hardened runtime, writes build/mac.probe.json, then compiles the
standalone Objective-C++ bridge harness. It does not change or launch Phoenix.
The 0.0.7 Mac tester compiled and ran the independent bridge harness.
A successful probe establishes the fixture and transport build only.

The first release still requires a correctly signed loader running on an
authorized app copy, verified native ABI and thread ownership, real send/edit
transforms, cancellation with draft retention, reply initialization, stale-draft
rejection, and disabling/unloading the loader. Keep macOS protections enabled.
No hook addresses or Rust layouts are guessed here. See native/ACCEPTANCE.md.

## Exercise the host

From phoenix-port/ after building:

```sh
node dist/host.js settings.json --harness
```

The host prints the path to a private connection descriptor. The descriptor
contains the socket path and a secret token; do not post its contents. To test
the native transport on a Mac, use the printed path in another terminal:

```sh
build/bridge-probe /private/path/from/host/connection.json --harness
```

It should print a transformed example URL. This is a standalone IPC test;
Phoenix is not involved. Start the host without --harness and use --probe to
check that native mode reports ready=false and nativeHooksVerified=false.

## Implemented plugin behavior

| Plugin         | Ported behavior                                               | Remaining native work                                         |
| -------------- | ------------------------------------------------------------- | ------------------------------------------------------------- |
| ClearURLs      | Upstream URL cleaner for sends and edits                      | Send/edit hooks; full pinned rules and reviewed cache updates |
| NoReplyMention | User/role lists and Shift logic; manual override preservation | Reply initialization and member snapshots                     |
| SendTimestamps | Backtick time shortcuts on sends; companion picker            | Native send hook                                              |
| Unindent       | Codeblock indentation removal on send/edit                    | Native send/edit hooks; display patches unsupported           |
| TextReplace    | Ordered simple/regex rules, guards and exempt channel on send | Native send hook; React editor replaced by companion          |
| SilentTyping | Typing suppression decision, exceptions, local command | Native typing hook, chat button and context menu |
| SilentMessageToggle | Silent prefix and acknowledgement-controlled one-shot state | Native send commit and exact button rendering |
| AnonymiseFileNames | Random, consistent and timestamp filename metadata | Native upload metadata and context menu |
| CharacterCounter | UTF-16 count, selection, limits and color thresholds | Native composition snapshots and exact rendering |

Unindent, TextReplace and the four medium ports are opt in. The version 2 SDK
harness provides synthetic composition, stores, local commands and UI
descriptors. Descriptors do not implement a native renderer. The pipeline runs ClearURLs, NoReplyMention,
SendTimestamps, Unindent, then TextReplace. Each event runs only its applicable
plugins. TextReplace does not run on edits, matching upstream; its regex rules
run in the supervised worker.

## Companion settings window

From phoenix-port/ after building:

```sh
pnpm companion
```

Open the printed private URL in a browser on the same computer. The server binds
an ephemeral port on 127.0.0.1 and requires a per-launch API token. The token is
removed from the address bar and retained in session storage for refresh. Do not
share the URL. The companion is not exposed through a VM proxy.

The window offers five toggles, reply settings, simple/regex rule editing,
import/export, send/edit previews using saved settings, and a timestamp picker
that copies Discord markup. Replacement rules are JSON arrays; each rule needs
find, replace and onlyIfIncludes strings, with optional name and id. The native
connection state is unavailable. Preview workers never send messages to Discord.
Saved changes apply to the next preview. Standalone host connections check the
settings revision before operations and invalidate older snapshots. Mac
packaging source is available; the build has not been run on this Linux host.
The browser controls for the four new medium ports are not implemented yet.

The bundled URL rules are a small, first-party fallback covering common tracking
parameters. They are not the full ClearURLs Rules dataset. Their checksum is
pinned by the build manifest. No rules or plugins are downloaded at runtime.
The original NoReplyMention substring-based list behavior is retained for parity.
SendTimestamps does not process edits, matching upstream.

The registry is a fixed allowlist. Arbitrary Vencord plugins, Webpack patches,
Electron, React and DOM imports are unsupported. There are no runtime shims
pretending those APIs work; the shims under tests/ are only comparison fixtures.

## Settings

The host loads settings at startup and reloads newer revisions on operations.
Import an existing Vencord JSON export:

```sh
node dist/manage.js import vencord-settings.json settings.json
node dist/manage.js export settings.json phoenix-settings-export.json
```

Supported values are imported into typed settings; all original data is retained
under retained for export. Unsupported plugins cannot become active. Settings
are written atomically with private permissions, revision conflict checks and a
previous-file backup. The companion provides a local settings window.

## Bridge contract

PhoenixAdapter is defined in src/adapter.ts; no native implementation is
registered. VPBridge copies JSON fields across a private, versioned Unix socket.
It never passes JavaScript objects or guessed native pointers into Phoenix.
Each connection uses one request at a time and unique IDs. A stalled plugin
worker is terminated by the supervising host. The host and native bridge each
enforce a 100 ms transformation budget. The bridge also drops results that
arrive late on the main queue. Errors require cancellation and retaining the
original draft; implementing that action belongs to the native adapter.

The adapter must recheck draft ID and revision on the owning native thread
before committing. After a timeout, reconnect to create a fresh worker; retry
requires a new request. There is no automatic resend. The transport is local
only; it does not intercept TLS or change network traffic.

## Release status and licensing

This is a development artifact, not a verified Mac release. A Mac build script
now bundles a supplied ARM64 runtime, compiles the companion launcher and signs
the staged app, with a runtime smoke test before output. Running that script on
a Mac, launcher acceptance, a Phoenix app-copy installer, notarization and live Mac
integration acceptance remain outstanding. The existing patcher and published GitHub Pages
site do not advertise this as supported. Do not publish a preview until the
native acceptance gate is complete.

This workspace is GPL-3.0-or-later. LICENSE contains the full license. Vencord
copyright notices are preserved in derived code. provenance.json records the
upstream commit, plugin hashes and exact Phoenix fixture. Unchanged comparison
sources are stored in vendor/vencord/*.txt; the original plugin authors remain
credited there. This subproject does not change the parent project's license.
