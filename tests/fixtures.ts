import { build, buildBinary } from "plist";

import { concat, utf8 } from "../src/shared/binary.ts";
import { compressFile, pack, storeFile } from "../src/shared/zip.ts";

export function executable(platform = 2, cpu = 0x0100000c) {
    const bytes = new Uint8Array(56);
    const data = new DataView(bytes.buffer);
    const words = [0xfeedfacf, cpu, 0, 2, 1, 24, 0, 0, 0x32, 24, platform, 0, 0, 0];
    words.forEach((value, i) => data.setUint32(i * 4, value, true));
    return bytes;
}

export const metadata = {
    CFBundleIdentifier: "org.example.Test",
    CFBundlePackageType: "APPL",
    CFBundleShortVersionString: "1.2",
    CFBundleVersion: "42",
    CFBundleExecutable: "Test",
    CFBundleSupportedPlatforms: ["iPhoneOS"],
    MinimumOSVersion: "17.4"
};

export const root = "Payload/Test.app/";
export const contents = "Discord Development.app/Contents/";
export const macResources = buildBinary({ files2: {} });
export const appFiles = {
    [root + "Info.plist"]: utf8.encode(build(metadata)),
    [root + "Test"]: executable(),
    [root + "_CodeSignature/CodeResources"]: utf8.encode("fixture"),
    [root + "embedded.mobileprovision"]: utf8.encode("fixture")
};

export async function ipa(files: Record<string, Uint8Array> = appFiles, compressed = false, mode = 0o100755) {
    const entries = [];
    for (const [name, bytes] of Object.entries(files)) {
        const stream = new Blob([new Uint8Array(bytes)]).stream();
        const permissions = name.endsWith("/Test") ? mode : 0o100644;
        entries.push(await (compressed ? compressFile : storeFile)(name, stream, permissions));
    }
    const { files: body, directory, end } = pack(entries);
    return new Blob([body, directory, end]);
}

function member(path: string, file: Uint8Array, mode = 0o644) {
    const header = new Uint8Array(512);
    header.set(utf8.encode("files/" + path));
    header.set(utf8.encode(mode.toString(8)), 100);
    header.set(utf8.encode(file.length.toString(8)), 124);
    header.fill(32, 148, 156);
    header[156] = 0x30;
    const checksum = header.reduce((sum, b) => sum + b, 0);
    header.set(utf8.encode(checksum.toString(8).padStart(6, "0") + "\0 "), 148);
    return concat(header, new Uint8Array(file), new Uint8Array((512 - (file.length % 512)) % 512));
}

export function macTar(cpu = 0x0100000c) {
    const info = buildBinary({
        ...metadata,
        CFBundleExecutable: "Discord Development",
        CFBundleSupportedPlatforms: ["MacOSX"],
        LSMinimumSystemVersion: "13.0"
    });
    return concat(
        member(contents + "Info.plist", info),
        member(contents + "MacOS/Discord Development", executable(1, cpu), 0o755),
        member(contents + "_CodeSignature/CodeResources", macResources),
        new Uint8Array(1024)
    );
}
