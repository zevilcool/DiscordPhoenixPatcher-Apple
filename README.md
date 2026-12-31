# Discord Phoenix Patcher for Apple platforms

Download Discord Phoenix for desktop, build an Android APK, or patch and sign an authorized iOS build directly on an iPhone. The macOS tools support Apple silicon and Intel Macs. iOS signing supports unencrypted ARM64 device builds.

The [GitHub Pages website](https://zevilcool.github.io/DiscordPhoenixPatcher-Apple/) supports Android and iOS in the browser. On Android, choose your device options, download the four linked APK parts for the same version, select each part in its labeled field, then build the APK. GitHub Pages cannot run the download proxy, so downloading the parts is a separate step. APK processing, IPA processing and iOS signing stay on your device. Installing an app is a separate step.

Run `pnpm build:pages` to build this static version in `dist/pages`. Publish that directory, including `.nojekyll`, from the root of the `gh-pages` branch. This deployment uses the repository path `/DiscordPhoenixPatcher-Apple/`; set `site` and `base` in `astro.pages.config.ts` for a different repository. The Pages build serves the existing signer as gzip and decompresses it in the browser. Phoenix desktop builds use the CLI on this site; the full server build retains automatic downloads.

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

To use Phoenix in the regular Discord app, follow [Discord’s setup guide](https://support.discord.com/hc/en-us/articles/45653406599575). The tools here patch an ARM64 device build you’re authorized to test. They don’t download or decrypt App Store apps.

Choose **iOS** on the website and select an `.ipa` exported by Xcode. The file stays on your device. **Remove account restriction** patches the app executable; leave it unchecked to only check compatibility. Enter your iOS version to check the minimum requirement. The CLI provides the same check and patch on any supported host.

```sh
pnpm inspect-ios App.ipa --os 18.2 --json
pnpm patch-ios App.ipa --output App-patched.ipa --os 18.2
```

The report includes the bundle ID, version, architecture, minimum iOS version and counts of frameworks and extensions. It flags missing signing files. Exit codes are `0` for a successful check, `2` for warnings and `1` for errors. Simulator builds, encrypted binaries and archives with linked files are unsupported. Patching requires a development build with the supported Phoenix account-gate experiment.

#### Sign directly on an iPhone

The website can sign an IPA locally in Safari over HTTPS. You need an existing Apple Development or Apple Distribution `.p12` or `.pfx` identity, its password if set, and current development or ad hoc `.mobileprovision` files. Your Apple developer team must supply profiles for the app’s original bundle ID and every extension, with the required capabilities and your registered device. The patcher does not create certificates, register devices or provide an Apple account.

1. Open the website in Safari and choose **iOS**.
2. Select your authorized, unencrypted `.ipa` from Files.
3. Turn on **Sign on this device**, select your identity and all matching profiles, then enter the certificate password. Leave the password blank if the identity has none.
4. Keep **Remove account restriction** enabled to patch Phoenix before signing, or turn it off to sign only. The patch requires a supported Phoenix development executable.
5. Optionally enter your device UDID to check that every profile includes it. Safari cannot read the phone’s UDID automatically.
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

Discord 361.4 and 361.5 route Rich Presence requests to Phoenix’s built-in RPC service. The patcher no longer copies your session token into the legacy cache. If an older build [signed you out on restart](https://github.com/Vendicated/DiscordPhoenixPatcher/issues/72), update and sign in again.

Run the following command. Adjust the architecture, density, package name, and output file as needed.

```sh
node scripts/patchAndroid.ts --architecture arm64_v8a --density xxhdpi --language en --package com.discord.phoenix --output phoenix.apk
```

## Testing

Run `pnpm test` for the regression tests, type checks and formatting checks. Run `pnpm build` to build the website. `pnpm test:apple` uses synthetic files and simulated responses from Apple tools. Test real signatures and Xcode exports on macOS, then check launch, voice and notifications on the target devices.

Run `pnpm test:signer` for isolated signing integration tests with Rust, `wasm-bindgen` and OpenSSL installed. The test creates disposable certificates, builds a separate signer, verifies generated executable signatures with OpenSSL and checks page hashes, entitlements and resource seals. Production assets retain Apple-only trust. See [the signer build guide](signer/README.md) for prerequisites, supported inputs, limits and dependency notices.

See [the signing verification report](signer/TEST_REPORT.md) for recorded results and the native iPhone testing steps.

`pnpm test:vencord` tests desktop selection and download verification offline. To update Vesktop, review the official release and update the version, sizes and SHA-256 digests in `src/desktop/vesktop.ts` and the release link above. Download each of the five files with the CLI and verify the same files in the browser.
