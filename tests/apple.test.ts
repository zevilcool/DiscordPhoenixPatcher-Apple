import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { brotliCompressSync } from "node:zlib";

import { BlobReader, ZipReader } from "@zip.js/zip.js/lib/zip-core-native.js";
import { build, buildBinary } from "plist";

import { type AppleTool, checkProfile } from "../scripts/lib/apple.ts";
import { exportApple } from "../scripts/lib/exportApple.ts";
import { inspectIos } from "../scripts/lib/ios.ts";
import { readBundleInfo, supportsVersion } from "../src/apple/bundle.ts";
import { readArchitectures } from "../src/apple/executable.ts";
import { desktopZip } from "../src/desktop/archive.ts";
import { inspectIpa } from "../src/ios/archive.ts";
import { detectPlatform } from "../src/web/browser/architecture.ts";
import { appFiles, contents, executable, ipa, macResources, macTar, metadata, root } from "./fixtures.ts";

test("selects the Apple platform without treating a touch iPad as a Mac", () => {
    const mac = { platform: "MacIntel", userAgent: "Macintosh", maxTouchPoints: 0 };
    assert.equal(detectPlatform(mac), "macos");
    assert.equal(detectPlatform({ ...mac, maxTouchPoints: 5 }), "ios");
    assert.equal(detectPlatform({ ...mac, userAgent: "iPhone" }), "ios");
    assert.equal(detectPlatform({ ...mac, userAgent: "Android" }), "android");
    assert.equal(detectPlatform({ ...mac, platform: "Win32" }), "desktop");
});

test("compares numeric OS versions and validates input", () => {
    assert.equal(supportsVersion("17.10", "17.9"), true);
    assert.equal(supportsVersion("18", "18.0.1"), false);
    assert.equal(supportsVersion("17.4.0", "17.4"), true);
    assert.throws(() => supportsVersion("17.x", "17"), /OS version/);
});

test("checks XML and binary plists, with stored and deflated entries", async () => {
    const report = await inspectIpa(await ipa(), "17.3");
    assert.match(report.warnings[0], /17\.4/);
    const archive = await ipa(
        {
            ...appFiles,
            [root + "Info.plist"]: buildBinary(metadata),
            [root + "Frameworks/Test.framework/Info.plist"]: buildBinary({}),
            [root + "PlugIns/Share.appex/Info.plist"]: buildBinary({})
        },
        true
    );
    const binary = await inspectIpa(archive, "18.0");
    assert.equal(binary.architecture, "arm64");
    assert.equal(binary.id, metadata.CFBundleIdentifier);
    assert.equal(binary.frameworks, 1);
    assert.equal(binary.extensions, 1);
    assert.deepEqual(binary.warnings, []);
});

test("distinguishes absent profile and signature files from failed reads", async () => {
    const report = await inspectIpa(
        await ipa({ [root + "Info.plist"]: buildBinary(metadata), [root + "Test"]: executable() })
    );
    assert.equal(report.warnings.length, 2);
    await assert.rejects(inspectIpa(new Blob(["invalid"])), /zip|directory/i);
    await assert.rejects(inspectIpa(await ipa({ [root + "Info.plist"]: buildBinary(metadata) })), /missing/);
    await assert.rejects(inspectIpa(await ipa(appFiles, false, 0o100644)), /permissions/);
});

test("rejects unsupported archives before writing files", async () => {
    for (const name of ["../escape", root + "../Test", root + "test", "Payload/Second.app/Test"]) {
        await assert.rejects(inspectIpa(await ipa({ ...appFiles, [name]: executable() })), /unsafe|duplicate|one app/i);
    }
    await assert.rejects(inspectIpa(await ipa(appFiles, false, 0o120777)), /linked/);
    await assert.rejects(
        inspectIpa(await ipa({ ...appFiles, [root + "Info.plist"]: new Uint8Array(1024 * 1024 + 1) })),
        /1 MiB/
    );
    assert.throws(
        () => readBundleInfo(buildBinary({ ...metadata, CFBundleExecutable: "../Test" }), "ios"),
        /executable name/
    );
});

test("rejects damaged executable contents and aborted checks", async () => {
    const bytes = new Uint8Array(await (await ipa()).arrayBuffer());
    const offset = Buffer.from(bytes).indexOf(executable());
    assert.ok(offset > 0);
    bytes[offset + 54] ^= 1;
    await assert.rejects(inspectIpa(new Blob([bytes])), /crc|signature/i);
    await assert.rejects(inspectIpa(await ipa(), undefined, AbortSignal.abort()));
});

test("rejects simulator, desktop, unsupported CPU, encrypted and malformed executables", () => {
    for (const bytes of [executable(7), executable(1), executable(2, 0x01000007), new Uint8Array(4)]) {
        assert.throws(() => readArchitectures(bytes, bytes.length, "ios"));
    }
    const malformed = executable();
    malformed[36] = 0;
    assert.throws(() => readArchitectures(malformed, malformed.length, "ios"), /load command/);
    const encrypted = executable();
    encrypted[32] = 0x2c;
    encrypted[48] = 1;
    assert.throws(() => readArchitectures(encrypted, encrypted.length, "ios"), /Encrypted/);
});

const profile = {
    ApplicationIdentifierPrefix: ["TEAM"],
    Entitlements: { "application-identifier": "TEAM.org.example.*" },
    Platform: ["iOS"],
    ExpirationDate: new Date("2099-01-01"),
    ProvisionedDevices: ["DEVICE"]
};

test("matches the profile to the signed App ID, platform, device and expiry", () => {
    const id = metadata.CFBundleIdentifier;
    const signedId = `TEAM.${id}`;
    const plist = build(profile);
    assert.equal(checkProfile(plist, id, signedId, "device"), profile.ExpirationDate.toISOString());
    assert.throws(() => checkProfile(plist, "org.example2.Test", "TEAM.org.example2.Test"), /cover/);
    assert.throws(() => checkProfile(plist, id, `OTHER.${id}`), /cover/);
    assert.throws(() => checkProfile(plist, id, signedId, "other"), /registered/);
    assert.throws(() => checkProfile(build({ ...profile, Platform: ["OSX"] }), id, signedId), /iOS profile/);
    assert.throws(() => checkProfile(build({ ...profile, ExpirationDate: new Date(0) }), id, signedId), /expired/);
});

test("checks each app and extension once and cleans up after both success and failure", async t => {
    const dir = await mkdtemp(join(tmpdir(), "ios-test-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const path = join(dir, "Test.ipa");
    const ext = root + "PlugIns/Share.appex/";
    const file = await ipa(
        {
            ...appFiles,
            [ext + "Info.plist"]: buildBinary({ CFBundleIdentifier: "org.example.Test.Share" }),
            [ext + "embedded.mobileprovision"]: buildBinary({})
        },
        true
    );
    await writeFile(path, new Uint8Array(await file.arrayBuffer()));
    const checked: string[] = [];
    let extracted = "";
    const run: AppleTool = async (tool, args) => {
        const target = args.at(-1)!;
        assert.ok(existsSync(target));
        if (args[0] === "--verify") {
            assert.equal(tool, "codesign");
            assert.ok(args.includes("--deep"));
            extracted = target;
            return "";
        }
        if (tool === "codesign") {
            assert.deepEqual(args.slice(0, -1), ["--display", "--entitlements", "-", "--xml"]);
            return build({
                "application-identifier": "TEAM.org.example.Test" + (target.endsWith(".appex") ? ".Share" : "")
            });
        }
        assert.equal(tool, "security");
        checked.push(basename(dirname(target)));
        return target.includes(".appex")
            ? build({ ...profile, ExpirationDate: new Date("2098-01-01"), ProvisionedDevices: ["DEVICE"] })
            : build({ ...profile, ProvisionedDevices: ["DEVICE", "SECOND"] });
    };
    const report = await inspectIos(path, { device: "DEVICE" }, run);
    assert.deepEqual(checked, ["Test.app", "Share.appex"]);
    assert.ok(report.verified);
    assert.equal(report.expires, "2098-01-01T00:00:00.000Z");
    assert.ok(!existsSync(extracted));
    await assert.rejects(inspectIos(path, { device: "SECOND" }, run), /not registered.*Test.Share/);
    assert.ok(!existsSync(extracted));
});

test("local Xcode export only publishes a verified product and refuses uploads and overwrites", async t => {
    const dir = await mkdtemp(join(tmpdir(), "export-test-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const archive = join(dir, "My App.xcarchive");
    const options = join(dir, "ExportOptions.plist");
    const output = join(dir, "output");
    await mkdir(archive);
    const blob = await ipa();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let calls = 0;
    let valid = false;
    const run: AppleTool = async (tool, args) => {
        calls++;
        if (tool === "xcodebuild") {
            assert.deepEqual(args.slice(0, 4), ["-exportArchive", "-archivePath", archive, "-exportOptionsPlist"]);
            assert.deepEqual(await readFile(args[4]), await readFile(options));
            assert.equal(args[5], "-exportPath");
            await mkdir(args[6]);
            await writeFile(join(args[6], "App.ipa"), bytes);
            await writeFile(join(args[6], "DistributionSummary.plist"), "private");
            return "";
        }
        if (tool === "security") return build(profile);
        assert.equal(tool, "codesign");
        if (!valid) throw new Error("Signature rejected");
        return build({ "application-identifier": "TEAM.org.example.Test" });
    };
    const perform = () => exportApple(archive, options, output, run);
    for (const settings of [
        { method: "debugging", destination: "upload" },
        { method: "app-store-connect", destination: "export" }
    ]) {
        await writeFile(options, build(settings));
        await assert.rejects(perform(), /local/);
    }
    assert.equal(calls, 0);
    await writeFile(options, build({ method: "debugging", destination: "export" }));
    await assert.rejects(perform(), /Signature rejected/);
    assert.deepEqual((await readdir(dir)).sort(), ["ExportOptions.plist", "My App.xcarchive"]);
    valid = true;
    const product = await perform();
    assert.equal(product, join(output, "App.ipa"));
    assert.deepEqual(new Uint8Array(await readFile(product)), bytes);
    assert.deepEqual(await readdir(output), ["App.ipa"]);
    await assert.rejects(perform(), /new folder/);
});

test("macOS ZIPs preserve code, resources and permissions for both processors", async () => {
    for (const [arch, cpu] of [
        ["arm64", 0x0100000c],
        ["x64", 0x01000007]
    ] as const) {
        const tar = new Blob([macTar(cpu)]);
        for (const compress of [false, true]) {
            const zip = await desktopZip(tar, "osx", arch, { original: true, compress });
            const reader = new ZipReader(new BlobReader(zip), { useWebWorkers: false, checkCrc32: true });
            try {
                const entries = await reader.getEntries();
                const binary = entries.find(e => e.filename === contents + "MacOS/Discord Development");
                assert.ok(binary && !binary.directory && binary.executable);
                const bytes = new Uint8Array(await binary.arrayBuffer());
                assert.deepEqual(bytes, executable(1, cpu));
                assert.deepEqual(readArchitectures(bytes, bytes.length, "osx"), [arch]);
                const resources = entries.find(e => e.filename === contents + "_CodeSignature/CodeResources");
                assert.ok(resources && !resources.directory);
                assert.deepEqual(new Uint8Array(await resources.arrayBuffer()), macResources);
            } finally {
                await reader.close();
            }
        }
        await assert.rejects(desktopZip(tar, "linux", arch, { original: true }), /only available for macOS/);
        await assert.rejects(
            desktopZip(tar, "osx", arch === "arm64" ? "x64" : "arm64", { original: true }),
            /does not support/
        );
    }
});

test("iOS CLI returns parseable JSON and distinguishes warnings from errors", async () => {
    const dir = await mkdtemp(join(tmpdir(), "apple-test-"));
    try {
        const path = join(dir, "Test App.ipa");
        await writeFile(path, new Uint8Array(await (await ipa()).arrayBuffer()));
        for (const [os, status] of [
            ["18.0", 0],
            ["17.2", 2],
            ["invalid", 1]
        ] as const) {
            const result = spawnSync(process.execPath, ["scripts/inspectIos.ts", path, "--json", "--os", os], {
                encoding: "utf8"
            });
            assert.equal(result.status, status, result.stderr);
            if (status !== 1) assert.equal(JSON.parse(result.stdout).verified, false);
        }
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("failed Mac bundle validation keeps existing output with --force", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mac-test-"));
    try {
        const input = join(dir, "full.distro");
        const output = join(dir, "app");
        await writeFile(input, brotliCompressSync(macTar()));
        const args = [
            "scripts/patchDesktop.ts",
            "--original",
            "--platform",
            "osx",
            "--input",
            input,
            "--output",
            output,
            "--architecture"
        ];
        const first = spawnSync(process.execPath, [...args, "arm64"], { encoding: "utf8" });
        if (process.platform === "darwin") {
            assert.equal(first.status, 1, "codesign must reject this unsigned fixture");
            return;
        }
        assert.equal(first.status, 0, first.stderr);
        const next = spawnSync(process.execPath, [...args, "x64", "--force"], { encoding: "utf8" });
        assert.equal(next.status, 1);
        assert.match(next.stderr, /does not support x64/);
        assert.deepEqual(
            new Uint8Array(await readFile(join(output, contents, "MacOS/Discord Development"))),
            executable(1)
        );
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
