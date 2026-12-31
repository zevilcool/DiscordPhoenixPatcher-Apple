import { build, buildBinary } from "plist";

import { concat, utf8, view } from "../src/shared/binary.ts";
import { compressFile, pack, storeFile } from "../src/shared/zip.ts";

export function executable(platform = 2, cpu = 0x0100000c) {
    const bytes = new Uint8Array(56);
    const data = new DataView(bytes.buffer);
    const words = [0xfeedfacf, cpu, 0, 2, 1, 24, 0, 0, 0x32, 24, platform, 0, 0, 0];
    words.forEach((value, i) => data.setUint32(i * 4, value, true));
    return bytes;
}

export function phoenixMachO(platform = 2) {
    const base = 0x100000000;
    const textOffset = 0x200;
    const textSize = 24;
    const constOffset = 0x300;
    const experiment = utf8.encode("2026-12-phoenix-app-access");
    const dataOffset = 0x400;
    const functionStartsOffset = 0x420;
    const segment = 72;
    const section = 80;
    const commands: {
        type: number;
        size: number;
        name?: string;
        vm?: number;
        file?: number;
        sections?: number;
    }[] = [
        { type: 0x19, size: segment + section * 2, name: "__TEXT", vm: base, file: textOffset + textSize, sections: 2 },
        { type: 0x19, size: segment, name: "__DATA_CONST", vm: base + 0x4000, file: 16, sections: 0 },
        { type: 0x26, size: 16 },
        { type: 0x32, size: 24 }
    ];
    const commandSize = commands.reduce((sum, command) => sum + command.size, 0);
    const bytes = new Uint8Array(functionStartsOffset + 3);
    const data = view(bytes);
    const command = (offset: number, name: string) => bytes.set(utf8.encode(name), offset);

    data.setUint32(0, 0xfeedfacf, true);
    data.setUint32(4, 0x0100000c, true);
    data.setUint32(12, 2, true);
    data.setUint32(16, commands.length, true);
    data.setUint32(20, commandSize, true);
    let cursor = 32;
    for (const entry of commands) {
        data.setUint32(cursor, entry.type, true);
        data.setUint32(cursor + 4, entry.size, true);
        if (entry.type === 0x19) {
            command(cursor + 8, entry.name!);
            data.setBigUint64(cursor + 24, BigInt(entry.vm!), true);
            data.setBigUint64(cursor + 32, 0x8000n, true);
            data.setBigUint64(cursor + 40, BigInt(entry.sections ? 0 : dataOffset), true);
            data.setBigUint64(cursor + 48, BigInt(entry.file!), true);
            data.setUint32(cursor + 56, 7, true);
            data.setUint32(cursor + 60, entry.sections ? 5 : 3, true);
            data.setUint32(cursor + 64, entry.sections ?? 0, true);
            if (entry.sections) {
                const first = cursor + segment;
                command(first, "__text");
                command(first + 16, "__TEXT");
                data.setBigUint64(first + 32, BigInt(base + textOffset + 8), true);
                data.setBigUint64(first + 40, BigInt(textSize - 8), true);
                data.setUint32(first + 48, textOffset + 8, true);
                data.setUint32(first + 56, 2, true);
                data.setUint32(first + 64, 0x80000400, true);
                const second = first + section;
                command(second, "__const");
                command(second + 16, "__TEXT");
                data.setBigUint64(second + 32, BigInt(base + constOffset), true);
                data.setBigUint64(second + 40, BigInt(experiment.length), true);
                data.setUint32(second + 48, constOffset, true);
            }
        } else if (entry.type === 0x26) {
            data.setUint32(cursor + 8, functionStartsOffset, true);
            data.setUint32(cursor + 12, 3, true);
        } else {
            data.setUint32(cursor + 8, platform, true);
            data.setUint32(cursor + 12, 0x000d0000, true);
        }
        cursor += entry.size;
    }

    bytes.set(experiment, constOffset);
    data.setBigUint64(dataOffset, BigInt(base + constOffset), true);
    data.setUint32(dataOffset + 8, experiment.length, true);
    bytes.set([0x88, 0x04, 0], functionStartsOffset);

    const pc = base + textOffset + 8;
    const slot = base + 0x4000;
    const page = slot & ~0xfff;
    const imm = (page - (pc & ~0xfff)) >> 12;
    const adrp = 0x90000000 | (((imm >> 2) & 0x7ffff) << 5) | ((imm & 3) << 29);
    const add = 0x91000000 | ((slot & 0xfff) << 10) | 0;
    data.setUint32(textOffset + 8, adrp, true);
    data.setUint32(textOffset + 12, add, true);
    data.setUint32(textOffset + 16, 0xd65f03c0, true);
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
