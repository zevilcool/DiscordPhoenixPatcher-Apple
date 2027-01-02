# Discord Phoenix Patcher

Download Discord Phoenix for desktop, build an Android APK, or patch and sign an authorized iOS build directly on an iPhone. The macOS tools support Apple silicon and Intel Macs. iOS signing supports unencrypted ARM64 device builds.

The [GitHub Pages website](https://zevilcool.github.io/DiscordPhoenixPatcher-Apple/) fetches and patches Phoenix for **Windows, macOS, Linux, Android and iOS**. Choose your platform and tap **Download and patch**. No source checkout, Node.js or manual app-file upload is needed for the normal website flow.

Desktop builds come from Discord’s manifest and CDN and are checked against its SHA-256 before reaching the browser. Android automatically fetches the matching alpha APK parts, merges them, patches Phoenix and signs the finished APK. iOS fetches a pinned unencrypted Discord 358.0 IPA from a third-party provider, verifies its SHA-256, patches the Phoenix framework and sideload startup, then offers the finished IPA. Patching runs in a Web Worker on the visitor’s device, with progress and cancellation.

Android asks you to confirm installation of the APK. On iPhone, the finished IPA needs signing for your device; the page includes Sideloadly and AltStore instructions. The Sideloadly route needs a Mac or Windows computer and an Apple account. The website does not ask for your Apple password or claim that saving an IPA installs it.

Advanced tools let you choose local Android APK parts or inspect, patch and sign your own authorized iOS build. Signing identities and passwords stay on your device. The experimental desktop Vencord port is separate from these downloads.

Run pnpm build:pages to build the static site in dist/pages, then publish that directory, including .nojekyll, to the root of gh-pages. Its source-download service is configured with PUBLIC_DOWNLOAD_API; the default deployed service is https://phoenix-api.long-har.boxd.sh. GitHub Pages serves the interface; the service fetches public source apps where their providers do not permit browser requests. See [Download service](#download-service) for hosting details.

For Vencord plugins and themes, use [Vencord desktop](#vencord-desktop) on Windows, Linux or macOS. It runs in Vesktop alongside Phoenix.

This project builds on [Vendicated/DiscordPhoenixPatcher](https://github.com/Vendicated/DiscordPhoenixPatcher/tree/3422a81ddeac63ddc6bef7f18d963556732fdd9e) by Vendicated and [the upstream contributors](https://github.com/Vendicated/DiscordPhoenixPatcher/graphs/contributors).

## Website

To run the full website locally, install [Node.js](https://nodejs.org/en/download) 24 or newer and [pnpm](https://pnpm.io/installation), then run these commands.

```sh
git clone https://github.com/zevilcool/DiscordPhoenixPatcher-Apple.git
cd DiscordPhoenixPatcher-Apple
pnpm install
pnpm dev
```

## Run the patcher locally

1. Install [Node.js](https://nodejs.org/en/download) 24 or newer.
2. [Download the source ZIP](https://github.com/zevilcool/DiscordPhoenixPatcher-Apple/archive/refs/heads/main.zip), extract it and open a terminal in the project folder.
3. For the Apple tools, install [pnpm](https://pnpm.io/installation) and run `pnpm install` once.

### Vencord desktop

[Vesktop](https://github.com/Vencord/Vesktop) is a separate Discord client with Vencord support. Vencord needs Discord’s web interface and cannot run inside native Phoenix. Choosing Vesktop leaves Phoenix, its account restrictions and your existing Discord installation unchanged. This option is desktop only. The patcher is independent of Discord and Vencord.

On the website, select **Windows / Linux** or **macOS**, then **Vencord desktop**. Choose your system and processor if prompted. The download comes directly from the [Vesktop release](https://github.com/Vencord/Vesktop/releases/tag/v1.7.3). Open **Verify the download** and select the downloaded file to check it locally before opening it.

For an automatically verified download, run `pnpm vencord` or `node scripts/vencord.ts` in the project folder. Both default to the current computer. To choose another target, use one of these commands.

| Target  | Command                                            | After verification                                                           |
| ------- | -------------------------------------------------- | ---------------------------------------------------------------------------- |
| Windows | `pnpm vencord --platform win --architecture x64`   | Extract the ZIP and open `vesktop.exe` in the extracted folder.              |
| Linux   | `pnpm vencord --platform linux --architecture x64` | Allow the AppImage to run as a program in its file properties, then open it. |
| macOS   | `pnpm vencord --platform osx`                      | Open the universal DMG and move Vesktop to Applications.                     |

Use `--architecture arm64` on Windows or Linux for ARM64. The Mac download covers Intel and Apple silicon. Add `--info` to print the URL, size and expected SHA-256 without downloading. Use `--output FILE` to choose a filename in an existing folder. The CLI checks the file before saving it and only replaces an existing file with `--force`.

Stay online for first launch so Vesktop can fetch Vencord. Open **User Settings** in Vesktop to choose plugins and themes. The checksum covers the Vesktop download. Vesktop manages Vencord separately. Check the [latest official release](https://github.com/Vencord/Vesktop/releases/latest) for updates or other package formats. To remove this copy, quit Vesktop and delete the extracted folder, AppImage or Mac app. You can keep using Phoenix.

### Windows and Linux

Run the following command and keep the files together in the output folder. Open `DiscordDevelopment.exe` on Windows or `DiscordDevelopment` on Linux.

```sh
node scripts/patchDesktop.ts
```

The desktop patcher disables Phoenix's local build expiry timer. If your build has expired, run the patcher again and launch the new copy.

It also enables Experiments in Settings by default. Uncheck the option on the website or pass `--no-experiments` in the CLI to skip it. If either patch fails, the build continues and shows a warning.

For an offline build, use an existing `full.distro` and its SHA-256 digest.

```sh
node scripts/patchDesktop.ts --input full.distro --sha256 sha256-... --output discord-phoenix
```

### macOS

Choose **macOS** on the website and check your processor in **About This Mac**. The default **Patched executable** option removes Phoenix’s account restriction. The **Original executable** option keeps Discord’s executable and signature files intact, but Phoenix access still depends on your Discord account.

The CLI patches the executable by default. Use `arm64` for Apple silicon or `x64` for Intel. Choose a directory for an extracted app or a filename ending in `.zip` for an archive.

```sh
pnpm patch-desktop --platform osx --architecture arm64 --output discord-phoenix-mac
pnpm inspect-mac "discord-phoenix-mac/Discord Development.app" --architecture arm64
```

Add `--original` to keep the signed executable. The CLI checks the SHA-256 of downloads against Discord’s manifest. On a Mac, `--original` also runs `codesign` on the app and its nested code before saving. For a browser download or a ZIP built on another platform, extract it on a Mac and run `pnpm inspect-mac` on the `.app` before opening it. On other systems the inspector checks bundle structure only. Add `--json` for a machine-readable report.

Patching a Mac executable invalidates Discord’s signature. macOS may block the modified app or close it after launch; if so, keep Gatekeeper enabled and use the signed `--original` build (which keeps the account restriction). A warning about the older Media Engine helper name means voice may fail on that release. Try a newer build.

### iOS and iPadOS

Choose **iOS → Download and patch IPA** on the website. The site automatically fetches Discord 358.0 (125070), verifies its checksum and patches both the Phoenix access gate in PhoenixFatClient.framework and the startup choice in DiscordExtensionShared.framework. Tap **Save Phoenix IPA** when it finishes. No separate IPA search or upload is required.

The current result is **Discord-Phoenix-358.0-iphone-test.ipa**. The provider IPA was thinned for iPad and its `UISupportedDevices` list excluded iPhone. Only for that exact checksum-verified source, the patcher removes this list before signing. `UIDeviceFamily`, required capabilities and minimum iOS stay unchanged. This fixes the known device-list rejection; it does not restore thinned assets or establish full iPhone compatibility. Installation and launch still need a physical iPhone test. Unknown sources that exclude iPhone are rejected instead of having their restrictions removed.

This source requires **iOS 18.0 or later**. It comes from dl.redeem.saarland, a third-party mirror also used by [Sunbird](https://sunbird.tools/), whose published SHA-256 is pinned in src/ios/provider.ts. The service verifies the source before caching it, and the browser independently verifies the downloaded source before patching. The website does not decrypt App Store apps.

    3dc2d33a680757bc30d83033e97cc63b828155b755d892bf9a209b7e441a2cf8

#### Pinned: sign and install with ESign

The first signing guide on the iOS page is always visible for testers who already use ESign. Download and patch the IPA here, then sign it in ESign. Leave the website’s advanced **Sign on this device** option off for that route. You can also use the same valid signing files with the Safari signer, including enterprise profiles that declare `ProvisionsAllDevices: true`.

You need ESign already installed, a valid .p12 signing identity, its password and a matching .mobileprovision profile you are authorized to use. ESign is free; it does not create those credentials for you.

1. Tap **Download and patch IPA → Save Phoenix IPA** and save the finished file to Files → Downloads.
2. In **ESign → File → ⋯ → Import**, import your .p12 and .mobileprovision files. Extract their ZIP first if needed.
3. Tap the .p12 → **Import Certificate Management**, then enter its password. Import the profile into certificate management too. Labels can vary by ESign version.
4. Import **Discord-Phoenix-358.0-iphone-test.ipa**, tap it and choose **Import App Library**.
5. In **Apps → Unsigned**, tap Phoenix → **Signature** and select your valid certificate and matching profile.
6. Enable **Install after signed**, tap **Signature**, wait and accept iOS’s **Install** prompt.
7. Let the Home Screen installation finish and follow the device setup prompts for your signing method before opening Phoenix.

**DeviceNotSupportedByThinning:** delete the older IPA from Files and your signer’s imported app library. Download the new iPhone test IPA, sign that new file and retry. A previously signed copy must be signed again after metadata changes. Keep the exact error if installation or launch still fails. Prefer an iPhone or universal source IPA when available.

**Registered-devices profile error:** “Choose a development or ad hoc profile that lists registered devices” came from this website’s optional Safari signer. It now supports valid enterprise profiles with `ProvisionsAllDevices: true` and an Apple Distribution identity without demanding a UDID list. Development and ad hoc profiles retain their device checks. App Store profiles are unsupported for direct installation. A filename such as **The Saudi British Bank.mobileprovision** does not establish its type, validity or your permission to use it. The profile alone is not a signing identity. Ask the issuer about expiry, revocation, matching certificates or device coverage.

**Use the same files in Safari:** save the patched IPA, open **Advanced: I already have an IPA**, select the file, turn off **Remove account restriction** because it is already patched, then turn on **Sign on this device**. Select your .p12 or .pfx and all matching profiles, enter the password and tap **Sign IPA**. Leave UDID blank for enterprise profiles. The signed download still needs an installer; Safari does not install it by saving the file.

See the [ESign developer’s website](https://esign.yyyue.xyz/) and [Apple’s instructions for your organization’s enterprise apps](https://support.apple.com/en-us/118254). Actual Phoenix installation and launch through ESign remain untested on a physical iPhone.

#### Push notifications after signing

Push delivery in the re-signed iOS build is **unverified**. The pinned source and patched IPA both retain the production `aps-environment` entitlement and `NotificationService` extension. Re-signing with ESign, Safari, SideStore or another installer can change the app’s Apple identity or push environment. APNs also authenticates the app provider’s server for its team and topic; a paid signing certificate or the original Bundle ID alone does not restore Discord’s push service. This patcher has no access to Discord’s APNs provider credentials.

The Safari signer preserves authorized push entitlements and stops with a specific error if the supplied profile cannot authorize one requested by the source app. Its result reports the final push environment, identity or environment changes, and unverified delivery. Missing source entitlements are not silently added. These checks do not establish receipt of a notification on an iPhone. The pinned ESign guide includes the same limitation and notification troubleshooting.

Enable Allow Notifications for the installed app in iPhone Settings → Notifications, check Focus, Scheduled Summary and Discord’s mute settings, then test an incoming direct message with Phoenix in the background and desktop Discord inactive. Keep the notification extension and original Bundle ID when your signing files support them. For reliable alerts during testing, use App Store Discord. See [Apple’s APNs identity requirements](https://developer.apple.com/documentation/usernotifications/establishing-a-token-based-connection-to-apns) and [Discord’s notification settings](https://support.discord.com/hc/en-us/articles/218892547--Mobile-Notifications-Settings-101).

#### Other free signing methods

Check **Settings → General → About → iOS Version** first. [SideInstaller’s documented free setup](https://sideinstaller.net/install.html) needs **iOS or iPadOS 27 or newer**, Wi-Fi and a free Apple account for first-time installation entirely on the phone. No paid signing membership is needed. The website includes this guide below the pinned ESign tutorial.

1. In Safari, choose **Download and patch IPA**, then **Save Phoenix IPA**. Save the result in Files → Downloads.
2. Get the free **a-Shell mini** and **WireGuard** apps using the links in the official setup guide. Import its Loopback configuration in WireGuard and turn it on.
3. Run the guide’s current siboot command in a-Shell mini. Allow local network access, select SideInstaller, then choose **Install → Start pairing**.
4. Keep its pairing Picture in Picture open. In **Settings → Privacy & Security → Developer Mode**, enable Developer Mode if needed, then choose **Pair with siboot** and complete the pairing prompts.
5. Return to a-Shell and complete its Apple account sign-in and verification. Trust your account under **Settings → General → VPN & Device Management** if prompted.
6. Open SideInstaller, sign in and choose **Install SideStore**, keeping Wi-Fi and Loopback on.
7. In the configured SideStore app, open **My Apps → +**, select the saved Phoenix IPA and wait for it to sign and install.

Refresh SideStore and Phoenix before their **7-day expiry**, with Wi-Fi and the local VPN configured for your SideStore version connected. Free accounts allow three active sideloaded apps, including the signing tools, and have an App ID limit. Follow [SideStore’s setup instructions](https://docs.sidestore.io/docs/installation/install) and [FAQ](https://docs.sidestore.io/docs/faq) for setup and account limits.

On **iOS 18–26**, this first-time phone setup does not apply. An already configured SideStore can import and sign the saved IPA on the phone. Otherwise, standard SideStore setup needs a computer once. These instructions follow the projects’ documentation; installing and launching this Phoenix build through them has not been verified on a physical iPhone. Enter Apple credentials only in the official tools you chose to trust; this patcher does not request them.

If your developer team already supplies a valid identity and matching profiles, use the local Safari signer described below. Select the IPA saved by the automatic patcher, turn off **Remove account restriction** because it is already patched, and turn on **Sign on this device**. Local signing still requires a supported distribution service or managed installer to install the result.

#### Use a free Apple account with a computer

To install with Sideloadly:

1. Open [Sideloadly](https://sideloadly.io/) on your Mac or Windows PC. Follow its Windows iTunes and iCloud setup if needed.
2. Connect and unlock your iPhone, tap **Trust**, and select it in Sideloadly.
3. Drag the finished IPA into Sideloadly. Under Advanced Options, set the app name to **Discord Phoenix** and leave automatic Bundle ID enabled to keep regular Discord alongside it.
4. Enter your Apple account in Sideloadly, click **Start**, and complete its signing and verification prompts.
5. On iPhone, trust your developer account under **Settings → General → VPN & Device Management** if prompted. Enable **Developer Mode** under **Settings → Privacy & Security**, follow the restart prompts, and open the installed app.

A free Apple account needs an app refresh within 7 days. Enable Sideloadly’s automatic refresh and keep the computer available, or refresh manually with the same Apple account and Bundle ID. Existing AltStore Classic users can instead save the IPA to Files and select it under **My Apps → +**, with AltServer reachable. The page links to their setup guides and explains extension limits and passkey errors.

No Xcode or separate certificate files are needed for the Sideloadly route. This project does not provide signing memberships, certificates or a TestFlight invitation. Signing and launch still need a physical iPhone check; successful browser patching alone does not establish device compatibility.

#### Advanced: use your own IPA

Open **Advanced: I already have an IPA** and select an unencrypted ARM64 device build you’re authorized to test. Leave **Remove account restriction** unchecked to only inspect it. The patcher supports the Phoenix framework layout as well as older builds with the gate in the main executable. The file stays on your device. The CLI provides the same check and patch.

    pnpm inspect-ios App.ipa --os 18.2 --json
    pnpm patch-ios App.ipa --output App-patched.ipa --os 18.2

The report includes bundle ID, version, architecture, minimum iOS version and framework and extension counts. Simulator builds, encrypted binaries and archives with linked files are unsupported.

#### Sign directly on an iPhone

The website can sign an IPA locally in Safari over HTTPS. You need an existing Apple Development or Apple Distribution `.p12` or `.pfx` identity, its password if set, and current development, ad hoc or enterprise `.mobileprovision` files. Your Apple developer team must supply profiles for the app’s original bundle ID and every extension, with the required capabilities. Development and ad hoc profiles must list registered devices; enterprise profiles use `ProvisionsAllDevices: true` instead. The patcher does not create certificates, register devices or provide an Apple account.

1. Open the website in Safari, choose **iOS** and open **Advanced: I already have an IPA**.
2. Select your authorized, unencrypted `.ipa` from Files.
3. Turn on **Sign on this device**, select your identity and all matching profiles, then enter the certificate password. Leave the password blank if the identity has none.
4. Keep **Remove account restriction** enabled to patch Phoenix before signing, or turn it off to sign only. The patch requires a supported Phoenix development executable.
5. Optionally enter your device UDID to check every device-restricted profile. Safari cannot read the phone’s UDID automatically. Enterprise profiles do not require a listed UDID.
6. Tap **Patch and sign IPA** or **Sign IPA**, keep Safari in the foreground, then choose **Save IPA to Files**. **Share IPA** appears when the browser supports sharing that file type.

Your IPA, identity, password, profiles and UDID are processed on your device in a disposable Web Worker. They are not uploaded or saved in browser storage by the patcher. The password clears when processing starts. Credential selections clear on completion, error, cancellation or leaving the page. Browser memory cleanup is best effort. Use a trusted HTTPS deployment and keep your original signing files secure.

The signer verifies Apple certificate chains, both signed profile representations, certificate membership, expiry, profile coverage and requested entitlements. It signs the app, supported extensions, frameworks and dynamic libraries. Bundle IDs stay unchanged. Watch apps, App Clips, simulator builds, encrypted executables, symlinks and capabilities absent from the supplied profiles are unsupported. Large IPAs can exceed Safari’s memory limits. Try a smaller development export if Safari closes the tab.

Saving an IPA does not install it. Computer-free installation requires your team’s compatible authorized distribution service or managed installer. This site does not host your IPA or provide an installation service. Share the signed IPA only with trusted recipients because its profiles contain registered device IDs. Apple performs the final installation and launch checks, including revocation and Developer Mode requirements. The local signer does not query Apple’s revocation services.

The signing implementation has synthetic integration coverage and independent OpenSSL verification. Installation and launch with a genuine Apple identity still need testing on an iPhone.

#### Sign with Xcode

Patching without **Sign on this device** invalidates the original code signature. Re-sign the patched IPA before installing it. You can also patch an archive before Xcode signs it.

```sh
pnpm export-apple --archive App.xcarchive --options ExportOptions.plist --output TestBuild --patch
```

On macOS, use `--verify` with `inspect-ios` to check code signatures and inspect embedded profiles for the app and its extensions. The tool checks the signed App ID, bundle ID, profile platform and expiry. `--device` also checks that every profile lists the device and implies `--verify`.

```sh
pnpm inspect-ios App.ipa --verify
pnpm inspect-ios App.ipa --device YOUR_DEVICE_UDID
```

Apple makes the final installation and launch checks. Follow [Apple’s guide](https://developer.apple.com/documentation/xcode/distributing-apps-to-your-development-devices) to install the build on a registered device and enable Developer Mode.

### Export an Xcode archive

On a Mac with Xcode, configure signing for your own project and create an `.xcarchive`. Use the `ExportOptions.plist` from a local **Debugging** or **Release Testing** export in Xcode. Keep certificates, profiles and signing settings on your Mac.

```sh
pnpm export-apple --archive App.xcarchive --options ExportOptions.plist --output TestBuild
```

The output folder must be new. The command runs `xcodebuild -exportArchive` locally, checks the resulting `.ipa` or `.app`, and saves only the verified product. It rejects upload destinations and App Store exports. Add `--patch` to remove Phoenix’s account restriction from the archive before Xcode signs the exported build.

### Enabling Experiments

You can also just enable experiments without patching the gate. This is useful if you already have Phoenix access and just want to enable Experiments.

```sh
node scripts/patchExperimentSettings.ts ./DiscordPhoenix.AppImage ./output
```

### Building for Android

The website automatically selects common defaults for your phone. Tap **Download and patch APK** to fetch the latest alpha parts from the tracker, merge them, patch Phoenix and sign the APK. Open the finished download, allow that installation source if Android asks, then tap **Install** and **Open**. The default package name installs alongside stock Discord.

Choose another architecture, screen density or language before starting if needed. **Use local APK files instead** is an optional offline fallback. The browser uses the existing shared signing key unless you create a local key under **APK signing**. Keep the same signing method for updates: a different key cannot update an installed copy. CLI builds and browser builds may use different keys.

These mobile downloads do not include the experimental Vencord-to-Phoenix desktop port. Installation and launch still need a physical Android device check.

Discord 361.4 and 361.5 route Rich Presence requests to Phoenix’s built-in RPC service. The patcher no longer copies your session token into the legacy cache. If an older build [signed you out on restart](https://github.com/Vendicated/DiscordPhoenixPatcher/issues/72), update and sign in again.

Run the following command. Adjust the architecture, density, package name, and output file as needed.

```sh
node scripts/patchAndroid.ts --architecture arm64_v8a --density xxhdpi --language en --package com.discord.phoenix --output phoenix.apk
```

## Download service

The static site uses a small Node.js service for provider downloads. It accepts only the app endpoints implemented in scripts/downloadServer.ts; callers cannot supply arbitrary source URLs. Desktop and iOS sources have expected sizes and SHA-256 digests. The source cache uses atomic writes, shares concurrent requests and prunes old files above 8 GiB. CORS permits the deployed Pages origin and local development. APK range requests are supported for resuming downloads.

    node scripts/downloadServer.ts

The default port is 8788. Set PHOENIX_DOWNLOAD_PORT or PHOENIX_DOWNLOAD_CACHE to change the port or cache directory. Configure PUBLIC_DOWNLOAD_API when building the website to point to your own HTTPS service. Changing that origin also requires updating the server’s CORS allowlist. The included deploy/phoenix-download.service keeps the server running on the current VM; its dedicated phoenix-api proxy leaves the VM’s other apps alone. Health is available at /health.

The browser signs Android locally and keeps optional iOS signing files local. The service handles public provider downloads and does not accept signing credentials or uploaded app files. An unavailable provider or failed checksum produces an error and keeps the unfinished file out of the cache.

## Testing

Run `pnpm test` for the regression tests, type checks and formatting checks. Run `pnpm build` to build the website. `pnpm test:apple` uses synthetic files and simulated responses from Apple tools. Test real signatures and Xcode exports on macOS, then check launch, voice and notifications on the target devices.

Run `pnpm test:signer` for isolated signing integration tests with Rust, `wasm-bindgen` and OpenSSL installed. The test creates disposable certificates, builds a separate signer, verifies generated executable signatures with OpenSSL and checks page hashes, entitlements and resource seals. Production assets retain Apple-only trust. See [the signer build guide](signer/README.md) for prerequisites, supported inputs, limits and dependency notices.

See [the signing verification report](signer/TEST_REPORT.md) for recorded results and the native iPhone testing steps.

`pnpm test:vencord` tests desktop selection and download verification offline. To update Vesktop, review the official release and update the version, sizes and SHA-256 digests in `src/desktop/vesktop.ts` and the release link above. Download each of the five files with the CLI and verify the same files in the browser.
