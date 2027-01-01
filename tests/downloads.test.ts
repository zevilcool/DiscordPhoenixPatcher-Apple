import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { downloadServer } from "../scripts/downloadServer.ts";
import { DownloadCache } from "../scripts/lib/downloadCache.ts";
import { fetchApp } from "../src/web/browser/download.ts";

test("source cache verifies downloads, deduplicates requests and removes failed partial files", async t => {
    const directory = await mkdtemp(join(tmpdir(), "phoenix-downloads-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const cache = new DownloadCache(directory);
    const bytes = new TextEncoder().encode("a complete provider app");
    const expected = { size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
    let calls = 0;
    const load = async () => {
        calls++;
        return new Response(bytes);
    };
    const [first, second] = await Promise.all([
        cache.get("source.ipa", load, expected),
        cache.get("source.ipa", load, expected)
    ]);
    assert.equal(first, second);
    assert.equal(calls, 1);
    assert.deepEqual(await readFile(first), Buffer.from(bytes));
    await cache.get(
        "source.ipa",
        () => {
            throw new Error("should use cache");
        },
        expected
    );
    await assert.rejects(
        cache.get("wrong.ipa", () => Promise.resolve(new Response(bytes)), { ...expected, sha256: "0".repeat(64) }),
        /SHA-256/
    );
    await assert.rejects(
        cache.get("short.ipa", () => Promise.resolve(new Response(bytes.subarray(1))), expected),
        /incomplete/
    );
    await assert.rejects(cache.get("../outside", load, expected), /filename/);
    assert.deepEqual(await readdir(directory), ["source.ipa"]);
});

test("download service rejects arbitrary sources, invalid platforms and unapproved origins", async t => {
    const directory = await mkdtemp(join(tmpdir(), "phoenix-service-"));
    const server = downloadServer(directory);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(async () => {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => server.close(error => (error ? reject(error) : resolve())));
        await rm(directory, { recursive: true, force: true });
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = "http://127.0.0.1:" + address.port;
    assert.equal((await fetch(base + "/api/desktop?platform=other&arch=x64")).status, 400);
    assert.equal((await fetch(base + "/api/download?version=bad&split=base")).status, 400);
    assert.equal((await fetch(base + "/api/download?version=1&split=../../secret")).status, 400);
    assert.equal((await fetch(base + "/proxy?url=http://127.0.0.1/")).status, 404);
    assert.equal((await fetch(base + "/health", { method: "POST" })).status, 405);
    assert.equal((await fetch(base + "/health", { headers: { Origin: "https://example.com" } })).status, 403);
    const health = await fetch(base + "/health", { headers: { Origin: "https://zevilcool.github.io" } });
    assert.equal(health.headers.get("Access-Control-Allow-Origin"), "https://zevilcool.github.io");
    assert.equal(health.headers.get("Access-Control-Allow-Credentials"), null);
    assert.deepEqual(await health.json(), { status: "ok", platforms: ["ios", "android", "win", "osx", "linux"] });
});

test("browser source verification rejects an altered or truncated provider file", async t => {
    const original = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = original;
    });
    const data = new Uint8Array([1, 2, 3, 4]);
    const expected = { size: data.length, sha256: createHash("sha256").update(data).digest("hex") };
    globalThis.fetch = async () => new Response(data);
    assert.equal((await fetchApp("https://provider.example/app", expected, () => {})).size, 4);
    await assert.rejects(
        fetchApp("https://provider.example/app", { ...expected, sha256: "0".repeat(64) }, () => {}),
        /SHA-256/
    );
    await assert.rejects(
        fetchApp("https://provider.example/app", { ...expected, size: 5 }, () => {}),
        /incomplete/
    );
    await assert.rejects(
        fetchApp("https://provider.example/app", { ...expected, size: 3 }, () => {}),
        /larger/
    );
});
