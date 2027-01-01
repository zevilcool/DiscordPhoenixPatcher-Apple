import assert from "node:assert/strict";
import { test } from "node:test";

import { BlobReader, ZipReader } from "@zip.js/zip.js/lib/zip-core-native.js";

import { patchIpa } from "../src/ios/archive.ts";
import { patchIosStartup } from "../src/ios/startup.ts";
import { patchPhoenixHost } from "../src/native/host.ts";
import { utf8, view } from "../src/shared/binary.ts";
import { appFiles, ipa, phoenixMachO, root } from "./fixtures.ts";

function startup() {
    const original = phoenixMachO();
    const name = utf8.encode("\0_$sSo14NSUserDefaultsC20ExtensionCommonSwiftE19phoenixLaunchClientSSSgvgZ\0");
    const bytes = new Uint8Array(original.length + 16 + name.length);
    bytes.set(original);
    const data = view(bytes);
    data.setUint32(12, 6, true);
    data.setBigUint64(32 + 72 + 32, 0x100000200n, true);
    data.setBigUint64(32 + 72 + 40, 24n, true);
    data.setUint32(32 + 72 + 48, 512, true);
    const command = 32 + data.getUint32(20, true);
    data.setUint32(16, data.getUint32(16, true) + 1, true);
    data.setUint32(20, data.getUint32(20, true) + 24, true);
    data.setUint32(command, 2, true);
    data.setUint32(command + 4, 24, true);
    data.setUint32(command + 8, original.length, true);
    data.setUint32(command + 12, 1, true);
    data.setUint32(command + 16, original.length + 16, true);
    data.setUint32(command + 20, name.length, true);
    data.setUint32(original.length, 1, true);
    data.setUint8(original.length + 4, 0x0f);
    data.setUint8(original.length + 5, 1);
    data.setBigUint64(original.length + 8, 0x100000200n, true);
    bytes.set(name, original.length + 16);
    return bytes;
}

test("iPhone startup patch uses a defined, bounded ARM64 getter and preserves surrounding code", () => {
    const bytes = startup();
    const original = bytes.slice();
    assert.equal(patchIosStartup(bytes), 512);
    assert.deepEqual(bytes.subarray(0, 512), original.subarray(0, 512));
    assert.deepEqual(bytes.subarray(536), original.subarray(536));
    assert.equal(view(bytes).getUint32(532, true), 0xd65f03c0);
    const missing = startup();
    missing[missing.length - 2] = 0x41;
    assert.throws(() => patchIosStartup(missing), /no supported/);
    const truncated = startup().subarray(0, 1050);
    assert.throws(() => patchIosStartup(truncated), /symbols/);
});

test("patches the Phoenix framework and sideload startup while preserving the main executable and resources", async () => {
    const framework = phoenixMachO();
    view(framework).setUint32(12, 6, true);
    const target = root + "Frameworks/PhoenixFatClient.framework/PhoenixFatClient";
    const launch = root + "Frameworks/DiscordExtensionShared.framework/DiscordExtensionShared";
    const input = await ipa({ ...appFiles, [target]: framework, [launch]: startup() }, true);
    const { blob, offsets } = await patchIpa(input);
    assert.deepEqual(offsets, [520]);
    const reader = new ZipReader(new BlobReader(blob), { useWebWorkers: false, checkCrc32: true });
    try {
        const entries = await reader.getEntries();
        for (const [path, original] of Object.entries(appFiles)) {
            const entry = entries.find(entry => entry.filename === path);
            assert.ok(entry && !entry.directory);
            assert.deepEqual(new Uint8Array(await entry.arrayBuffer()), original);
        }
        const entry = entries.find(entry => entry.filename === target);
        assert.ok(entry && !entry.directory);
        assert.equal(view(new Uint8Array(await entry.arrayBuffer())).getUint32(520, true), 0x52800020);
    } finally {
        await reader.close();
    }
    await assert.rejects(patchIpa(await ipa({ ...appFiles, [target]: framework })), /startup framework/);
});

test("recognizes the separate read-only constants segment used by iPhone Phoenix frameworks", () => {
    const bytes = phoenixMachO();
    const section = 32 + 72 + 80;
    bytes.fill(0, section + 16, section + 32);
    bytes.set(utf8.encode("__RODATA"), section + 16);
    assert.deepEqual(patchPhoenixHost(bytes, "arm64-v8a").offsets, [520]);
});
