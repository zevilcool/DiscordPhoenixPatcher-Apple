import { parse, type PlistValue } from "plist";

import type { ApplePlatform } from "./executable.ts";

export function dictionary(value: PlistValue): Record<string, PlistValue> {
    if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        value instanceof Date ||
        value instanceof Uint8Array
    ) {
        throw new Error("Expected a property list dictionary.");
    }
    return value;
}

export function bundleId(info: Record<string, PlistValue>) {
    const id = info.CFBundleIdentifier;
    if (typeof id !== "string" || !/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*$/.test(id)) {
        throw new Error("Invalid bundle ID in Info.plist.");
    }
    return id;
}

function field(info: Record<string, PlistValue>, key: string) {
    const value = info[key];
    if (typeof value !== "string" || !value.trim() || /\p{Cc}/u.test(value)) {
        throw new Error(`Missing or invalid ${key} in Info.plist.`);
    }
    return value;
}

export function bundleCode(info: Record<string, PlistValue>, platform: ApplePlatform, type: "APPL" | "XPC!" | "FMWK") {
    const executable = field(info, "CFBundleExecutable");
    if (/[\\/:]/.test(executable) || executable === "." || executable === "..") {
        throw new Error("Invalid executable name in Info.plist.");
    }
    const id = bundleId(info);
    const packageType = info.CFBundlePackageType;
    if (packageType === undefined && platform === "ios" && type !== "APPL") {
        if (type === "XPC!") field(dictionary(info.NSExtension), "NSExtensionPointIdentifier");
    } else if (packageType !== type) {
        throw new Error(type === "APPL" ? "Expected an app bundle." : `Invalid ${type} bundle type for ${id}.`);
    }
    const platforms = info.CFBundleSupportedPlatforms;
    const expected = platform === "ios" ? "iPhoneOS" : "MacOSX";
    if (platforms !== undefined && (!Array.isArray(platforms) || !platforms.includes(expected))) {
        throw new Error(`This app does not target ${expected}.`);
    }
    return { executable, id };
}

export function readBundleInfo(bytes: Uint8Array, platform: ApplePlatform) {
    const info = dictionary(parse(bytes));
    const { executable, id } = bundleCode(info, platform, "APPL");
    const minimum = platform === "ios" ? "MinimumOSVersion" : "LSMinimumSystemVersion";
    const minimumOS = info[minimum] === undefined ? undefined : field(info, minimum);
    if (minimumOS && !/^\d+(?:\.\d+){0,2}$/.test(minimumOS)) {
        throw new Error(`Invalid ${minimum} in Info.plist.`);
    }
    return {
        id,
        executable,
        version: field(info, "CFBundleShortVersionString"),
        build: field(info, "CFBundleVersion"),
        minimumOS
    };
}

export function supportsVersion(version: string, minimum: string) {
    if (!/^\d+(?:\.\d+){0,2}$/.test(version)) {
        throw new Error("Enter an OS version such as 18.2.");
    }
    const actual = version.split(".").map(Number);
    for (const [i, required] of minimum.split(".").map(Number).entries()) {
        const current = actual[i] ?? 0;
        if (current !== required) return current > required;
    }
    return true;
}
