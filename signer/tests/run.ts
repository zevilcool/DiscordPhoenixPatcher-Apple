import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, openAsBlob, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { buildBinary, parse } from "plist";

import { patchExecutable, withIpa } from "../../src/ios/archive.ts";
import { signIpa, type SigningFiles } from "../../src/ios/sign.ts";
import init, { Identity, verify_profile } from "../../src/ios/wasm/ios_signing.js";
import { utf8 } from "../../src/shared/binary.ts";
import { compressFile, pack, readZip, storeBytes, unpack } from "../../src/shared/zip.ts";
import { metadata, phoenixMachO, root } from "../../tests/fixtures.ts";
import "../prepare.ts";
import { certificate, device, executable, oldEntitlements, p12, profile } from "./fixtures.ts";
import { verifyIpa } from "./verify.ts";

const signer = resolve(import.meta.dirname, "..");
const project = dirname(signer);
const temporary = mkdtempSync(join(tmpdir(), "phoenix-signing-"));
const isolated = join(temporary, "signer");
const keep = process.argv.includes("--keep");
const realIpa = process.argv.find(argument => argument.startsWith("--real-ipa="))?.slice("--real-ipa=".length);
const production = join(project, "src/ios/wasm/ios_signing_bg.wasm");
const hash = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const before = hash(production);
let checks = 0;
const check = (name: string) => {
    checks++;
    console.log("✓ " + name);
};

async function archive(phoenix = false, compressed = false, changes: Record<string, Uint8Array> = {}) {
    const extension = root + "PlugIns/Share.appex/";
    const framework = extension + "Frameworks/Sample.framework/";
    const entitlements = {
        "application-identifier": "OLDTEAM.org.example.Test",
        "com.apple.developer.team-identifier": "OLDTEAM",
        "get-task-allow": false,
        "keychain-access-groups": ["OLDTEAM.org.example.Test"],
        "aps-environment": "production",
        "com.apple.security.application-groups": ["group.org.example.Test"]
    };
    let main = executable(false, true);
    if (phoenix) {
        const source = Buffer.from(phoenixMachO());
        main = Buffer.alloc(source.length);
        source.copy(main);
        const position = 32 + source.readUInt32LE(20);
        main.writeUInt32LE(source.readUInt32LE(16) + 1, 16);
        main.writeUInt32LE(source.readUInt32LE(20) + 72, 20);
        main.writeUInt32LE(0x19, position);
        main.writeUInt32LE(72, position + 4);
        main.write("__LINKEDIT", position + 8);
        main.writeBigUInt64LE(0x100008000n, position + 24);
        main.writeBigUInt64LE(0x4000n, position + 32);
        main.writeBigUInt64LE(1056n, position + 40);
        main.writeBigUInt64LE(BigInt(main.length - 1056), position + 48);
        main.writeUInt32LE(1, position + 56);
        main.writeUInt32LE(1, position + 60);
    }
    const entries: Record<string, Uint8Array> = {
        [root + "Info.plist"]: buildBinary(metadata),
        [root + "Test"]: oldEntitlements(main, entitlements),
        [root + "_CodeSignature/CodeResources"]: utf8.encode("stale"),
        [root + "_CodeSignature/old"]: utf8.encode("stale"),
        [root + "embedded.mobileprovision"]: utf8.encode("stale"),
        [root + "Assets/catalog.dat"]: utf8.encode("app resource"),
        [root + "empty"]: new Uint8Array(),
        [root + "Frameworks/Other.dylib"]: executable(true),
        [extension + "Info.plist"]: buildBinary({
            ...metadata,
            CFBundleIdentifier: "org.example.Test.Share",
            CFBundleExecutable: "Share",
            CFBundlePackageType: "XPC!"
        }),
        [extension + "Share"]: oldEntitlements(executable(), {
            ...entitlements,
            "application-identifier": "OLDTEAM.org.example.Test.Share",
            "keychain-access-groups": ["OLDTEAM.org.example.Test.Share"]
        }),
        [extension + "embedded.mobileprovision"]: utf8.encode("stale"),
        [extension + "_CodeSignature/old"]: utf8.encode("stale"),
        [extension + "en.lproj/Localizable.strings"]: utf8.encode("translated resource"),
        [framework + "Info.plist"]: buildBinary({
            ...metadata,
            CFBundleIdentifier: "org.example.Sample",
            CFBundleExecutable: "Sample",
            CFBundlePackageType: "FMWK"
        }),
        [framework + "Sample"]: executable(true),
        [framework + "data.bin"]: new Uint8Array([1, 2, 3]),
        [framework + "_CodeSignature/old"]: utf8.encode("stale"),
        "iTunesMetadata.plist": utf8.encode("unrelated outer metadata"),
        ...changes
    };
    const members = [];
    for (const [name, source] of Object.entries(entries)) {
        const bytes = new Uint8Array(source);
        members.push(
            compressed
                ? await compressFile(name, new Blob([bytes]).stream(), 0o100755)
                : storeBytes(name, bytes, 0o100755)
        );
    }
    const { files, directory, end } = pack(members);
    return new File([files, directory, end], "Input.ipa");
}

try {
    mkdirSync(join(isolated, "target/zsign/crates"), { recursive: true });
    for (const file of ["Cargo.toml", "Cargo.lock"]) cpSync(join(signer, file), join(isolated, file));
    const manifest = join(isolated, "Cargo.toml");
    writeFileSync(
        manifest,
        readFileSync(manifest, "utf8") + '\n[workspace]\nexclude = ["target/zsign/crates/zsign-core"]\n'
    );
    cpSync(join(signer, "src"), join(isolated, "src"), { recursive: true });
    cpSync(join(signer, "target/zsign/crates/zsign-core"), join(isolated, "target/zsign/crates/zsign-core"), {
        recursive: true
    });
    cpSync(join(signer, "target/zsign/LICENSE"), join(isolated, "target/zsign/LICENSE"));

    const rootCA = certificate(temporary, "root", "Phoenix synthetic root", { ca: true });
    const issuer = certificate(temporary, "issuer", "Fixture Developer CA", {
        parent: rootCA,
        ca: true,
        markers: ["1.2.840.113635.100.6.2.1"]
    });
    const profileCA = certificate(temporary, "profileca", "Apple iPhone Certification Authority", {
        parent: rootCA,
        ca: true
    });
    const profileSigner = certificate(temporary, "profilesigner", "Apple iPhone OS Provisioning Profile Signing", {
        parent: profileCA
    });
    const signing = { leaf: profileSigner, chain: [profileCA, rootCA] };
    const dev = certificate(temporary, "dev", "Apple Development fixture", {
        parent: issuer,
        markers: ["1.2.840.113635.100.6.1.2", "1.2.840.113635.100.6.1.12"]
    });
    const distribution = certificate(temporary, "dist", "Apple Distribution fixture", {
        parent: issuer,
        markers: ["1.2.840.113635.100.6.1.4", "1.2.840.113635.100.6.1.7"]
    });
    const ec = certificate(temporary, "ec", "Apple Development EC fixture", {
        parent: issuer,
        curve: "P-256",
        markers: ["1.2.840.113635.100.6.1.2", "1.2.840.113635.100.6.1.12"]
    });
    const root384 = certificate(temporary, "root384", "Phoenix synthetic P-384 root", { ca: true, curve: "P-384" });
    const ca384 = certificate(temporary, "ca384", "Apple System Integration CA 4", {
        parent: root384,
        ca: true,
        curve: "P-384"
    });
    const profile384 = certificate(temporary, "profile384", "WWDR Provisioning Profile Signing", {
        parent: ca384,
        curve: "P-384",
        markers: ["1.2.840.113635.100.12.19"]
    });
    const modern = { leaf: profile384, chain: [ca384, root384], digest: "sha384" };

    for (const [name, leaf, password, legacy] of [
        ["dev", dev, "demo", false],
        ["dist", distribution, "demo", false],
        ["ec", ec, "demo", false],
        ["legacy", dev, "demo", true],
        ["unicode", dev, "sîgn 🐥", false],
        ["empty", dev, "", false]
    ] as const)
        p12(temporary, name, leaf, [issuer, rootCA], password, legacy);
    const valid = profile(temporary, "dev", dev, signing);
    const modernProfile = profile(temporary, "modern", dev, modern);
    profile(temporary, "dist", distribution, signing, { distribution: true });
    profile(temporary, "enterprise", distribution, signing, { distribution: true, enterprise: true });
    profile(temporary, "ec", ec, signing);
    const malformed = [
        profile(temporary, "missing-der", dev, signing, { omitDer: true }),
        profile(temporary, "corrupt-der", dev, signing, { corruptDer: true }),
        profile(temporary, "mismatched-der", dev, signing, { inner: { TeamIdentifier: ["OTHERTEAM"] } }),
        profile(temporary, "wrong-certificate-hash", dev, signing, {
            inner: { DeveloperCertificates: [new Uint8Array(32)] }
        }),
        profile(temporary, "inconsistent-enterprise", distribution, signing, {
            distribution: true,
            enterprise: true,
            inner: { ProvisionsAllDevices: false }
        })
    ];
    const unknown = certificate(temporary, "unknown", "Unrelated profile signer", { parent: profileCA });
    malformed.push(profile(temporary, "wrong-signer", dev, { leaf: unknown, chain: [profileCA, rootCA] }));
    const expired = certificate(temporary, "expired", "Expired Apple Development fixture", {
        parent: issuer,
        expired: true,
        markers: ["1.2.840.113635.100.6.1.2", "1.2.840.113635.100.6.1.12"]
    });
    p12(temporary, "expired", expired, [issuer, rootCA]);
    const unrelated = certificate(temporary, "unrelated", "Unrelated signing fixture", { parent: issuer });
    p12(temporary, "unrelated", unrelated, [issuer, rootCA]);

    const module = pathToFileURL(join(project, "src/ios/wasm/ios_signing.js")).href;
    execFileSync(
        process.execPath,
        [
            "--input-type=module",
            "-e",
            `
        import assert from "node:assert/strict";
        import { readFileSync } from "node:fs";
        import init, { Identity, verify_profile } from ${JSON.stringify(module)};
        await init({ module_or_path: readFileSync(${JSON.stringify(production)}) });
        assert.throws(() => new Identity(readFileSync(${JSON.stringify(join(temporary, "dev.p12"))}), "demo"));
        assert.throws(() => verify_profile(readFileSync(${JSON.stringify(join(temporary, "dev.mobileprovision"))})));
    `
        ],
        { stdio: "inherit" }
    );
    check("production rejects synthetic identities and profiles");

    const assets = join(isolated, "target/zsign/crates/zsign-core/src/crypto/assets.rs");
    const source = readFileSync(assets, "utf8");
    const start = source.indexOf("-----BEGIN CERTIFICATE-----", source.indexOf("pub const APPLE_ROOT_CA_CERT:"));
    const finish = source.indexOf("-----END CERTIFICATE-----", start) + "-----END CERTIFICATE-----".length;
    assert.ok(start >= 0 && finish > start);
    writeFileSync(
        assets,
        source.slice(0, start) + readFileSync(join(temporary, rootCA.pem), "utf8").trim() + source.slice(finish)
    );
    writeFileSync(
        join(isolated, "target/zsign/crates/zsign-core/src/crypto/certificates/AppleRootCA-G3.cer"),
        root384.der
    );
    const environment = { ...process.env, CARGO_TARGET_DIR: join(signer, "target/integration") };
    execFileSync("cargo", ["build", "--locked", "--release", "--target", "wasm32-unknown-unknown"], {
        cwd: isolated,
        env: environment,
        stdio: "inherit"
    });
    execFileSync(
        "wasm-bindgen",
        [
            "--target",
            "web",
            "--out-dir",
            join(temporary, "wasm"),
            join(environment.CARGO_TARGET_DIR, "wasm32-unknown-unknown/release/ios_signing.wasm")
        ],
        { cwd: isolated, env: environment, stdio: "inherit" }
    );
    await init({ module_or_path: readFileSync(join(temporary, "wasm/ios_signing_bg.wasm")) });
    assert.ok(verify_profile(valid).length > 0);
    assert.ok(verify_profile(modernProfile).length > 0);
    check("RSA and P-384 Apple-style profile chains verify both XML and authoritative DER CMS");
    for (const bytes of malformed) assert.throws(() => verify_profile(bytes));
    const tampered = Buffer.from(valid);
    tampered[tampered.length - 1] ^= 1;
    assert.throws(() => verify_profile(tampered));
    check("missing, modified, inconsistent and unrelated signed profiles are rejected");
    assert.throws(() => new Identity(readFileSync(join(temporary, "dev.p12")), "wrong"), /password/);
    assert.throws(() => new Identity(readFileSync(join(temporary, "expired.p12")), "demo"), /expired|valid/);
    assert.throws(
        () => new Identity(readFileSync(join(temporary, "unrelated.p12")), "demo"),
        /valid Apple|certificate/
    );
    check("wrong passwords and expired identities are rejected");

    const file = (name: string) => new File([readFileSync(join(temporary, name))], name);
    const optionsFor = (name = "dev") => ({
        certificate: file(name + ".p12"),
        password: "demo",
        profiles: [file(name + ".mobileprovision")],
        device
    });
    for (const variant of [
        "dev",
        "dist",
        "ec",
        "legacy",
        "unicode",
        "empty",
        "modern",
        "phoenix",
        "compressed",
        "inferred-bundles",
        "device-limited",
        "enterprise",
        "enterprise-no-udid"
    ]) {
        const enterprise = variant.startsWith("enterprise");
        const identity = enterprise
            ? "dist"
            : ["modern", "phoenix", "compressed", "inferred-bundles", "device-limited"].includes(variant)
              ? "dev"
              : variant;
        const profileName = enterprise
            ? "enterprise"
            : ["legacy", "unicode", "empty", "phoenix", "compressed", "inferred-bundles", "device-limited"].includes(
                    variant
                )
              ? "dev"
              : variant;
        const patch = variant === "phoenix";
        const changes: Record<string, Uint8Array> = {};
        if (variant === "device-limited") {
            changes[root + "Info.plist"] = buildBinary({
                ...metadata,
                UIDeviceFamily: [1, 2],
                UISupportedDevices: ["iPhone13,4"]
            });
        }
        if (variant === "inferred-bundles") {
            const { CFBundlePackageType, ...info } = metadata;
            for (const [name, point] of [
                ["LockscreenWidget", "com.apple.widgetkit-extension"],
                ["NotificationService", "com.apple.usernotifications.service"]
            ]) {
                const extension = root + `PlugIns/${name}.appex/`;
                changes[extension + "Info.plist"] = buildBinary({
                    ...info,
                    CFBundleIdentifier: metadata.CFBundleIdentifier + "." + name,
                    CFBundleExecutable: name,
                    NSExtension: { NSExtensionPointIdentifier: point }
                });
                changes[extension + name] = executable();
                changes[extension + "resource.dat"] = utf8.encode(name + " resource");
            }
            changes[root + "PlugIns/Share.appex/Frameworks/Sample.framework/Info.plist"] = buildBinary({
                ...info,
                CFBundleIdentifier: "org.example.Sample",
                CFBundleExecutable: "Sample"
            });
        }
        const input = await archive(patch, variant === "compressed", changes);
        const options = {
            certificate: file(identity + ".p12"),
            password: variant === "empty" ? "" : variant === "unicode" ? "sîgn 🐥" : "demo",
            profiles: [file(profileName + ".mobileprovision")],
            device: enterprise ? (variant === "enterprise" ? "UNLISTED" : "") : device
        };
        const result = await signIpa(input, "18.2", patch, options, () => {});
        assert.equal(options.password, "");
        assert.equal(result.signature.development, variant !== "dist" && !enterprise);
        assert.equal(result.signature.enterprise, enterprise);
        assert.equal(result.signature.deviceChecked, !enterprise);
        assert.ok(result.signature.expires > Date.now());
        assert.deepEqual(result.signature.notifications, {
            environment: variant === "dist" || enterprise ? "production" : "development",
            identityChanged: true,
            environmentChanged: variant !== "dist" && !enterprise,
            deliveryVerified: false
        });
        const expectedExecutables = variant === "inferred-bundles" ? 6 : 4;
        assert.equal(result.report.extensions, variant === "inferred-bundles" ? 3 : 1);
        const verified = await verifyIpa(result.blob, temporary, rootCA.pem, expectedExecutables);
        if (variant === "device-limited") {
            const entry = (await readZip(result.blob)).find(entry => entry.name === root + "Info.plist")!;
            assert.deepEqual(parse(new Uint8Array(await unpack(entry))), parse(changes[root + "Info.plist"]));
            assert.match(result.report.warnings[0], /model has not been checked/);
        }
        for (const entry of await readZip(result.blob)) {
            if (entry.name.endsWith("/Test") || entry.name.endsWith("/Sample")) assert.equal(entry.method, 8);
        }
        if (variant === "inferred-bundles") {
            const entries = await readZip(result.blob);
            for (const [name, bytes] of Object.entries(changes).filter(([name]) => name.endsWith("/Info.plist"))) {
                const entry = entries.find(entry => entry.name === name)!;
                assert.deepEqual(new Uint8Array(await unpack(entry)), bytes);
            }
        }
        writeFileSync(join(temporary, variant + ".ipa"), Buffer.from(await result.blob.arrayBuffer()));
        if (variant === "compressed") {
            const original = (await readZip(input)).find(entry => entry.name === root + "Assets/catalog.dat")!;
            const output = (await readZip(result.blob)).find(entry => entry.name === original.name)!;
            assert.equal(original.method, 8);
            assert.equal(output.method, original.method);
            assert.deepEqual(await output.body.arrayBuffer(), await original.body.arrayBuffer());
        }
        if (patch) {
            const entry = (await readZip(result.blob)).find(entry => entry.name === root + "Test")!;
            const bytes = new Uint8Array(await unpack(entry));
            assert.throws(() => patchExecutable(bytes));
        }
        check(
            `${variant} signs ${expectedExecutables} nested executables with ${verified.pages} valid pages and ${verified.seals} resource seals`
        );
    }
    if (realIpa) {
        const changes: Record<string, Uint8Array> = {};
        await withIpa(await openAsBlob(resolve(realIpa)), async (files, app) => {
            for (const name of ["PhoenixFatClient", "DiscordExtensionShared"]) {
                for (const file of ["Info.plist", name]) {
                    const relative = `Frameworks/${name}.framework/${file}`;
                    const entry = files.get(app + relative);
                    assert.ok(entry, "Missing real Phoenix framework file: " + relative);
                    changes[root + relative] = new Uint8Array(await entry.arrayBuffer());
                }
            }
        });
        const input = await archive(false, true, changes);
        if (keep) writeFileSync(join(temporary, "real-input.ipa"), Buffer.from(await input.arrayBuffer()));
        const statuses: string[] = [];
        const result = await signIpa(input, "18.2", true, optionsFor(), text => statuses.push(text));
        const memory = process.resourceUsage().maxRSS;
        const verified = await verifyIpa(result.blob, temporary, rootCA.pem, 6);
        const entries = await readZip(result.blob);
        const path = root + "Frameworks/PhoenixFatClient.framework/PhoenixFatClient";
        const framework = entries.find(entry => entry.name === path)!;
        assert.equal(framework.method, 8);
        const code = new Uint8Array(await unpack(framework));
        const expected = new Uint8Array(changes[path]);
        const offsets = patchExecutable(expected);
        assert.ok(offsets.length > 0);
        for (const offset of offsets)
            assert.deepEqual(code.subarray(offset, offset + 4), expected.subarray(offset, offset + 4));
        assert.ok(statuses.includes("Patching the Phoenix access gate…"));
        assert.ok(statuses.includes("Patching iPhone startup…"));
        assert.ok(statuses.includes("Compressing com.discord.phoenix.fatclient…"));
        check(
            `real Phoenix frameworks patch and sign with ${verified.pages} valid pages; largest code ${code.length} bytes, compressed ${framework.body.size} bytes; process peak before verification ${memory} KiB`
        );
    }
    for (const [input, options, reason] of [
        [await archive(), { ...optionsFor(), password: "wrong" }, /password/],
        [
            await archive(),
            { ...optionsFor(), profiles: [file("dist.mobileprovision")] },
            /selected signing certificate/
        ],
        [await archive(), { ...optionsFor(), device: "UNKNOWN" }, /not registered/],
        [await archive(), { ...optionsFor(), profiles: [file("missing-der.mobileprovision")] }, /DER-Encoded-Profile/],
        [
            await archive(false, false, { [root + "Assets/Hidden"]: executable(true) }),
            optionsFor(),
            /executable location/
        ]
    ] satisfies [Blob, SigningFiles, RegExp][]) {
        await assert.rejects(
            signIpa(input, "18.2", false, options, () => {}),
            reason
        );
        assert.equal(options.password, "");
    }
    check("signing failures reject invalid inputs and clear passwords");
    const damagedEntries = await readZip(await archive(false, true));
    const resource = damagedEntries.find(entry => entry.name === root + "Assets/catalog.dat")!;
    resource.crc ^= 1;
    const damaged = pack(damagedEntries);
    await assert.rejects(
        signIpa(new Blob([damaged.files, damaged.directory, damaged.end]), "18.2", false, optionsFor(), () => {}),
        /signature|CRC|checksum/i
    );
    check("damaged compressed resources cannot be copied into a signed IPA");
    assert.equal(hash(production), before);
    check("production WASM remains unchanged after isolated integration tests");
    console.log(`Passed ${checks} signing integration checks.`);
} finally {
    assert.equal(hash(production), before, "Production WASM changed during integration tests.");
    if (keep) console.log("Synthetic signing fixtures retained at " + temporary);
    else rmSync(temporary, { recursive: true, force: true });
}
