# Vencord Phoenix 0.0.11 — draft integration candidate

This build adds a native **Vencord** menu, a settings window and a private plugin
host to a signed copy of Phoenix 2.0.102043 on Apple silicon. It connects the
existing ClearURLs, SendTimestamps and Unindent logic ports to AppKit's
NSTextInputClient interface. It has no Sunbird dependency.

The macOS harness checks the input adapter, Unicode, IME preservation, failed
requests, stale focus, timestamp reapplication, the actual plugin worker round
trip and ARM64 library compilation. See MACOS-CI.json for the exact checked
source and Actions run. **Live Phoenix acceptance still needs the tester's
confirmation.** This is not a claim of complete Vencord support or 55% coverage.

## Install and test

Requires an Apple silicon Mac running macOS 13 or later, Xcode Command Line
Tools, Python 3.9 or later and an Apple signing identity with its private key
in the Mac's keychain. Node.js is bundled; the tester does not install it.

1. Quit the older Vencord Phoenix copy. Extract this ZIP.
2. Double-click **Install-Direct-Loader.command**. If macOS asks, allow Terminal
   to run this downloaded script after reviewing it.
3. Select your signing identity if asked. Approve the keychain signing prompt.
4. Drag the **original** Phoenix 2.0.102043 Apple silicon ZIP or unmodified app
   into Terminal and press Return. Reuse the original download from the earlier
   test. A previously patched app is rejected.
5. The installer creates and opens
   `~/Applications/Vencord Phoenix Direct 0.0.11.app`. It verifies all signatures
   and runs the bundled host's smoke test before publishing the new app. If
   automatic launch fails, open that exact copy through Finder.
6. In Phoenix, open **Vencord → Plugin Settings…**. Confirm the status says Ready
   and enable **all three** plugin toggles. Wait for settings to save. Unindent
   starts off by default. Close the settings window and focus a message draft.
7. Paste this entire sample as one message draft:

       https://example.com/?utm_source=test&keep=1 Meet at `23:59`
       ```js
           one
           two
       ```

8. Choose **Vencord → Apply Draft Plugins**, or press **Option+Command+V**.
   Expected: the URL loses `utm_source` but keeps `keep=1`; the time shortcut
   becomes timestamp markup; the codeblock loses its four-space indentation.
   This action changes the draft. Phoenix still handles sending. Inspect the
   result before sending in a test channel.
9. Press Return in the installer after testing. Send back the
   **Vencord-Phoenix-direct-loader-*.zip** it writes to your Desktop, and say
   whether the menu, each transformation and normal sending worked. If the menu
   or draft action fails, send the ZIP anyway. A private status report is useful
   even when the draft adapter is unavailable.

To collect another report later, double-click **Collect-Native-Report.command**.
It does not rebuild, relaunch or change the installed app. Reports get unique
filenames. If you installed to a custom path, use:

    python3 scripts/direct_loader.py --collect-only --output '/path/to/copied.app'

If there is no Apple signing identity, create an Apple Development certificate
in Xcode Settings → Accounts. The installer requires a real identity for the
Phoenix copy; it does not replace this with ad hoc signing.

For a terminal install:

    python3 scripts/direct_loader.py --app '/path/to/original.zip' --launch --interactive

Use `--identity` if several certificates exist and `--output` for a different
new .app path. Existing apps and the original archive are never replaced.

## Supported behavior and limits

The manual action supports a focused GPUIView whose accessibility element is a
text area and whose documented NSTextInputClient signatures match. Drafts must
be nonempty plain text, at most 16 KiB UTF-8. Mentions, email addresses containing
`@`, rich delimiters other than valid Discord timestamp markup, attachments and
active IME composition are left alone. Phoenix's representation of rich draft
objects is not assumed. A failed native read-back requires checking the draft.
The native insertion method controls the final caret position.

**Apply before plain Return** is optional and off by default. After enabling
it, manually apply once in the current composer to arm that exact focused
element. Successful transformations return the original Return event to Phoenix.
A failed transformation cancels that event and leaves a status in Plugin Settings.
Shift+Return, modified Return, IME composition and other focused elements use
ordinary Phoenix behavior. This is an input event adapter, not a native network
send/edit/reply hook. Disable Vencord or restart the host from the settings window.
Reopen the app to enable an integration disabled for the current process.

ClearURLs uses the small bundled tracking-parameter rules fallback, not the full
ClearURLs Rules dataset. NoReplyMention, TextReplace, SilentTyping,
SilentMessageToggle, AnonymiseFileNames and CharacterCounter have no live Phoenix
integration in this candidate. Their portable logic and tests are included as
source, and the native host explicitly disables them.

## Runtime, signing and reports

The installer checks the original executable SHA-256:
`4b9163c7d778e63e56549e892d70b982886a978c10c50ce1d4854ee043297437`.
It retains the existing pinned local rollout-gate changes and bootstrap loader.
The supplied 0.0.10 tester report confirms bootstrap execution and a stable window
with No Access absent from the tested view; signed-in channels still need checking.

The copy uses bundle ID `org.vencord.phoenix.direct.dev` and the separate
`~/Library/Application Support/VencordPhoenix/direct-data` profile. Open it through
Finder or the installer to use its signed launch environment. The original app's
publisher identity and profile-specific entitlements are removed from the copy.
All code objects are signed with the selected Apple team and hardened runtime.
The installer adds no library-validation or DYLD exception.

The official pinned Node.js v24.24.0 ARM64 runtime is included with its full
LICENSE and provenance in native-payload/manifest.json. The installer verifies
every payload file. The runtime is re-signed with an explicitly empty entitlement
dictionary and runs with `--jitless`; its private child environment excludes
NODE_OPTIONS. Communication uses an inherited anonymous socketpair. There is no
network listener or account-token handoff. Complete port and native source,
vendored upstream files and license notices are in this ZIP.

Reports collect a matching build ID and allowlisted status/counters only. They
omit message text, tokens, account IDs, memory and private paths. `runtimeReady`
and `draftChanges` describe observed host state; they do not prove correct
server-visible messages. `nativeHooksVerified`, `phoenixAcceptanceVerified` and
`verifiedPhoenixPlugins` remain false/zero until live acceptance is documented.

Delete the copied .app to remove this candidate. Its settings and reports remain
in `~/Library/Application Support/VencordPhoenix` for diagnosis.
