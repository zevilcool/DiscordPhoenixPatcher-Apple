import { buildBinary, parse } from "plist";

import { dictionary } from "../apple/bundle.ts";
import type { Bytes } from "../shared/binary.ts";
import { blobSha256 } from "../shared/checksum.ts";
import { iosSource } from "./provider.ts";

function deviceSupport(bytes: Bytes) {
    const properties = dictionary(parse(bytes));
    const families = properties.UIDeviceFamily;
    if (
        families !== undefined &&
        (!Array.isArray(families) ||
            !families.length ||
            families.some(value => typeof value !== "number" || !Number.isSafeInteger(value) || value < 1))
    )
        throw new Error("Invalid UIDeviceFamily in Info.plist.");
    const devices = properties.UISupportedDevices;
    if (
        devices !== undefined &&
        (!Array.isArray(devices) ||
            !devices.length ||
            devices.some(value => typeof value !== "string" || !value.trim() || /\p{Cc}/u.test(value)))
    )
        throw new Error("Invalid UISupportedDevices in Info.plist.");
    return { properties, families, devices: devices as string[] | undefined };
}

export function iphoneDeviceWarnings(bytes: Bytes) {
    const { families, devices } = deviceSupport(bytes);
    if (families && !families.includes(1)) return ["This app’s UIDeviceFamily does not include iPhone."];
    if (!devices) return [];
    return [
        devices.some(device => device.startsWith("iPhone"))
            ? "This IPA is limited to specific device models. Your iPhone model has not been checked."
            : "This IPA’s UISupportedDevices list excludes iPhone. Use an iPhone or universal source IPA."
    ];
}

export async function prepareIphoneInfo(ipa: Blob, bytes: Bytes) {
    const { properties, families, devices } = deviceSupport(bytes);
    if (families && !families.includes(1)) {
        throw new Error("This app does not target iPhone. Choose an iPhone or universal source IPA.");
    }
    if (!devices) return { info: bytes, warnings: [] as string[] };
    if (
        ipa.size === iosSource.size &&
        properties.CFBundleIdentifier === "com.hammerandchisel.discord" &&
        properties.CFBundleShortVersionString === iosSource.version &&
        properties.CFBundleVersion === iosSource.build &&
        families?.includes(1) &&
        families.includes(2)
    ) {
        if ((await blobSha256(ipa)) === iosSource.sha256) {
            delete properties.UISupportedDevices;
            return {
                info: new Uint8Array(buildBinary(properties)),
                warnings: [
                    "The verified provider IPA’s iPad device list was removed. iPhone installation and launch remain unverified; thinned assets were not restored."
                ]
            };
        }
    }
    if (!devices.some(device => device.startsWith("iPhone"))) {
        throw new Error(
            "This IPA is thinned for devices other than iPhone (DeviceNotSupportedByThinning). Download a fresh iPhone test IPA from the website, or choose an iPhone or universal source. Re-signing does not restore missing assets."
        );
    }
    return { info: bytes, warnings: iphoneDeviceWarnings(bytes) };
}
