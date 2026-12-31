export type ApplePlatform = "ios" | "osx";
export type MacArchitecture = "arm64" | "x64";

export const headerLimit = 1024 * 1024;

function cpuName(type: number): MacArchitecture {
    if (type === 0x0100000c) return "arm64";
    if (type === 0x01000007) return "x64";
    throw new Error("Expected an ARM64 or x86-64 Mach-O executable.");
}

// Read only the headers. App binaries can be hundreds of megabytes long.
export function readArchitectures(header: Uint8Array, size: number, platform: ApplePlatform) {
    const data = new DataView(header.buffer, header.byteOffset, header.byteLength);
    if (header.length < 32) throw new Error("Truncated Mach-O header.");
    const magic = data.getUint32(0);
    if (platform === "osx" && (magic === 0xcafebabe || magic === 0xcafebabf)) {
        const wide = magic === 0xcafebabf;
        const stride = wide ? 32 : 20;
        const count = data.getUint32(4);
        const tableEnd = 8 + count * stride;
        if (!count || tableEnd > header.length) throw new Error("Invalid universal Mach-O header.");
        const result = new Set<MacArchitecture>();
        for (let pos = 8; pos < tableEnd; pos += stride) {
            const offset = wide ? Number(data.getBigUint64(pos + 8)) : data.getUint32(pos + 8);
            const length = wide ? Number(data.getBigUint64(pos + 16)) : data.getUint32(pos + 12);
            if (offset < tableEnd || length < 32 || offset + length > size) {
                throw new Error("Invalid universal Mach-O slice.");
            }
            result.add(cpuName(data.getUint32(pos)));
        }
        return [...result];
    }
    if (data.getUint32(0, true) !== 0xfeedfacf || data.getUint32(12, true) !== 2) {
        throw new Error("Expected a 64-bit Mach-O app executable.");
    }
    const cpu = cpuName(data.getUint32(4, true));
    if (platform === "ios" && cpu !== "arm64") throw new Error("An iOS device build requires ARM64.");
    const end = 32 + data.getUint32(20, true);
    if (end > header.length) throw new Error("Truncated or oversized Mach-O load commands.");
    let pos = 32;
    let target: number | undefined;
    for (let i = 0; i < data.getUint32(16, true); i++) {
        if (pos + 8 > end) throw new Error("Missing Mach-O load command.");
        const command = data.getUint32(pos, true);
        const length = data.getUint32(pos + 4, true);
        if (length < 8 || pos + length > end) throw new Error("Invalid Mach-O load command.");
        if (command === 0x32 && length >= 24) target = data.getUint32(pos + 8, true); // LC_BUILD_VERSION
        if (command === 0x24) target = 1; // LC_VERSION_MIN_MACOSX
        if (command === 0x25) target = 2; // LC_VERSION_MIN_IPHONEOS
        if (command === 0x2c && length >= 24 && data.getUint32(pos + 16, true) !== 0) {
            throw new Error("Encrypted executables are unsupported. Use a development export from Xcode.");
        }
        pos += length;
    }
    if (pos !== end || target !== (platform === "ios" ? 2 : 1)) {
        throw new Error(
            platform === "ios"
                ? "Expected an iOS device executable. Simulator builds are unsupported."
                : "Expected a macOS executable."
        );
    }
    return [cpu];
}
