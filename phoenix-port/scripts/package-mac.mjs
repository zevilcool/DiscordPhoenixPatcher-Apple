import { spawnSync } from "node:child_process";
// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, writeFile, chmod, mkdtemp, rename, rm, lstat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
export function inspectRuntime(bytes) {
    if (
        bytes.length < 32 ||
        bytes.readUInt32LE(0) !== 0xfeedfacf ||
        bytes.readUInt32LE(4) !== 0x0100000c ||
        bytes.readUInt32LE(12) !== 2
    )
        throw new Error("Runtime must be a thin ARM64 macOS Mach-O executable");
    return createHash("sha256").update(bytes).digest("hex");
}
function command(program, args) {
    const result = spawnSync(program, args, { encoding: "utf8", timeout: 120_000 });
    if (result.error || result.status !== 0)
        throw new Error(program + " failed: " + (result.error?.message ?? result.stderr));
    return result.stdout.trim();
}
export async function stageApp({ runtimePath, runtimeSHA256, runtimeLicense, output, source = root }) {
    if (!/^[a-f0-9]{64}$/.test(runtimeSHA256)) throw new Error("Supply the expected runtime SHA-256");
    if (!(await lstat(runtimePath)).isFile()) throw new Error("Runtime must be a regular file");
    const runtime = await readFile(runtimePath);
    if (inspectRuntime(runtime) !== runtimeSHA256) throw new Error("Runtime SHA-256 mismatch");
    const license = await readFile(runtimeLicense);
    if (license.length < 100) throw new Error("Include the complete Node.js distribution LICENSE");
    try {
        await lstat(output);
        throw new Error("Output exists; choose a new path");
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    const info = JSON.parse(await readFile(join(source, "package.json"), "utf8"));
    const contents = join(output, "Contents");
    const resources = join(contents, "Resources");
    await mkdir(join(contents, "MacOS"), { recursive: true });
    await mkdir(join(contents, "Frameworks"));
    await mkdir(join(resources, "port"), { recursive: true });
    for (const name of [
        "dist",
        "companion",
        "data",
        "package.json",
        "build-manifest.json",
        "provenance.json",
        "LICENSE",
        "NOTICE"
    ])
        await cp(join(source, name), join(resources, "port", name), { recursive: true, dereference: true });
    await writeFile(join(contents, "MacOS", "node"), runtime, { mode: 0o755 });
    await chmod(join(contents, "MacOS", "node"), 0o755);
    await writeFile(join(resources, "NODE-LICENSE"), license);
    await writeFile(
        join(resources, "runtime-manifest.json"),
        JSON.stringify(
            {
                schemaVersion: 1,
                version: info.version,
                arch: "arm64",
                runtimeSHA256,
                nativeHooksVerified: false,
                kind: "companion-development",
                signed: false
            },
            null,
            4
        ) + "\n"
    );
    await writeFile(
        join(contents, "Info.plist"),
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
            '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
            '<plist version="1.0"><dict>' +
            "<key>CFBundleIdentifier</key><string>org.vencord.phoenix.companion.dev</string>" +
            "<key>CFBundleName</key><string>Vencord Phoenix Companion</string>" +
            "<key>CFBundleExecutable</key><string>VencordPhoenix</string>" +
            "<key>CFBundlePackageType</key><string>APPL</string>" +
            "<key>CFBundleVersion</key><string>" +
            info.version +
            "</string>" +
            "<key>CFBundleShortVersionString</key><string>" +
            info.version +
            "</string>" +
            "<key>LSMinimumSystemVersion</key><string>13.0</string>" +
            "<key>NSHighResolutionCapable</key><true/></dict></plist>\n"
    );
}

export async function packageMac(options) {
    if (process.platform !== "darwin" || process.arch !== "arm64")
        throw new Error("Final packaging requires an Apple silicon Mac running ARM64 Node.js");
    const output = resolve(options.output);
    await mkdir(dirname(output), { recursive: true });
    const temporary = await mkdtemp(join(dirname(output), ".vcph-package-"));
    const staged = join(temporary, "Vencord Phoenix Companion.app");
    try {
        await stageApp({ ...options, output: staged });
        const binary = join(staged, "Contents/MacOS/VencordPhoenix");
        command("xcrun", [
            "swiftc",
            "-swift-version",
            "5",
            "-target",
            "arm64-apple-macos13.0",
            "-framework",
            "AppKit",
            join(root, "native/Companion.swift"),
            "-o",
            binary
        ]);
        const identity = options.identity ?? "-";
        command("codesign", [
            "--force",
            "--sign",
            identity,
            "--options",
            "runtime",
            "--entitlements",
            join(root, "native/node-entitlements.plist"),
            join(staged, "Contents/MacOS/node")
        ]);
        command("codesign", ["--force", "--sign", identity, "--options", "runtime", staged]);
        command("codesign", ["--verify", "--deep", "--strict", staged]);
        const runtime = join(staged, "Contents/MacOS/node");
        const runtimeVersion = command(runtime, [
            "-p",
            "process.version + ' ' + process.arch + ' ' + process.platform"
        ]);
        if (!/^v24\.[0-9]+\.[0-9]+ arm64 darwin$/.test(runtimeVersion))
            throw new Error("Bundled runtime must be Node.js 24 ARM64 macOS");
        // Run the signed runtime and its worker in the staged bundle before publishing.
        const smoke = command(runtime, [join(staged, "Contents/Resources/port/dist/package-smoke.js")]);
        if (smoke !== "companion-smoke-ok") throw new Error("Bundled companion smoke test failed");
        try {
            await lstat(output);
            throw new Error("Output exists; choose a new path");
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
        }
        await rename(staged, output);
        const report = {
            version: JSON.parse(await readFile(join(root, "package.json"), "utf8")).version,
            app: output,
            runtimeVersion,
            originalRuntimeSHA256: options.runtimeSHA256,
            signedRuntimeSHA256: createHash("sha256")
                .update(await readFile(join(output, "Contents/MacOS/node")))
                .digest("hex"),
            signatureVerified: true,
            signing: identity === "-" ? "ad-hoc-local-development" : "supplied-identity",
            packagedRuntimeSmokePassed: true,
            notarized: false,
            nativeHooksVerified: false
        };
        await writeFile(output + ".report.json", JSON.stringify(report, null, 4) + "\n");
        return report;
    } finally {
        await rm(temporary, { recursive: true, force: true });
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [runtimePath, runtimeSHA256, runtimeLicense, output, identity] = process.argv.slice(2);
    if (!runtimePath || !runtimeSHA256 || !runtimeLicense || !output) {
        console.error(
            "Usage: node scripts/package-mac.mjs NODE_EXECUTABLE EXPECTED_SHA256 NODE_LICENSE OUTPUT_APP [SIGNING_IDENTITY]"
        );
        process.exitCode = 2;
    } else {
        try {
            console.log(
                JSON.stringify(
                    await packageMac({ runtimePath, runtimeSHA256, runtimeLicense, output, identity }),
                    null,
                    4
                )
            );
        } catch (error) {
            console.error(error.message);
            process.exitCode = 1;
        }
    }
}
