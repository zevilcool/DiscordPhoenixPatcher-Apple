import { readThinCode } from "../apple/executable.ts";
import { readMachO } from "../native/macho.ts";
import { type Bytes, text, view } from "../shared/binary.ts";

const getter = "_$sSo14NSUserDefaultsC20ExtensionCommonSwiftE19phoenixLaunchClientSSSgvgZ";

export function patchIosStartup(bytes: Bytes) {
    readThinCode(bytes, bytes.length, "ios", true);
    const data = view(bytes);
    let table: { offset: number; count: number; strings: number; size: number } | undefined;
    for (let command = 32, i = 0; i < data.getUint32(16, true); i++) {
        const type = data.getUint32(command, true);
        if (type === 2) {
            if (table || data.getUint32(command + 4, true) !== 24) throw new Error("Invalid iOS symbol table.");
            table = {
                offset: data.getUint32(command + 8, true),
                count: data.getUint32(command + 12, true),
                strings: data.getUint32(command + 16, true),
                size: data.getUint32(command + 20, true)
            };
        }
        command += data.getUint32(command + 4, true);
    }
    if (!table || table.offset + table.count * 16 > bytes.length || table.strings + table.size > bytes.length)
        throw new Error("Missing or invalid iOS startup symbols.");
    const code = readMachO(bytes).section("__TEXT,__text", true);
    const addresses: number[] = [];
    let address: number | undefined;
    for (let offset = table.offset; offset < table.offset + table.count * 16; offset += 16) {
        if ((data.getUint8(offset + 4) & 0xee) !== 0x0e) continue;
        const location = Number(data.getBigUint64(offset + 8, true));
        if (location < code.address || location >= code.address + code.bytes.length) continue;
        addresses.push(location);
        const index = data.getUint32(offset, true);
        if (index >= table.size) throw new Error("Invalid iOS symbol name.");
        const start = table.strings + index;
        const end = bytes.indexOf(0, start);
        if (end < start || end >= table.strings + table.size) throw new Error("Unterminated iOS symbol name.");
        if (text.decode(bytes.subarray(start, end)) === getter) {
            if (address !== undefined) throw new Error("Ambiguous iOS startup getter.");
            address = location;
        }
    }
    if (address === undefined) throw new Error("This build has no supported Phoenix startup getter.");
    let next = code.address + code.bytes.length;
    for (const value of addresses) if (value > address && value < next) next = value;
    if (address % 4 || next - address < 24) throw new Error("The Phoenix startup getter is too small to patch.");
    const offset = code.bytes.byteOffset - bytes.byteOffset + address - code.address;
    // Return Swift Optional<String>.some("phoenix") using its small-string representation.
    const parts = [0x6870, 0x656f, 0x696e, 0x0078];
    for (let i = 0; i < parts.length; i++)
        data.setUint32(offset + i * 4, ((i ? 0xf2800000 : 0xd2800000) | (i << 21) | (parts[i] << 5)) >>> 0, true);
    data.setUint32(offset + 16, (0xd2800001 | (3 << 21) | (0xe700 << 5)) >>> 0, true);
    data.setUint32(offset + 20, 0xd65f03c0, true);
    return offset;
}
