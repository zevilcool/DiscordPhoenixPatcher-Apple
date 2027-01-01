import { type Bytes, view } from "../shared/binary.ts";
import { readElf } from "./elf.ts";
import { readMachO } from "./macho.ts";
import { readPe } from "./pe.ts";

export type MappedSection = { address: number; bytes: Bytes };
export type CodeRange = { start: number; end: number };

export function readNativeImage(bytes: Bytes) {
    if (bytes[0] === 0x4d && bytes[1] === 0x5a) {
        return { format: "PE" as const, image: readPe(bytes), text: ".text", constants: ".rdata" };
    }
    if (bytes.length >= 4 && view(bytes).getUint32(0, true) === 0xfeedfacf) {
        const image = readMachO(bytes);
        return {
            format: "Mach-O" as const,
            image,
            text: "__TEXT,__text",
            constants: image.constants
        };
    }
    return { format: "ELF" as const, image: readElf(bytes), text: ".text", constants: ".rodata" };
}
