import { execFile } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { parse } from "plist";

import { bundleId, dictionary } from "../../src/apple/bundle.ts";

const execute = promisify(execFile);
export type AppleTool = (command: "codesign" | "security" | "xcodebuild" | "ditto", args: string[]) => Promise<string>;

export function macTools(): AppleTool {
    if (process.platform !== "darwin") throw new Error("Apple signature verification and Xcode export require macOS.");
    return async (command, args) => {
        const { stdout } = await execute(`/usr/bin/${command}`, args, { maxBuffer: 8 * 1024 * 1024 });
        return stdout;
    };
}

export async function verifySignature(app: string, run: AppleTool) {
    await run("codesign", ["--verify", "--strict", "--deep", "--verbose=2", app]);
}

export function checkProfile(profile: string, id: string, signedId: string, device?: string) {
    const data = dictionary(parse(profile));
    const entitlements = dictionary(data.Entitlements);
    const appId = entitlements["application-identifier"];
    const prefixes = data.ApplicationIdentifierPrefix;
    if (
        typeof appId !== "string" ||
        !Array.isArray(prefixes) ||
        !prefixes.some(prefix => {
            if (
                typeof prefix !== "string" ||
                !prefix ||
                signedId !== `${prefix}.${id}` ||
                !appId.startsWith(`${prefix}.`)
            )
                return false;
            const pattern = appId.slice(prefix.length + 1);
            return pattern.endsWith("*") ? id.startsWith(pattern.slice(0, -1)) : id === pattern;
        })
    )
        throw new Error(`The signature and embedded profile must both cover ${id}.`);
    const expires = data.ExpirationDate;
    if (!(expires instanceof Date) || !(expires.getTime() > Date.now()))
        throw new Error(`Invalid or expired profile for ${id}.`);
    if (!Array.isArray(data.Platform) || !data.Platform.includes("iOS"))
        throw new Error(`Expected an iOS profile for ${id}.`);
    const devices = data.ProvisionedDevices;
    if (!Array.isArray(devices) || !devices.length) throw new Error(`Expected a registered-device profile for ${id}.`);
    if (device && !devices.some(value => typeof value === "string" && value.toLowerCase() === device.toLowerCase())) {
        throw new Error(`This device is not registered in the profile for ${id}.`);
    }
    return expires.toISOString();
}

export async function verifyProfile(app: string, run: AppleTool, device?: string) {
    const info = join(app, "Info.plist");
    if ((await lstat(info)).size > 1024 * 1024) throw new Error("Oversized Info.plist.");
    const id = bundleId(dictionary(parse(await readFile(info))));
    const path = join(app, "embedded.mobileprovision");
    if ((await lstat(path)).size > 4 * 1024 * 1024) throw new Error("Oversized provisioning profile.");
    const entitlements = await run("codesign", ["--display", "--entitlements", "-", "--xml", app]);
    const signedId = dictionary(parse(entitlements))["application-identifier"];
    if (typeof signedId !== "string") throw new Error(`Missing signed application identifier for ${id}.`);
    const profile = await run("security", ["cms", "-D", "-i", path]);
    return checkProfile(profile, id, signedId, device);
}
