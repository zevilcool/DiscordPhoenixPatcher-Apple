import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { build, buildBinary, parse, type PlistValue } from "plist";

import { withIpa } from "../src/ios/archive.ts";
import { signingBundles } from "../src/ios/bundles.ts";
import { notificationReport } from "../src/ios/notifications.ts";
import { readProfile, selectProfiles, signingEntitlements, type SigningCertificate } from "../src/ios/profiles.ts";
import init, { Executable, Identity, Resources, verify_profile } from "../src/ios/wasm/ios_signing.js";
import { utf8 } from "../src/shared/binary.ts";
import { appFiles, executable, ipa, metadata, root } from "./fixtures.ts";

const now = Date.UTC(2026, 11, 31);
const identity: SigningCertificate = {
    team: "EXAMPLE123",
    development: true,
    expires: Date.UTC(2027, 11, 31),
    certificate: () => new Uint8Array([1, 2, 3])
};

const allowed = {
    "application-identifier": "EXAMPLE123.org.example.*",
    "com.apple.developer.team-identifier": identity.team,
    "get-task-allow": true,
    "keychain-access-groups": ["EXAMPLE123.*"],
    "aps-environment": "development",
    "com.apple.security.application-groups": ["group.org.example.Test"]
};

function profileContent(changes: Record<string, PlistValue> = {}) {
    return {
        ApplicationIdentifierPrefix: [identity.team],
        TeamIdentifier: [identity.team],
        Platform: ["iOS"],
        CreationDate: new Date(now - 86400_000),
        ExpirationDate: new Date(now + 86400_000),
        ProvisionedDevices: ["DEVICE", "SECOND"],
        DeveloperCertificates: [identity.certificate()],
        Entitlements: allowed,
        ...changes
    };
}

function profile(changes: Record<string, PlistValue> = {}, signer = identity) {
    const bytes = new Uint8Array(buildBinary(profileContent(changes)));
    return readProfile(bytes, bytes, signer, now);
}

test("checks profile identity, platform, dates, devices and certificate membership", () => {
    const valid = profile();
    assert.equal(valid.pattern, "org.example.*");
    assert.equal(valid.team, identity.team);
    assert.equal(valid.enterprise, false);
    assert.deepEqual([...valid.devices], ["device", "second"]);
    const cases: [Record<string, PlistValue>, RegExp][] = [
        [{ Platform: ["OSX"] }, /iOS profile/],
        [{ CreationDate: new Date(now + 1) }, /not yet valid/],
        [{ ExpirationDate: new Date(now) }, /expired/],
        [{ ExpirationDate: new Date(0) }, /invalid dates/],
        [{ ProvisionedDevices: [] }, /registered devices/],
        [{ ProvisionedDevices: [""] }, /device list/],
        [{ ProvisionsAllDevices: true }, /Distribution signing identity/],
        [{ ProvisionsAllDevices: "true" }, /invalid ProvisionsAllDevices/],
        [{ ProvisionsAllDevices: 1 }, /invalid ProvisionsAllDevices/],
        [{ TeamIdentifier: ["OTHER"] }, /different Apple teams/],
        [{ DeveloperCertificates: [new Uint8Array([1, 2, 4])] }, /selected signing certificate/],
        [{ Entitlements: { ...allowed, "get-task-allow": false } }, /development profile/],
        [{ Entitlements: { ...allowed, "com.apple.developer.team-identifier": "OTHER" } }, /different Apple teams/],
        [{ ApplicationIdentifierPrefix: ["OTHER"] }, /application identifier/],
        [
            { Entitlements: { ...allowed, "application-identifier": "EXAMPLE123.org.example.T*" } },
            /application identifier/
        ]
    ];
    for (const [changes, message] of cases) assert.throws(() => profile(changes), message);
    const distribution = profileContent({ Entitlements: { ...allowed, "get-task-allow": false } });
    const bytes = utf8.encode(build(distribution));
    assert.equal(readProfile(bytes, bytes, { ...identity, development: false }, now).team, identity.team);
});

function enterpriseContent(changes: Record<string, PlistValue> = {}) {
    const content: Record<string, PlistValue> = profileContent({
        ProvisionsAllDevices: true,
        Entitlements: { ...allowed, "get-task-allow": false, "aps-environment": "production" },
        ...changes
    });
    delete content.ProvisionedDevices;
    return content;
}

function enterpriseProfile(changes: Record<string, PlistValue> = {}) {
    const bytes = utf8.encode(build(enterpriseContent(changes)));
    return readProfile(bytes, bytes, { ...identity, development: false }, now);
}

test("accepts enterprise distribution without a device list while checking identity and profile permissions", () => {
    const current = enterpriseProfile();
    assert.equal(current.enterprise, true);
    assert.equal(current.devices.size, 0);
    assert.equal(current.pattern, "org.example.*");
    assert.equal(selectProfiles([current], ["org.example.Test"], "UNLISTED").get("org.example.Test"), current);
    assert.equal(selectProfiles([current], ["org.example.Test"]).get("org.example.Test"), current);
    const signed = parse(signingEntitlements(current, "org.example.Test", new Uint8Array())) as Record<
        string,
        PlistValue
    >;
    assert.equal(signed["get-task-allow"], false);
    assert.equal(signed["application-identifier"], "EXAMPLE123.org.example.Test");
    assert.throws(() => signingEntitlements(current, "org.other.Test", new Uint8Array()), /does not cover/);
    assert.throws(
        () => signingEntitlements(current, "org.example.Test", utf8.encode(build({ "unknown-capability": true }))),
        /does not authorize/
    );
    const cases: [Record<string, PlistValue>, RegExp][] = [
        [{ ProvisionsAllDevices: false }, /registered devices/],
        [{ ProvisionsAllDevices: "true" }, /invalid ProvisionsAllDevices/],
        [{ Platform: ["OSX"] }, /iOS profile/],
        [{ ExpirationDate: new Date(now) }, /expired/],
        [{ TeamIdentifier: ["OTHER"] }, /different Apple teams/],
        [{ DeveloperCertificates: [new Uint8Array([9])] }, /selected signing certificate/],
        [{ Entitlements: { ...allowed, "get-task-allow": true } }, /Distribution/],
        [
            { Entitlements: { ...allowed, "get-task-allow": false, "application-identifier": "OTHER.org.example.*" } },
            /application identifier/
        ]
    ];
    for (const [changes, message] of cases) assert.throws(() => enterpriseProfile(changes), message);
    const appStore = enterpriseContent();
    delete appStore.ProvisionsAllDevices;
    const bytes = utf8.encode(build(appStore));
    assert.throws(() => readProfile(bytes, bytes, { ...identity, development: false }, now), /App Store/);
});

test("enterprise profiles preserve device limits on any device-restricted app or extension", () => {
    const enterprise = enterpriseProfile();
    const adHoc = (id: string, devices: string[]) =>
        profile(
            {
                ProvisionedDevices: devices,
                Entitlements: { ...allowed, "get-task-allow": false, "application-identifier": "EXAMPLE123." + id }
            },
            { ...identity, development: false }
        );
    const main = adHoc("org.example.Test", ["DEVICE"]);
    const extension = adHoc("org.example.Test.Share", ["SECOND"]);
    const ids = ["org.example.Test", "org.example.Test.Share"];
    assert.doesNotThrow(() => selectProfiles([enterprise, main], ids, " device "));
    assert.doesNotThrow(() => selectProfiles([enterprise, extension], ids, "SECOND"));
    assert.throws(() => selectProfiles([enterprise, main], ids, "SECOND"), /not registered/);
    assert.throws(() => selectProfiles([enterprise, extension], ids, "DEVICE"), /not registered/);
    assert.throws(
        () => selectProfiles([enterprise, main, extension], [ids[0], "org.example.Test.Other", ids[1]]),
        /common registered device/
    );
});

test("matches exact and wildcard profiles and checks every extension's device coverage", () => {
    const wildcard = profile();
    const exact = profile({ Entitlements: { ...allowed, "application-identifier": "EXAMPLE123.org.example.Test" } });
    const selected = selectProfiles([wildcard, exact], ["org.example.Test", "org.example.Test.Share"], "DEVICE");
    assert.equal(selected.get("org.example.Test"), exact);
    assert.equal(selected.get("org.example.Test.Share"), wildcard);
    assert.throws(() => selectProfiles([wildcard], ["org.example2.Test"]), /covering/);
    assert.throws(() => selectProfiles([exact], ["org.example.Test", "org.example.Test.Share"]), /covering/);
    assert.throws(() => selectProfiles([exact, exact], ["org.example.Test"]), /only one profile/);
    assert.throws(() => selectProfiles([wildcard], ["org.example.Test"], "UNKNOWN"), /not registered/);
    const extension = profile({
        Entitlements: { ...allowed, "application-identifier": "EXAMPLE123.org.example.Test.Share" },
        ProvisionedDevices: ["THIRD"]
    });
    assert.throws(
        () => selectProfiles([exact, extension], ["org.example.Test", "org.example.Test.Share"]),
        /common registered device/
    );
    const short = profile({ Entitlements: { ...allowed, "application-identifier": "EXAMPLE123.a.*" } });
    const shortExact = profile({ Entitlements: { ...allowed, "application-identifier": "EXAMPLE123.a.b" } });
    assert.equal(selectProfiles([short, shortExact], ["a.b"]).get("a.b"), shortExact);
});

test("preserves authorized capabilities and only adjusts identity, default keychain and push environment", () => {
    const current = profile();
    const existing = utf8.encode(
        build({
            "application-identifier": "OLDTEAM.org.example.Test",
            "com.apple.developer.team-identifier": "OLDTEAM",
            "get-task-allow": false,
            "keychain-access-groups": ["OLDTEAM.org.example.Test"],
            "aps-environment": "production",
            "com.apple.security.application-groups": ["group.org.example.Test"]
        })
    );
    const signed = parse(signingEntitlements(current, "org.example.Test", existing));
    assert.deepEqual(signed, {
        "application-identifier": "EXAMPLE123.org.example.Test",
        "com.apple.developer.team-identifier": identity.team,
        "get-task-allow": true,
        "keychain-access-groups": ["EXAMPLE123.org.example.Test"],
        "aps-environment": "development",
        "com.apple.security.application-groups": ["group.org.example.Test"]
    });
    const minimal = parse(signingEntitlements(current, "org.example.Test", new Uint8Array())) as Record<
        string,
        PlistValue
    >;
    assert.equal(minimal["aps-environment"], undefined);
    assert.equal(minimal["com.apple.security.application-groups"], undefined);
    assert.deepEqual(minimal["keychain-access-groups"], ["EXAMPLE123.org.example.Test"]);
    assert.throws(() => signingEntitlements(current, "different.Test", existing), /does not cover/);
    const claims: Record<string, PlistValue>[] = [
        { "keychain-access-groups": ["OLDTEAM.shared"] },
        { "com.apple.security.application-groups": ["group.other"] },
        { "com.apple.developer.networking.networkextension": ["packet-tunnel-provider"] },
        { "keychain-access-groups": ["EXAMPLE123.*"] },
        { "get-task-allow": true, "unknown-capability": true }
    ];
    for (const claim of claims) {
        assert.throws(
            () => signingEntitlements(current, "org.example.Test", utf8.encode(build(claim))),
            /does not authorize/
        );
    }
});

test("reports changed push identity and environment without claiming notification delivery", () => {
    const existing = utf8.encode(
        build({
            "application-identifier": "ORIGINAL.org.example.Test",
            "com.apple.developer.team-identifier": "ORIGINAL",
            "aps-environment": "production"
        })
    );
    const signed = signingEntitlements(profile(), "org.example.Test", existing);
    assert.deepEqual(notificationReport(existing, signed), {
        environment: "development",
        identityChanged: true,
        environmentChanged: true,
        deliveryVerified: false
    });
    const production = signingEntitlements(enterpriseProfile(), "org.example.Test", existing);
    assert.deepEqual(notificationReport(existing, production), {
        environment: "production",
        identityChanged: true,
        environmentChanged: false,
        deliveryVerified: false
    });
    assert.deepEqual(notificationReport(production, production), {
        environment: "production",
        identityChanged: false,
        environmentChanged: false,
        deliveryVerified: false
    });
});

test("reports missing push entitlements and incomplete source identity without inventing support", () => {
    const empty = new Uint8Array();
    const signed = signingEntitlements(profile(), "org.example.Test", empty);
    assert.deepEqual(notificationReport(empty, signed), {
        environment: null,
        identityChanged: null,
        environmentChanged: null,
        deliveryVerified: false
    });
    const production = utf8.encode(build({ "aps-environment": "production" }));
    assert.equal(notificationReport(production, signed).environmentChanged, true);
    const partial = utf8.encode(build({ "application-identifier": "OTHER.org.example.Test" }));
    assert.equal(notificationReport(partial, signed).identityChanged, true);
    assert.equal(notificationReport(signed, partial).identityChanged, true);
    const samePrefixOtherTeam = utf8.encode(
        build({
            "application-identifier": "EXAMPLE123.org.example.Test",
            "com.apple.developer.team-identifier": "OTHER"
        })
    );
    assert.equal(notificationReport(signed, samePrefixOtherTeam).identityChanged, true);
});

test("rejects a profile without push authorization instead of dropping the source entitlement", () => {
    const { ["aps-environment"]: _, ...withoutPush } = allowed;
    const original = utf8.encode(build({ "aps-environment": "production" }));
    const before = original.slice();
    const current = profile({ Entitlements: withoutPush });
    assert.throws(
        () => signingEntitlements(current, "org.example.Test", original),
        /does not authorize push notifications/
    );
    assert.deepEqual(original, before);
});

test("checks nested entitlement dictionaries, arrays, data and dates without granting extra values", () => {
    const value = {
        items: ["one", "two"],
        enabled: true,
        count: 2,
        data: new Uint8Array([1, 2]),
        date: new Date(now),
        nested: { name: "item" }
    };
    const current = profile({ Entitlements: { ...allowed, custom: value } });
    const encode = (custom: PlistValue) => utf8.encode(build({ custom }));
    assert.doesNotThrow(() => signingEntitlements(current, "org.example.Test", encode(value)));
    for (const custom of [
        { ...value, enabled: false },
        { ...value, count: 3 },
        { ...value, items: ["three"] },
        { ...value, data: new Uint8Array([1, 3]) },
        { ...value, date: new Date(0) },
        { ...value, nested: { name: "item", extra: true } }
    ])
        assert.throws(() => signingEntitlements(current, "org.example.Test", encode(custom)), /does not authorize/);
});

function nestedFiles() {
    const extension = root + "PlugIns/Share.appex/";
    const framework = extension + "Frameworks/Sample.framework/";
    return {
        ...appFiles,
        [extension + "Info.plist"]: buildBinary({
            ...metadata,
            CFBundleIdentifier: metadata.CFBundleIdentifier + ".Share",
            CFBundleExecutable: "Share",
            CFBundlePackageType: "XPC!"
        }),
        [extension + "Share"]: executable(),
        [extension + "embedded.mobileprovision"]: utf8.encode("old profile"),
        [extension + "_CodeSignature/CodeResources"]: utf8.encode("old seal"),
        [framework + "Info.plist"]: buildBinary({
            ...metadata,
            CFBundleIdentifier: "org.example.Sample",
            CFBundleExecutable: "Sample",
            CFBundlePackageType: "FMWK"
        }),
        [framework + "Sample"]: executable(),
        [framework + "resource.dat"]: new Uint8Array([3, 2, 1]),
        [root + "Frameworks/Other.dylib"]: executable(),
        [root + "Assets.car"]: new Uint8Array([1, 2, 3])
    };
}

const bundles = async (files = nestedFiles(), version = "18.2") =>
    withIpa(await ipa(files, true), (map, app) => signingBundles(map, app, version));

test("discovers extensions, nested frameworks and dynamic libraries while replacing stale signing metadata", async () => {
    const { main, ids, report } = await bundles();
    assert.deepEqual(ids, [metadata.CFBundleIdentifier, metadata.CFBundleIdentifier + ".Share"]);
    assert.equal(main.children.length, 1);
    assert.equal(main.children[0].children.length, 1);
    assert.equal(main.children[0].children[0].framework, true);
    assert.equal(main.libraries.length, 1);
    assert.deepEqual(
        main.resources.map(file => file.filename),
        [root + "Assets.car"]
    );
    assert.equal(main.children[0].resources.length, 0);
    assert.equal(report.frameworks, 1);
    assert.equal(report.extensions, 1);
    assert.deepEqual(report.warnings, []);
});

test("discovers Discord-style widget and notification extensions without an explicit package type", async () => {
    const { CFBundlePackageType, ...info } = metadata;
    const files = nestedFiles();
    const extensions = [
        ["LockscreenWidget", "com.apple.widgetkit-extension"],
        ["NotificationService", "com.apple.usernotifications.service"]
    ];
    for (const [name, point] of extensions) {
        const extension = root + `PlugIns/${name}.appex/`;
        files[extension + "Info.plist"] = buildBinary({
            ...info,
            CFBundleIdentifier: metadata.CFBundleIdentifier + "." + name,
            CFBundleExecutable: name,
            NSExtension: { NSExtensionPointIdentifier: point }
        });
        files[extension + name] = executable();
    }
    const { main, ids, report } = await bundles(files);
    assert.equal(report.extensions, 3);
    assert.equal(report.frameworks, 1);
    for (const [name] of extensions) {
        const id = metadata.CFBundleIdentifier + "." + name;
        const extension = main.children.find(bundle => bundle.id === id)!;
        assert.ok(ids.includes(id));
        assert.equal(extension.framework, false);
        assert.equal(extension.executable.filename, extension.root + name);
        assert.deepEqual(extension.info, files[extension.root + "Info.plist"]);
        assert.equal((parse(extension.info) as Record<string, PlistValue>).CFBundlePackageType, undefined);
    }
});

test("discovers Phoenix-style frameworks without an explicit package type", async () => {
    const { CFBundlePackageType, ...info } = metadata;
    const path = root + "PlugIns/Share.appex/Frameworks/Sample.framework/Info.plist";
    const bytes = buildBinary({ ...info, CFBundleIdentifier: "org.example.Sample", CFBundleExecutable: "Sample" });
    const { main, ids, report } = await bundles({ ...nestedFiles(), [path]: bytes });
    const framework = main.children[0].children[0];
    assert.equal(framework.framework, true);
    assert.equal(framework.id, "org.example.Sample");
    assert.equal(framework.executable.filename, framework.root + "Sample");
    assert.deepEqual(framework.info, bytes);
    assert.equal(ids.length, 2);
    assert.equal(report.frameworks, 1);
});

test("requires extension metadata to infer a missing package type and rejects conflicting types", async () => {
    const path = root + "PlugIns/Share.appex/Info.plist";
    const { CFBundlePackageType, ...info } = metadata;
    const extension = {
        ...info,
        CFBundleIdentifier: metadata.CFBundleIdentifier + ".Share",
        CFBundleExecutable: "Share"
    };
    const invalidExtensions: (PlistValue | undefined)[] = [
        undefined,
        "com.apple.share-services",
        [],
        new Date(0),
        new Uint8Array([1]),
        {},
        { NSExtensionPointIdentifier: "" },
        { NSExtensionPointIdentifier: "   " },
        { NSExtensionPointIdentifier: 1 },
        { NSExtensionPointIdentifier: "com.apple.share-services\n" }
    ];
    for (const NSExtension of invalidExtensions) {
        const properties = NSExtension === undefined ? extension : { ...extension, NSExtension };
        await assert.rejects(
            bundles({ ...nestedFiles(), [path]: buildBinary(properties) }),
            /property list dictionary|NSExtensionPointIdentifier/
        );
    }
    for (const packageType of ["APPL", "FMWK", "BNDL", "", 1, []]) {
        await assert.rejects(
            bundles({
                ...nestedFiles(),
                [path]: buildBinary({
                    ...extension,
                    CFBundlePackageType: packageType,
                    NSExtension: { NSExtensionPointIdentifier: "com.apple.share-services" }
                })
            }),
            /Invalid XPC! bundle type/
        );
    }
    await assert.rejects(
        bundles({ ...nestedFiles(), [root + "Info.plist"]: buildBinary(info) }),
        /Expected an app bundle/
    );
    const framework = root + "PlugIns/Share.appex/Frameworks/Sample.framework/Info.plist";
    for (const packageType of ["APPL", "XPC!", "", 1]) {
        await assert.rejects(
            bundles({ ...nestedFiles(), [framework]: buildBinary({ ...info, CFBundlePackageType: packageType }) }),
            /Invalid FMWK bundle type/
        );
    }
});

test("rejects unsupported nested code, conflicting paths, extension IDs and incompatible OS versions", async () => {
    for (const name of [
        "Watch/Watch.app/Info.plist",
        "AppClips/Clip.app/Info.plist",
        "Private/Service.xpc/Info.plist",
        "Resources/Other.framework/Info.plist"
    ]) {
        await assert.rejects(
            bundles({ ...nestedFiles(), [root + name]: buildBinary(metadata) }),
            /Unsupported nested code/
        );
    }
    const path = root + "PlugIns/Share.appex/Info.plist";
    for (const id of [metadata.CFBundleIdentifier, "org.other.Share"]) {
        await assert.rejects(
            bundles({
                ...nestedFiles(),
                [path]: buildBinary({
                    ...metadata,
                    CFBundleIdentifier: id,
                    CFBundleExecutable: "Share",
                    CFBundlePackageType: "XPC!"
                })
            }),
            /extension bundle ID/
        );
    }
    await assert.rejects(
        bundles({ ...nestedFiles(), [root + "Assets.car/file"]: new Uint8Array([1]) }),
        /both a file and a directory/
    );
    await assert.rejects(bundles(nestedFiles(), "17.3"), /requires iOS 17.4/);
    await assert.rejects(bundles(nestedFiles(), "invalid"), /OS version/);
    await assert.rejects(
        bundles({ ...nestedFiles(), [path]: buildBinary({ ...metadata, CFBundlePackageType: "APPL" }) }),
        /XPC!/
    );
    await assert.rejects(
        bundles({
            ...nestedFiles(),
            [path]: buildBinary({ ...metadata, CFBundlePackageType: "XPC!", CFBundleExecutable: "Missing" })
        }),
        /Missing or invalid executable/
    );
});

const wasm = await init({
    module_or_path: await readFile(new URL("../src/ios/wasm/ios_signing_bg.wasm", import.meta.url))
});

test("reads existing entitlements with bounded supplemental CodeDirectory hashes", () => {
    const xml = utf8.encode(build({ a: true }));
    function signature(preEncryptOffset: number) {
        const directory = new Uint8Array(165);
        const data = new DataView(directory.buffer);
        [0xfade0c02, directory.length, 0x20500, 0, 133, 96, 0, 1, 32].forEach((value, index) =>
            data.setUint32(index * 4, value)
        );
        directory[36] = 32;
        directory[37] = 2;
        directory[39] = 12;
        data.setUint32(92, preEncryptOffset);
        directory.set(utf8.encode("Test\0"), 96);
        const bytes = new Uint8Array(28 + directory.length + 8 + xml.length);
        const view = new DataView(bytes.buffer);
        [0xfade0cc0, bytes.length, 2, 0, 28, 5, 28 + directory.length].forEach((value, index) =>
            view.setUint32(index * 4, value)
        );
        bytes.set(directory, 28);
        view.setUint32(28 + directory.length, 0xfade7171);
        view.setUint32(32 + directory.length, 8 + xml.length);
        bytes.set(xml, 36 + directory.length);
        return bytes;
    }
    for (const offset of [101, 1, 133, 164, 0xfffffffe]) {
        const bytes = signature(offset);
        const code = new Executable(bytes.length);
        try {
            code.append(bytes);
            if (offset === 101) assert.deepEqual(parse(code.entitlements(0)), { a: true });
            else assert.throws(() => code.entitlements(0), /pre-encryption/);
        } finally {
            code.free();
        }
    }
});

test("the production WASM rejects malformed identities and unsigned provisioning profiles", () => {
    assert.throws(() => new Identity(new Uint8Array([1, 2, 3]), "password"), /valid Apple .p12/);
    for (const bytes of [new Uint8Array(), new Uint8Array([0x30]), buildBinary(profileContent())]) {
        assert.throws(() => verify_profile(bytes), /intact iOS provisioning profile/);
    }
});

test("streams resource hashes and emits independently matching SHA-1 and SHA-256 seals", () => {
    const resources = new Resources();
    const first = utf8.encode("first resource"),
        second = utf8.encode("second resource");
    try {
        resources.update(first.subarray(0, 3));
        resources.update(first.subarray(3));
        resources.finish_file("data/first.bin");
        resources.update(second);
        resources.finish_file("data/second.bin");
        const manifest = parse(resources.build()) as Record<string, Record<string, Record<string, PlistValue>>>;
        for (const [name, bytes] of [
            ["first", first],
            ["second", second]
        ] as const) {
            const entry = manifest.files2[`data/${name}.bin`];
            assert.deepEqual(Buffer.from(entry.hash as Uint8Array), createHash("sha1").update(bytes).digest());
            assert.deepEqual(Buffer.from(entry.hash2 as Uint8Array), createHash("sha256").update(bytes).digest());
        }
        resources.update(first);
        assert.throws(() => resources.finish_file("_CodeSignature/CodeResources"), /Unexpected signature metadata/);
    } finally {
        resources.free();
    }
});

test("bounds executable streaming and reads matching XML and DER entitlement blobs", () => {
    assert.throws(() => new Executable(1), /executable size/);
    const code = new Executable(32);
    try {
        code.append(new Uint8Array(32));
        assert.throws(() => code.append(new Uint8Array([1])), /declared size/);
        assert.deepEqual(new Uint8Array(wasm.memory.buffer, code.address(), 32), new Uint8Array(32));
        assert.throws(() => code.entitlements(33), /signature offset/);
    } finally {
        code.free();
    }
    const xml = utf8.encode(build({ a: true }));
    const der = new Uint8Array([
        0x70, 0x0f, 0x02, 0x01, 0x01, 0xb0, 0x0a, 0x30, 0x08, 0x0c, 0x01, 0x61, 0x01, 0x01, 0xff
    ]);
    function superblob(xmlBytes: Uint8Array, derBytes: Uint8Array) {
        const output = new Uint8Array(28 + 8 + xmlBytes.length + 8 + derBytes.length);
        const view = new DataView(output.buffer);
        [0xfade0cc0, output.length, 2, 5, 28, 7, 36 + xmlBytes.length].forEach((value, i) =>
            view.setUint32(i * 4, value)
        );
        view.setUint32(28, 0xfade7171);
        view.setUint32(32, 8 + xmlBytes.length);
        output.set(xmlBytes, 36);
        const pos = 36 + xmlBytes.length;
        view.setUint32(pos, 0xfade7172);
        view.setUint32(pos + 4, 8 + derBytes.length);
        output.set(derBytes, pos + 8);
        return output;
    }
    // Application 16 wraps a version and Apple's key-ordered dictionary.
    der[1] = der.length - 2;
    der[6] = der.length - 7;
    der[8] = der.length - 9;
    for (const mismatch of [false, true]) {
        const signature = superblob(utf8.encode(build({ a: !mismatch })), der);
        const executable = new Executable(signature.length);
        try {
            executable.append(signature);
            if (mismatch) assert.throws(() => executable.entitlements(0), /entitlements disagree/);
            else assert.deepEqual(parse(executable.entitlements(0)), parse(xml));
        } finally {
            executable.free();
        }
    }
});
