import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import { downloadVesktop } from "../scripts/lib/vesktop.ts";
import { vesktopAsset, vesktopVersion } from "../src/desktop/vesktop.ts";

const contents = "sample download";
const asset = {
    ...vesktopAsset("linux", "x64"),
    size: contents.length,
    sha256: createHash("sha256").update(contents).digest("hex")
};
const cdn = "https://release-assets.githubusercontent.com/github-production-release-asset/621059019/file";

async function output(t: TestContext) {
    const directory = await mkdtemp(join(tmpdir(), "vesktop-test-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    return { directory, path: join(directory, asset.filename) };
}

test("maps the six desktop targets to five pinned Vesktop release files", () => {
    const files = [
        ["win", "x64", "-win.zip"],
        ["win", "arm64", "-arm64-win.zip"],
        ["linux", "x64", ".AppImage"],
        ["linux", "arm64", "-arm64.AppImage"],
        ["osx", "arm64", "-universal.dmg"],
        ["osx", "x64", "-universal.dmg"]
    ];
    const hashes = new Set<string>();
    for (const [platform, arch, suffix] of files) {
        const file = vesktopAsset(platform, arch);
        assert.equal(file.filename, `Vesktop-${vesktopVersion}${suffix}`);
        assert.equal(
            file.url,
            `https://github.com/Vencord/Vesktop/releases/download/v${vesktopVersion}/${file.filename}`
        );
        assert.ok(Number.isSafeInteger(file.size) && file.size > 0);
        assert.match(file.sha256, /^[a-f0-9]{64}$/);
        hashes.add(file.sha256);
    }
    assert.equal(hashes.size, 5);
    assert.deepEqual(vesktopAsset("osx", "arm64"), vesktopAsset("osx", "x64"));
    for (const platform of ["android", "ios", "toString", "__proto__", ""]) {
        assert.throws(() => vesktopAsset(platform, "arm64"), /--platform/);
    }
    assert.throws(() => vesktopAsset("linux", "ia32"), /--architecture/);
});

test("the CLI reports the selected asset offline and rejects mobile and Phoenix flags", () => {
    const info = (...args: string[]) =>
        spawnSync(process.execPath, ["scripts/vencord.ts", "--info", ...args], { encoding: "utf8" });
    const result = info("--platform", "win", "--architecture", "arm64");
    assert.equal(result.status, 0, result.stderr);
    const file = JSON.parse(result.stdout);
    assert.equal(file.url, vesktopAsset("win", "arm64").url);
    assert.equal(file.sha256, vesktopAsset("win", "arm64").sha256);
    for (const os of ["android", "ios"]) {
        const failure = info("--platform", os);
        assert.equal(failure.status, 1);
        assert.match(failure.stderr, /--platform/);
    }
    assert.equal(info("--original").status, 1);
    assert.equal(info("--no-experiments").status, 1);
});

test("follows the Vesktop release redirect and only publishes a verified download", async t => {
    const { directory, path } = await output(t);
    const requests: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: string | URL, options: RequestInit) => {
        assert.equal(options.redirect, "manual");
        requests.push(String(url));
        return requests.length === 1 ? Response.redirect(cdn) : new Response(contents);
    });
    const progress: number[] = [];
    await downloadVesktop(asset, path, {
        onProgress: ({ completed }) => {
            assert.equal(existsSync(path), false);
            progress.push(completed);
        }
    });
    assert.deepEqual(requests, [asset.url, cdn]);
    assert.deepEqual(progress, [0, asset.size]);
    assert.equal(await readFile(path, "utf8"), contents);
    assert.deepEqual(await readdir(directory), [asset.filename]);
    await assert.rejects(downloadVesktop(asset, path), /already exists/);
    assert.equal(requests.length, 2);
    await writeFile(path, "old");
    await downloadVesktop(asset, path, { force: true });
    assert.equal(await readFile(path, "utf8"), contents);
});

test("refuses untrusted URLs and stops before following a second redirect", async t => {
    const { directory, path } = await output(t);
    let location = cdn;
    const requests = t.mock.method(globalThis, "fetch", async () => Response.redirect(location));
    await assert.rejects(downloadVesktop({ ...asset, url: "https://example.com/file" }, path), /release URL/);
    assert.equal(requests.mock.callCount(), 0);
    for (location of ["https://example.com/file", cdn.replace("https:", "http:"), cdn.replace("621059019", "1")]) {
        const count = requests.mock.callCount();
        await assert.rejects(downloadVesktop(asset, path), /redirect/);
        assert.equal(requests.mock.callCount(), count + 1);
    }
    location = cdn;
    await assert.rejects(downloadVesktop(asset, path), /HTTP 302/);
    assert.deepEqual(await readdir(directory), []);
});

test("size, digest, HTTP and stream failures preserve existing files and clean staging", async t => {
    const { directory, path } = await output(t);
    await writeFile(path, "original");
    const responses: [Response, RegExp][] = [
        [new Response(null, { status: 404 }), /HTTP 404/],
        [new Response(contents, { headers: { "content-length": "1" } }), /size differs/],
        [new Response(contents.slice(1)), /Incomplete/],
        [new Response(contents + "extra"), /exceeds/],
        [new Response(contents.toUpperCase()), /SHA-256/],
        [
            new Response(
                new ReadableStream({
                    pull() {
                        throw new Error("connection interrupted");
                    }
                })
            ),
            /interrupted/
        ]
    ];
    let current: Response;
    t.mock.method(globalThis, "fetch", async () => current);
    for (const [response, error] of responses) {
        current = response;
        await assert.rejects(downloadVesktop(asset, path, { force: true }), error);
        assert.equal(await readFile(path, "utf8"), "original");
        assert.deepEqual(await readdir(directory), [asset.filename]);
    }
});

test("cancellation and a competing output file cannot leave partial downloads", async t => {
    const { directory, path } = await output(t);
    t.mock.method(globalThis, "fetch", async () => new Response(contents));
    const controller = new AbortController();
    await assert.rejects(
        downloadVesktop(asset, path, {
            signal: controller.signal,
            onProgress: ({ completed }) => {
                if (completed) controller.abort();
            }
        }),
        { name: "AbortError" }
    );
    assert.deepEqual(await readdir(directory), []);
    await assert.rejects(
        downloadVesktop(asset, path, {
            onProgress: ({ completed }) => {
                if (completed) writeFileSync(path, "competing file");
            }
        }),
        /already exists/
    );
    assert.equal(await readFile(path, "utf8"), "competing file");
    assert.deepEqual(await readdir(directory), [asset.filename]);
});
