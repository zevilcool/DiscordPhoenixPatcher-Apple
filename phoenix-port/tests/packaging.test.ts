// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { inspectRuntime, stageApp } from "../scripts/package-mac.mjs";

function fixture() {
    const bytes = Buffer.alloc(64);
    bytes.writeUInt32LE(0xfeedfacf, 0);
    bytes.writeUInt32LE(0x0100000c, 4);
    bytes.writeUInt32LE(2, 12);
    return bytes;
}

test("runtime staging rejects non-Mach-O, wrong architecture and non-executable headers", () => {
    assert.throws(() => inspectRuntime(Buffer.alloc(1)), /Mach-O/);
    const bytes = fixture();
    assert.match(inspectRuntime(bytes), /^[a-f0-9]{64}$/);
    bytes.writeUInt32LE(0x01000007, 4);
    assert.throws(() => inspectRuntime(bytes), /ARM64/);
    bytes.writeUInt32LE(0x0100000c, 4);
    bytes.writeUInt32LE(6, 12);
    assert.throws(() => inspectRuntime(bytes), /executable/);
});

test("app staging bundles runtime, UI, worker, license and honest manifest without modifying input", async () => {
    const directory = await mkdtemp(join(tmpdir(), "vcph-stage-test-"));
    try {
        const runtimePath = join(directory, "node");
        const runtimeLicense = join(directory, "LICENSE");
        const output = join(directory, "Companion.app");
        const bytes = fixture();
        const hash = createHash("sha256").update(bytes).digest("hex");
        await writeFile(runtimePath, bytes);
        await chmod(runtimePath, 0o644);
        await writeFile(runtimeLicense, "Node runtime distribution license\n".repeat(10));
        const options = { runtimePath, runtimeSHA256: hash, runtimeLicense, output };
        await assert.rejects(stageApp({ ...options, runtimeSHA256: "0".repeat(64) }), /mismatch/);
        await assert.rejects(lstat(output));
        await stageApp(options);
        assert.deepEqual(await readFile(runtimePath), bytes);
        assert.deepEqual(await readFile(join(output, "Contents/MacOS/node")), bytes);
        assert.equal((await lstat(join(output, "Contents/MacOS/node"))).mode & 0o777, 0o755);
        assert.equal((await lstat(runtimePath)).mode & 0o777, 0o644);
        const resources = join(output, "Contents/Resources");
        for (const name of [
            "port/dist/worker.js",
            "port/dist/companion.js",
            "port/companion/index.html",
            "port/LICENSE",
            "NODE-LICENSE"
        ])
            assert.ok((await lstat(join(resources, name))).isFile());
        const manifest = JSON.parse(await readFile(join(resources, "runtime-manifest.json"), "utf8"));
        assert.equal(manifest.nativeHooksVerified, false);
        assert.equal(manifest.signed, false);
        assert.equal(manifest.runtimeSHA256, hash);
        await assert.rejects(stageApp(options), /Output exists/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test("staging refuses missing runtime license and preserves an existing output", async () => {
    const directory = await mkdtemp(join(tmpdir(), "vcph-stage-fail-"));
    try {
        const runtimePath = join(directory, "node");
        const runtimeLicense = join(directory, "LICENSE");
        const output = join(directory, "Existing.app");
        await writeFile(runtimePath, fixture());
        const options = { runtimePath, runtimeSHA256: inspectRuntime(fixture()), runtimeLicense, output };
        await assert.rejects(stageApp(options));
        await writeFile(runtimeLicense, "Complete license\n".repeat(20));
        await mkdir(output);
        await writeFile(join(output, "sentinel"), "original");
        await assert.rejects(stageApp(options), /Output exists/);
        assert.equal(await readFile(join(output, "sentinel"), "utf8"), "original");
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test("packaged runtime smoke path exercises companion and worker without dependencies", async () => {
    const { stdout } = await promisify(execFile)(
        process.execPath,
        [fileURLToPath(new URL("../dist/package-smoke.js", import.meta.url))],
        { timeout: 10_000 }
    );
    assert.equal(stdout.trim(), "companion-smoke-ok");
});
