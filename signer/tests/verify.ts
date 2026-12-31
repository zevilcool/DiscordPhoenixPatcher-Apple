import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { parse, type PlistValue } from "plist";

import { withIpa } from "../../src/ios/archive.ts";
import { readZip, unpack } from "../../src/shared/zip.ts";
import { openssl } from "./fixtures.ts";

function readDer(bytes: Buffer) {
    assert.ok(bytes.length >= 2);
    const tag = bytes[0];
    let pos = 2;
    let size = bytes[1];
    if (size & 128) {
        const count = size & 127;
        assert.ok(count > 0 && count <= 4 && bytes.length >= 2 + count);
        size = 0;
        for (let i = 0; i < count; i++) size = size * 256 + bytes[pos++];
    }
    assert.ok(pos + size <= bytes.length);
    return { tag, content: bytes.subarray(pos, pos + size), rest: bytes.subarray(pos + size) };
}

export function decodeDer(bytes: Buffer): PlistValue {
    const { tag, content, rest } = readDer(bytes);
    assert.equal(rest.length, 0);
    if (tag === 1) {
        assert.equal(content.length, 1);
        assert.ok(content[0] === 0 || content[0] === 255);
        return content[0] === 255;
    }
    if (tag === 2) {
        let value = content[0] & 128 ? -1n : 0n;
        for (const byte of content) value = (value << 8n) | BigInt(byte);
        return Number(value);
    }
    if (tag === 4) return new Uint8Array(content);
    if (tag === 12) return content.toString();
    if (tag === 24) {
        const value = content.toString();
        return new Date(value.replace(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/, "$1-$2-$3T$4:$5:$6Z"));
    }
    if (tag === 112) {
        const version = readDer(content);
        assert.equal(version.tag, 2);
        assert.deepEqual(version.content, Buffer.from([1]));
        assert.equal(version.rest[0], 176);
        return decodeDer(version.rest);
    }
    const values: Buffer[] = [];
    let remaining = content;
    while (remaining.length) {
        const item = readDer(remaining);
        values.push(remaining.subarray(0, remaining.length - item.rest.length));
        remaining = item.rest;
    }
    if (tag === 48) return values.map(decodeDer);
    assert.ok(tag === 49 || tag === 176);
    const dictionary: Record<string, PlistValue> = {};
    let previous: Buffer = Buffer.alloc(0);
    for (const pair of values) {
        const entry = readDer(pair);
        assert.equal(entry.tag, 48);
        const key = readDer(entry.content);
        assert.equal(key.tag, 12);
        if (tag === 176) assert.ok(Buffer.compare(previous, key.content) < 0);
        else assert.ok(Buffer.compare(previous, pair) <= 0);
        previous = tag === 176 ? key.content : pair;
        const name = key.content.toString();
        assert.ok(!Object.hasOwn(dictionary, name));
        dictionary[name] = decodeDer(key.rest);
    }
    return dictionary;
}

const digest = (algorithm: string, bytes: Uint8Array) => createHash(algorithm).update(bytes).digest();
const plist = (bytes: Uint8Array) => parse(bytes) as Record<string, PlistValue>;

export async function verifyIpa(blob: Blob, cwd: string, ca: string, expectedExecutables: number) {
    const entries = await readZip(blob);
    const modes = await withIpa(
        blob,
        async files => new Map([...files].map(([name, entry]) => [name, entry.unixMode]))
    );
    const files = new Map<string, Buffer>();
    for (const entry of entries) {
        assert.ok(entry.name.startsWith("Payload/Test.app/"));
        assert.ok(!entry.name.endsWith("/old"));
        assert.ok(!files.has(entry.name));
        files.set(entry.name, Buffer.from(await unpack(entry)));
    }
    let executables = 0;
    let pages = 0;
    let seals = 0;
    for (const [name, bytes] of files) {
        if (name.endsWith("/_CodeSignature/CodeResources")) {
            const root = name.slice(0, -"_CodeSignature/CodeResources".length);
            const manifest = plist(bytes);
            for (const [key, value] of Object.entries(manifest.files2 as Record<string, PlistValue>)) {
                const resource = files.get(root + key);
                assert.ok(resource, root + key);
                const hashes = value as Record<string, PlistValue>;
                assert.deepEqual(Buffer.from(hashes.hash as Uint8Array), digest("sha1", resource));
                assert.deepEqual(Buffer.from(hashes.hash2 as Uint8Array), digest("sha256", resource));
                seals++;
            }
            for (const [path, resource] of files) {
                if (!path.startsWith(root)) continue;
                const key = path.slice(root.length);
                if (["Info.plist", "PkgInfo"].includes(key) || key.startsWith("_CodeSignature/")) continue;
                const info = plist(files.get(root + "Info.plist")!);
                if (key === info.CFBundleExecutable) continue;
                assert.ok(Object.hasOwn(manifest.files2 as object, key), "Unsealed resource " + path);
                assert.ok(resource);
            }
        }
        if (bytes.length < 32 || bytes.readUInt32LE(0) !== 0xfeedfacf) continue;
        executables++;
        const mode = modes.get(name)!;
        assert.equal(mode & 0o111, 0o111);
        let pos = 32;
        let offset = 0;
        let length = 0;
        let textOffset = 0;
        let textLength = 0;
        for (let i = 0; i < bytes.readUInt32LE(16); i++) {
            const command = bytes.readUInt32LE(pos);
            const size = bytes.readUInt32LE(pos + 4);
            if (command === 0x1d) {
                assert.equal(offset, 0);
                offset = bytes.readUInt32LE(pos + 8);
                length = bytes.readUInt32LE(pos + 12);
            }
            if (command === 0x19) {
                const segment = bytes
                    .subarray(pos + 8, pos + 24)
                    .toString()
                    .replace(/\0.*$/, "");
                if (segment === "__TEXT") {
                    textOffset = Number(bytes.readBigUInt64LE(pos + 40));
                    textLength = Number(bytes.readBigUInt64LE(pos + 48));
                }
                if (segment === "__LINKEDIT") {
                    assert.equal(
                        Number(bytes.readBigUInt64LE(pos + 40) + bytes.readBigUInt64LE(pos + 48)),
                        bytes.length
                    );
                }
            }
            pos += size;
        }
        assert.ok(offset >= pos);
        assert.equal(offset + length, bytes.length);
        const signature = bytes.subarray(offset, offset + length);
        assert.equal(signature.readUInt32BE(0), 0xfade0cc0);
        const total = signature.readUInt32BE(4);
        assert.ok(total <= length);
        assert.ok(signature.subarray(total).every(byte => byte === 0));
        const slots = new Map<number, Buffer>();
        for (let i = 0; i < signature.readUInt32BE(8); i++) {
            const slot = signature.readUInt32BE(12 + i * 8);
            const start = signature.readUInt32BE(16 + i * 8);
            const size = signature.readUInt32BE(start + 4);
            assert.ok(start + size <= total && !slots.has(slot));
            slots.set(slot, signature.subarray(start, start + size));
        }
        const directory = slots.get(0)!;
        assert.equal(directory.readUInt32BE(0), 0xfade0c02);
        assert.ok(!(directory.readUInt32BE(12) & 2));
        const hashOffset = directory.readUInt32BE(16);
        const special = directory.readUInt32BE(24);
        const count = directory.readUInt32BE(28);
        assert.equal(directory.readUInt32BE(32), offset);
        assert.equal(directory[36], 32);
        assert.equal(directory[37], 2);
        assert.equal(directory[39], 12);
        assert.equal(directory.readBigUInt64BE(64), BigInt(textOffset));
        assert.equal(directory.readBigUInt64BE(72), BigInt(textLength));
        assert.equal(count, Math.ceil(offset / 4096));
        for (let i = 0; i < count; i++) {
            assert.deepEqual(
                directory.subarray(hashOffset + i * 32, hashOffset + (i + 1) * 32),
                digest("sha256", bytes.subarray(i * 4096, Math.min((i + 1) * 4096, offset)))
            );
            pages++;
        }
        const root = name.slice(0, name.lastIndexOf("/") + 1);
        const bundled = files.get(root + "Info.plist");
        const info = bundled && plist(bundled);
        const isMain = info?.CFBundleExecutable === name.slice(root.length);
        const expected = new Map<number, Uint8Array>([[2, slots.get(2)!]]);
        if (isMain) {
            expected.set(1, bundled!);
            expected.set(3, files.get(root + "_CodeSignature/CodeResources")!);
        }
        const executable = bytes.readUInt32LE(12) === 2;
        if (executable) {
            expected.set(5, slots.get(5)!);
            expected.set(7, slots.get(7)!);
            assert.deepEqual(decodeDer(slots.get(7)!.subarray(8)), parse(slots.get(5)!.subarray(8)));
            assert.equal(directory.readBigUInt64BE(80) & 1n, 1n);
        } else {
            assert.ok(!slots.has(5) && !slots.has(7));
        }
        for (let slot = 1; slot <= special; slot++) {
            const value = expected.get(slot);
            const hash = value ? digest("sha256", value) : Buffer.alloc(32);
            assert.deepEqual(directory.subarray(hashOffset - slot * 32, hashOffset - (slot - 1) * 32), hash);
        }
        writeFileSync(join(cwd, "verify.cd"), directory);
        writeFileSync(join(cwd, "verify.cms"), slots.get(0x10000)!.subarray(8));
        openssl(cwd, [
            "cms",
            "-verify",
            "-binary",
            "-inform",
            "DER",
            "-in",
            "verify.cms",
            "-content",
            "verify.cd",
            "-CAfile",
            ca,
            "-purpose",
            "any",
            "-ignore_critical",
            "-out",
            "/dev/null"
        ]);
    }
    assert.equal(executables, expectedExecutables);
    return { executables, pages, seals };
}
