import assert from "node:assert/strict";
import { openAsBlob } from "node:fs";
import { test } from "node:test";

import { buildBinary, parse, type PlistValue } from "plist";

import { inspectIpa, patchIpa, withIpa } from "../src/ios/archive.ts";
import { signingBundles } from "../src/ios/bundles.ts";
import { iphoneDeviceWarnings, prepareIphoneInfo } from "../src/ios/compatibility.ts";
import { iosSource } from "../src/ios/provider.ts";
import { appFiles, ipa, metadata, root } from "./fixtures.ts";

const plist = (changes: Record<string, PlistValue> = {}) =>
    new Uint8Array(buildBinary({ ...metadata, UIDeviceFamily: [1, 2], ...changes }));

test("preserves unthinned metadata and reports model restrictions without expanding device families", async () => {
    const original = plist();
    assert.deepEqual(iphoneDeviceWarnings(original), []);
    assert.equal((await prepareIphoneInfo(new Blob(), original)).info, original);
    const limited = plist({ UISupportedDevices: ["iPhone13,4"] });
    const result = await prepareIphoneInfo(new Blob(), limited);
    assert.equal(result.info, limited);
    assert.match(result.warnings[0], /model has not been checked/);
    const ipad = plist({ UIDeviceFamily: [2] });
    assert.match(iphoneDeviceWarnings(ipad)[0], /does not include iPhone/);
    await assert.rejects(prepareIphoneInfo(new Blob(), ipad), /does not target iPhone/);
});

test("rejects malformed device declarations and does not trust a matching app name or build", async () => {
    const malformed: Record<string, PlistValue>[] = [
        { UIDeviceFamily: [] },
        { UIDeviceFamily: ["1"] },
        { UIDeviceFamily: [1.5] },
        { UIDeviceFamily: [0] },
        { UISupportedDevices: "iPhone13,4" },
        { UISupportedDevices: [] },
        { UISupportedDevices: [2] },
        { UISupportedDevices: [""] }
    ];
    for (const changes of malformed) assert.throws(() => iphoneDeviceWarnings(plist(changes)), /Invalid UI/);
    const spoof = plist({
        CFBundleIdentifier: "com.hammerandchisel.discord",
        CFBundleShortVersionString: iosSource.version,
        CFBundleVersion: iosSource.build,
        UISupportedDevices: ["iPad14,1"]
    });
    await assert.rejects(prepareIphoneInfo(new Blob([spoof]), spoof), /DeviceNotSupportedByThinning/);
    const wrongHash = new Blob([spoof, new Uint8Array(iosSource.size - spoof.length)]);
    await assert.rejects(prepareIphoneInfo(wrongHash, spoof), /DeviceNotSupportedByThinning/);
    assert.deepEqual((parse(spoof) as Record<string, PlistValue>).UISupportedDevices, ["iPad14,1"]);
});

test("inspection reports iPad thinning and both patching and signing refuse an unknown iPad source", async () => {
    const source = await ipa({ ...appFiles, [root + "Info.plist"]: plist({ UISupportedDevices: ["iPad14,1"] }) });
    assert.match((await inspectIpa(source)).warnings[0], /excludes iPhone/);
    await assert.rejects(patchIpa(source), /DeviceNotSupportedByThinning/);
    await assert.rejects(
        withIpa(source, (files, root) => signingBundles(files, root, "", source)),
        /DeviceNotSupportedByThinning/
    );
});

const realIpa = process.env.PHOENIX_TEST_IPA;
test(
    "the pinned provider correction changes only the device list and two Phoenix binaries",
    { skip: !realIpa },
    async () => {
        const source = await openAsBlob(realIpa!);
        const { blob, report } = await patchIpa(source);
        assert.match(report.warnings[0], /unverified/);
        await withIpa(source, async (before, root) => {
            const original = new Uint8Array(await before.get(root + "Info.plist")!.arrayBuffer());
            const prepared = await signingBundles(before, root, "27.2.1", source);
            await withIpa(blob, async after => {
                assert.deepEqual([...before.keys()], [...after.keys()]);
                const changed: string[] = [];
                for (const [name, entry] of before) {
                    const expected = new Uint8Array(await entry.arrayBuffer());
                    const actual = new Uint8Array(await after.get(name)!.arrayBuffer());
                    if (!Buffer.from(expected).equals(actual)) changed.push(name.slice(root.length));
                }
                assert.deepEqual(changed.sort(), [
                    "Frameworks/DiscordExtensionShared.framework/DiscordExtensionShared",
                    "Frameworks/PhoenixFatClient.framework/PhoenixFatClient",
                    "Info.plist"
                ]);
                const corrected = new Uint8Array(await after.get(root + "Info.plist")!.arrayBuffer());
                const expected = parse(original) as Record<string, PlistValue>;
                assert.ok(expected.UISupportedDevices);
                delete expected.UISupportedDevices;
                assert.deepEqual(parse(corrected), expected);
                assert.deepEqual(prepared.main.info, corrected);
                assert.deepEqual(expected.UIDeviceFamily, [1, 2]);
                assert.equal(expected.MinimumOSVersion, iosSource.minimumOS);
                assert.equal(prepared.ids.length, 5);
            });
        });
    }
);
