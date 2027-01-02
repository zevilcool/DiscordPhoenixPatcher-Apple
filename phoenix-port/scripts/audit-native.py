#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Read-only structural and direct-reference audit; never produces callable hooks."""
import argparse
import bisect
import hashlib
import json
import mmap
from pathlib import Path
import struct
import tempfile
import zipfile

PIN = "4b9163c7d778e63e56549e892d70b982886a978c10c50ce1d4854ee043297437"
ENTRY = "Discord Development.app/Contents/MacOS/Discord Development"
PREFIX = b"external/+desktop_crates+ld_desktop_src/misc/incubator/libdiscord/"
ANCHORS = {
    "desktop-composer-source": PREFIX + b"desktop/discord-desktop-chat/src/chat/composer.rs",
    "client-composer-source": PREFIX + b"crates/client/src/ops/composer.rs",
    "composer-type": b"discord_desktop_chat::chat::composer::",
    "composer-module": b"discord_desktop_chat::chat::composer",
    "reply-mention-field": b"should_mention",
    "reply-ping-off-field": b"reply_ping_off",
    "edit-field-ui": b"edit-field-text",
    "message-edit-source": PREFIX + b"crates/messaging/src/message_edit.rs",
    "message-send-source": PREFIX + b"crates/messaging/src/message_send.rs",
    "draft-state-type": b"libdiscord_state::draft",
}


class InvalidImage(ValueError):
    pass


def region(data, offset, size):
    if offset < 0 or size < 0 or offset + size > len(data):
        raise InvalidImage("Mach-O range is outside the file")
    return offset, offset + size


def unpack(data, fmt, offset):
    region(data, offset, struct.calcsize(fmt))
    return struct.unpack_from(fmt, data, offset)


def label(raw):
    return raw.split(b"\0", 1)[0].decode("ascii", "replace")


def parse_image(data):
    magic, cpu, _, filetype, count, size, flags, _ = unpack(data, "<8I", 0)
    if magic != 0xFEEDFACF or cpu != 0x0100000C or filetype != 2:
        raise InvalidImage("Expected a thin ARM64 Mach-O executable")
    if count > 65536:
        raise InvalidImage("Too many Mach-O load commands")
    _, command_end = region(data, 32, size)
    sections = []
    starts_range = None
    symtab = None
    text_base = None
    cursor = 32
    for _ in range(count):
        kind, command_size = unpack(data, "<II", cursor)
        if command_size < 8 or command_size % 8 or cursor + command_size > command_end:
            raise InvalidImage("Invalid Mach-O load command")
        if kind == 0x19:
            if command_size < 72:
                raise InvalidImage("Truncated segment command")
            segment = label(data[cursor + 8:cursor + 24])
            address, _, offset, file_size = unpack(data, "<4Q", cursor + 24)
            region(data, offset, file_size)
            if segment == "__TEXT":
                text_base = address
            section_count, = unpack(data, "<I", cursor + 64)
            if 72 + section_count * 80 > command_size:
                raise InvalidImage("Truncated section headers")
            for index in range(section_count):
                base = cursor + 72 + index * 80
                section = label(data[base:base + 16])
                section_segment = label(data[base + 16:base + 32])
                va, length, file_offset = unpack(data, "<QQI", base + 32)
                attributes, = unpack(data, "<I", base + 64)
                if attributes & 0xFF in (1, 0xC, 0x12):
                    continue
                region(data, file_offset, length)
                if file_offset < offset or file_offset + length > offset + file_size:
                    raise InvalidImage("Section is outside its file segment")
                sections.append({"segment": section_segment, "name": section,
                    "address": va, "offset": file_offset, "size": length,
                    "executable": bool(attributes & 0x80000400)})
        elif kind == 0x26:
            if command_size < 16:
                raise InvalidImage("Truncated function-starts command")
            offset, length = unpack(data, "<II", cursor + 8)
            starts_range = region(data, offset, length)
        elif kind == 2:
            if command_size < 24:
                raise InvalidImage("Truncated symbol-table command")
            symtab = unpack(data, "<4I", cursor + 8)
            region(data, symtab[0], symtab[1] * 16)
            region(data, symtab[2], symtab[3])
        cursor += command_size
    if cursor != command_end or text_base is None:
        raise InvalidImage("Inconsistent load-command region or missing text segment")
    functions = []
    if starts_range:
        current = text_base
        cursor, end = starts_range
        terminated = False
        while cursor < end:
            delta = shift = 0
            while True:
                if cursor >= end or shift >= 63:
                    raise InvalidImage("Invalid function-start ULEB128")
                byte = data[cursor]
                cursor += 1
                delta |= (byte & 0x7F) << shift
                if not byte & 0x80:
                    break
                shift += 7
            if delta == 0:
                terminated = True
                break
            current += delta
            if current % 4:
                raise InvalidImage("Unaligned ARM64 function start")
            functions.append(current)
        if not terminated:
            raise InvalidImage("Unterminated function-start stream")
    return {"sections": sections, "functions": functions, "symtab": symtab,
        "textBase": text_base, "flags": flags}


def signed(value, width):
    return value - (1 << width) if value & (1 << (width - 1)) else value


def direct_references(data, section, targets):
    offset, size, base = section["offset"], section["size"], section["address"]
    end = offset + size
    # Only ADR and adjacent ADRP + 64-bit ADD immediate are interpreted.
    # LDR chains, pointer tables and separated pairs are intentionally omitted.
    for position in range(offset, end - 3, 4):
        instruction, = struct.unpack_from("<I", data, position)
        opcode = instruction & 0x9F000000
        if opcode not in (0x10000000, 0x90000000):
            continue
        pc = base + position - offset
        immediate = signed(((instruction >> 5) & 0x7FFFF) << 2 | ((instruction >> 29) & 3), 21)
        if opcode == 0x10000000:
            target = pc + immediate
            if target in targets:
                yield pc, target, 4, "ADR"
        elif position + 8 <= end:
            partner, = struct.unpack_from("<I", data, position + 4)
            register = instruction & 31
            if register == 31 or partner & 0xFF800000 != 0x91000000 or (partner >> 5) & 31 != register:
                continue
            displacement = ((partner >> 10) & 0xFFF) << (12 if partner & (1 << 22) else 0)
            target = (pc & ~0xFFF) + immediate * 4096 + displacement
            if target in targets:
                yield pc, target, 8, "adjacent-ADRP-ADD"


def function_for(image, address, size):
    functions = image["functions"]
    index = bisect.bisect_right(functions, address) - 1
    if index < 0:
        return None
    section = next((s for s in image["sections"] if s["executable"] and
        s["address"] <= address < s["address"] + s["size"]), None)
    if not section:
        return None
    start = functions[index]
    end = min(functions[index + 1] if index + 1 < len(functions) else section["address"] + section["size"],
        section["address"] + section["size"])
    if start < section["address"] or address + size > end:
        return None
    return {"address": start, "end": end, "offset": section["offset"] + start - section["address"]}


def direct_callers(data, image, targets):
    for section in image["sections"]:
        if not section["executable"]:
            continue
        for position in range(section["offset"], section["offset"] + section["size"] - 3, 4):
            instruction, = struct.unpack_from("<I", data, position)
            if instruction & 0xFC000000 not in (0x94000000, 0x14000000):
                continue
            pc = section["address"] + position - section["offset"]
            target = pc + signed(instruction & 0x3FFFFFF, 26) * 4
            if target not in targets:
                continue
            function = function_for(image, pc, 4)
            if function and function["address"] == target:
                continue
            yield {"instructionAddress": pc, "targetAddress": target,
                "encoding": "BL" if instruction & 0x80000000 else "B-tail-or-jump",
                "callerFunctionAddress": function["address"] if function else None}


def analyze(data, expected_hash=PIN):
    digest = hashlib.sha256(data).hexdigest()
    if digest != expected_hash:
        raise InvalidImage("Executable SHA-256 does not match the pinned Phoenix fixture")
    image = parse_image(data)
    anchors = []
    targets = {}
    for name, needle in ANCHORS.items():
        matches = []
        for section in image["sections"]:
            if section["executable"] or section["segment"] == "__LINKEDIT":
                continue
            start, end = section["offset"], section["offset"] + section["size"]
            position = data.find(needle, start, end)
            while position >= 0:
                address = section["address"] + position - section["offset"]
                matches.append({"address": address, "offset": position,
                    "section": section["segment"] + "," + section["name"]})
                targets.setdefault(address, []).append(name)
                position = data.find(needle, position + 1, end)
        anchors.append({"name": name, "text": needle.decode(), "occurrences": matches})
    references = []
    candidates = {}
    for section in image["sections"]:
        if not section["executable"]:
            continue
        for pc, target, size, encoding in direct_references(data, section, targets):
            function = function_for(image, pc, size)
            reference = {"instructionAddress": pc, "anchorAddress": target,
                "anchors": targets[target], "encoding": encoding,
                "functionAddress": function["address"] if function else None}
            references.append(reference)
            if function:
                candidate = candidates.setdefault(function["address"], {**function, "anchors": set(), "referenceCount": 0})
                candidate["anchors"].update(targets[target])
                candidate["referenceCount"] += 1
    for candidate in candidates.values():
        candidate["anchors"] = sorted(candidate["anchors"])
        start = candidate["offset"]
        candidate["sha256"] = hashlib.sha256(data[start:start + candidate["end"] - candidate["address"]]).hexdigest()
        candidate["verifiedHook"] = False
    callers = list(direct_callers(data, image, set(candidates))) if candidates else []
    symbol_count = defined = 0
    matching_symbols = []
    if image["symtab"]:
        offset, symbol_count, strings, string_size = image["symtab"]
        for index in range(symbol_count):
            strx, kind, _, _, address = unpack(data, "<IBBHQ", offset + index * 16)
            if strx >= string_size:
                raise InvalidImage("Symbol name is outside the string table")
            if kind & 0xE0 or kind & 0x0E != 0x0E:
                continue
            defined += 1
            end = data.find(b"\0", strings + strx, strings + string_size)
            if end < 0:
                raise InvalidImage("Unterminated symbol name")
            name = data[strings + strx:end].decode("utf8", "replace")
            if any(term in name.lower() for term in ("composer", "draft", "reply", "message")):
                matching_symbols.append({"name": name, "address": address})
    return {"schemaVersion": 1, "fixtureSHA256": digest, "readOnly": True,
        "nativeHooksVerified": False, "callableHooks": [],
        "sections": image["sections"], "functionStartCount": len(image["functions"]),
        "symbolTable": {"total": symbol_count, "definedSectionSymbols": defined, "matchingDefinedSymbols": matching_symbols},
        "anchors": anchors, "directReferences": references,
        "candidateIncomingBranches": callers,
        "candidateFunctions": sorted(candidates.values(), key=lambda c: c["address"]),
        "limits": ["Unslid VM addresses; no callable ABI inferred.",
            "String references can be logging, rendering or error paths; they do not identify semantic entry points.",
            "Only ADR and adjacent ADRP+ADD references are recognized; pointer tables and separated instruction pairs are omitted.",
            "No native object layouts, ownership, threads, cancellation or commit boundaries are established.",
            "No code is executed, patched, signed or injected. Mac debugger evidence is still required."]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture", type=Path, help="Pinned main executable or original ARM64 bundle ZIP")
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    def audit(path):
        with path.open("rb") as source:
            if source.seek(0, 2) == 0:
                raise InvalidImage("Empty executable")
            source.seek(0)
            with mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ) as data:
                return analyze(data)
    if zipfile.is_zipfile(args.fixture):
        with zipfile.ZipFile(args.fixture) as archive, tempfile.TemporaryDirectory(prefix="vcph-audit-") as directory:
            entries = [entry for entry in archive.infolist() if entry.filename == ENTRY]
            if len(entries) != 1 or entries[0].file_size > 1024 * 1024 * 1024:
                raise InvalidImage("ZIP must contain one pinned main executable smaller than 1 GiB")
            temporary = Path(directory) / "Phoenix.arm64"
            with archive.open(entries[0]) as source, temporary.open("wb") as target:
                import shutil
                shutil.copyfileobj(source, target)
            report = audit(temporary)
    else:
        report = audit(args.fixture)
    args.report.parent.mkdir(parents=True, exist_ok=True)
    # Refuse overwrites, including the input fixture.
    with args.report.open("x") as output:
        json.dump(report, output, indent=4)
        output.write("\n")
    print(json.dumps({"report": str(args.report), "anchors": sum(len(a["occurrences"]) for a in report["anchors"]),
        "directReferences": len(report["directReferences"]), "candidateFunctions": len(report["candidateFunctions"]),
        "nativeHooksVerified": False}))


if __name__ == "__main__":
    main()
