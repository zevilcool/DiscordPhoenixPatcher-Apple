import { isArchitecture, isPlatform } from "./download.ts";

export const vesktopVersion = "1.7.3";
export const vesktopSource = "https://github.com/Vencord/Vesktop";
export const vesktopRelease = `${vesktopSource}/releases/tag/v${vesktopVersion}`;

const mac = {
    filename: `Vesktop-${vesktopVersion}-universal.dmg`,
    size: 228025535,
    sha256: "952dd6cc9ca5c5bfe12e9ecaf5bd83677a0ec3183aa3a3b0c70f51bed58643ca"
};

const assets = {
    osx: { x64: mac, arm64: mac },
    win: {
        x64: {
            filename: `Vesktop-${vesktopVersion}-win.zip`,
            size: 154544637,
            sha256: "d1113378b0788b383afb1b213982f0e7ff8b866c47651d34f6e235a9046e3223"
        },
        arm64: {
            filename: `Vesktop-${vesktopVersion}-arm64-win.zip`,
            size: 152153776,
            sha256: "1badcea102d8536e9ae1e1042454a20887902083df18c6ce5fcc798286848e47"
        }
    },
    linux: {
        x64: {
            filename: `Vesktop-${vesktopVersion}.AppImage`,
            size: 119780072,
            sha256: "274b0d9bd1a4408aec5579f0ba577c4efa14610cab086943b2660cc937d7efe3"
        },
        arm64: {
            filename: `Vesktop-${vesktopVersion}-arm64.AppImage`,
            size: 119886901,
            sha256: "1184740241d55dc9475c6ac281695270fe74dd730b9b9172e217e967511af53f"
        }
    }
};

export function vesktopAsset(platform: string, arch: string) {
    if (!isPlatform(platform))
        throw new Error("Vesktop supports Windows, Linux and macOS. Choose --platform win|linux|osx.");
    if (!isArchitecture(arch)) throw new Error("Choose --architecture x64 or arm64.");
    const asset = assets[platform][arch];
    const url = `${vesktopSource}/releases/download/v${vesktopVersion}/${asset.filename}`;
    return { ...asset, url };
}
