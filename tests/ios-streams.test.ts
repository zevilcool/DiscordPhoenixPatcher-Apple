import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { inflateRawSync } from "node:zlib";

import { withIpa } from "../src/ios/archive.ts";
import { streamBytes } from "../src/shared/binary.ts";
import { compressFile, pack, storeFile } from "../src/shared/zip.ts";

test("streams borrowed executable bytes through compression and storage without changing their content", async () => {
    const bytes = new Uint8Array(9 * 1024 * 1024 + 17);
    for (let offset = 0; offset < bytes.length; offset += 32) {
        bytes.set(
            createHash("sha256")
                .update(String(offset))
                .digest()
                .subarray(0, bytes.length - offset),
            offset
        );
    }
    const name = "Payload/Test.app/Test";
    for (const compress of [false, true]) {
        const entry = await (compress ? compressFile : storeFile)(name, streamBytes(bytes), 0o100755);
        assert.equal(entry.size, bytes.length);
        const output = Buffer.from(await entry.body.arrayBuffer());
        assert.deepEqual(compress ? inflateRawSync(output) : output, Buffer.from(bytes));
        const { files, directory, end } = pack([entry]);
        await withIpa(new Blob([files, directory, end]), async files => {
            const file = files.get(name)!;
            assert.equal(file.executable, true);
            assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
        });
    }
});

test("compresses an empty borrowed buffer into a valid ZIP entry", async () => {
    const entry = await compressFile("Payload/Test.app/empty", streamBytes(new Uint8Array()), 0o100644);
    assert.equal(entry.size, 0);
    assert.equal(entry.crc, 0);
    assert.equal(inflateRawSync(Buffer.from(await entry.body.arrayBuffer())).length, 0);
});
