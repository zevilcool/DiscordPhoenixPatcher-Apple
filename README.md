# Discord Phoenix Patcher for Apple platforms

Download Discord Phoenix for desktop, build an Android APK, or check an iOS development archive. The macOS tools support Apple silicon and Intel.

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

Choose **macOS** on the website and check your processor in **About This Mac**. The default **Original executable** option keeps the app, helpers and signature files intact. Phoenix access still depends on your Discord account.

The CLI needs `--original` for this mode. Use `arm64` for Apple silicon or `x64` for Intel. Choose a directory for an extracted app or a filename ending in `.zip` for an archive.

```sh
pnpm patch-desktop --platform osx --architecture arm64 --original --output discord-phoenix-mac
pnpm inspect-mac "discord-phoenix-mac/Discord Development.app" --architecture arm64
```

The CLI checks the SHA-256 of downloads against Discord’s manifest. On a Mac it also runs `codesign` on the original app and its nested code before saving the build. For a browser download or a ZIP built on another platform, extract it on a Mac and run `pnpm inspect-mac` on the `.app` before opening it. On other systems the inspector checks bundle structure only. Add `--json` for a machine-readable report.

Patching a Mac executable invalidates Discord’s signature. macOS may block the modified app. If verification fails, use a fresh original build and keep Gatekeeper enabled. A warning about the older Media Engine helper name means voice may fail on that release. Try a newer build.

### iOS and iPadOS

To use Phoenix in the regular Discord app, follow [Discord’s setup guide](https://support.discord.com/hc/en-us/articles/45653406599575). The tools here inspect an ARM64 device build you’re authorized to test. They don’t download, decrypt or modify App Store apps, or grant account access.

Choose **iOS** on the website and select an `.ipa` exported by Xcode. The file stays on your device. Enter your iOS version to check the minimum requirement. The CLI provides the same check on any supported host.

```sh
pnpm inspect-ios App.ipa --os 18.2 --json
```

The report includes the bundle ID, version, architecture, minimum iOS version and counts of frameworks and extensions. It flags missing signing files. Exit codes are `0` for a successful check, `2` for warnings and `1` for errors. Simulator builds, encrypted binaries and archives with linked files are unsupported.

On macOS, use `--verify` to check code signatures and inspect embedded profiles for the app and its extensions. The tool checks the signed App ID, bundle ID, profile platform and expiry. `--device` also checks that every profile lists the device and implies `--verify`.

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

The output folder must be new. The command runs `xcodebuild -exportArchive` locally, checks the resulting `.ipa` or `.app`, and saves only the verified product. It rejects upload destinations and App Store exports.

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
