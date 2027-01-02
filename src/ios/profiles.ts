import { build, parse, type PlistValue } from "plist";

import { dictionary } from "../apple/bundle.ts";
import { utf8 } from "../shared/binary.ts";

type Entitlements = Record<string, PlistValue>;

export interface SigningCertificate {
    team: string;
    development: boolean;
    expires: number;
    certificate(): Uint8Array;
}

export interface Profile {
    bytes: Uint8Array<ArrayBuffer>;
    prefix: string;
    team: string;
    pattern: string;
    allowed: Entitlements;
    devices: Set<string>;
    enterprise: boolean;
    expires: number;
}

function strings(value: PlistValue, field: string): string[] {
    if (!Array.isArray(value) || !value.length || !value.every(item => typeof item === "string" && item.trim())) {
        throw new Error(`Missing or invalid ${field} in the provisioning profile.`);
    }
    return value as string[];
}

export function readProfile(
    bytes: Uint8Array<ArrayBuffer>,
    signedContent: Uint8Array,
    identity: SigningCertificate,
    now = Date.now()
): Profile {
    const profile = dictionary(parse(signedContent));
    const allowed = dictionary(profile.Entitlements);
    if (!strings(profile.Platform, "platform").includes("iOS")) throw new Error("Choose an iOS profile.");
    const { CreationDate: created, ExpirationDate: expires } = profile;
    if (!(created instanceof Date) || !(expires instanceof Date) || !(created.getTime() < expires.getTime())) {
        throw new Error("The provisioning profile has invalid dates.");
    }
    if (now < created.getTime()) throw new Error("This profile is not yet valid. Check the date on your device.");
    if (now >= expires.getTime()) throw new Error("This profile has expired. Choose a current profile.");
    if (profile.ProvisionsAllDevices !== undefined && typeof profile.ProvisionsAllDevices !== "boolean") {
        throw new Error("The provisioning profile has an invalid ProvisionsAllDevices value.");
    }
    const enterprise = profile.ProvisionsAllDevices === true;
    if (enterprise && identity.development) {
        throw new Error("An enterprise profile requires an Apple Distribution signing identity.");
    }
    if (!enterprise && (!Array.isArray(profile.ProvisionedDevices) || !profile.ProvisionedDevices.length)) {
        throw new Error(
            "Choose a development or ad hoc profile that lists registered devices, or an enterprise profile with ProvisionsAllDevices enabled. App Store profiles cannot install an IPA directly."
        );
    }
    const devices = new Set(
        enterprise ? [] : strings(profile.ProvisionedDevices, "device list").map(id => id.toLowerCase())
    );
    const team = identity.team;
    if (
        !strings(profile.TeamIdentifier, "team").includes(team) ||
        allowed["com.apple.developer.team-identifier"] !== team
    ) {
        throw new Error("The profile and signing certificate belong to different Apple teams.");
    }
    const cert = identity.certificate();
    const certs = profile.DeveloperCertificates;
    if (
        !Array.isArray(certs) ||
        !certs.some(
            item =>
                item instanceof Uint8Array &&
                item.length === cert.length &&
                item.every((byte, index) => byte === cert[index])
        )
    ) {
        throw new Error("This profile does not include the selected signing certificate.");
    }
    if (allowed["get-task-allow"] !== identity.development) {
        throw new Error(
            "Use a development profile with Apple Development, or an ad hoc or enterprise profile with Apple Distribution."
        );
    }
    const appId = allowed["application-identifier"];
    const match =
        typeof appId === "string" && /^([A-Za-z0-9]+)\.((?:[A-Za-z0-9-]+\.)*(?:[A-Za-z0-9-]+|\*))$/.exec(appId);
    if (!match || !strings(profile.ApplicationIdentifierPrefix, "App ID prefix").includes(match[1])) {
        throw new Error("Invalid application identifier in the profile.");
    }
    return {
        bytes,
        prefix: match[1],
        team,
        pattern: match[2],
        allowed,
        devices,
        enterprise,
        expires: expires.getTime()
    };
}

function matches(pattern: string, value: string) {
    if (!pattern.includes("*")) return value === pattern;
    return (
        pattern.indexOf("*") === pattern.length - 1 &&
        value.length >= pattern.length &&
        value.startsWith(pattern.slice(0, -1))
    );
}

export function selectProfiles(profiles: Profile[], ids: string[], device = "") {
    const selected = new Map<string, Profile>();
    let common: Set<string> | undefined;
    const requestedDevice = device.trim().toLowerCase();
    for (const id of ids) {
        const candidates = profiles
            .filter(p => matches(p.pattern, id))
            .sort((a, b) => Number(b.pattern === id) - Number(a.pattern === id) || b.pattern.length - a.pattern.length);
        const profile = candidates[0];
        if (!profile) throw new Error(`Add a provisioning profile covering ${id}.`);
        if (candidates[1]?.pattern === profile.pattern) throw new Error(`Choose only one profile for ${id}.`);
        if (!profile.enterprise) {
            if (requestedDevice && !profile.devices.has(requestedDevice)) {
                throw new Error(`The entered device UDID is not registered in the profile for ${id}.`);
            }
            if (!common) common = new Set(profile.devices);
            else for (const udid of common) if (!profile.devices.has(udid)) common.delete(udid);
            if (!common.size)
                throw new Error("The app and extension profiles must include a common registered device.");
        }
        selected.set(id, profile);
    }
    return selected;
}

function permits(allowed: PlistValue | undefined, value: PlistValue): boolean {
    if (typeof value === "string")
        return typeof allowed === "string" && !value.includes("*") && matches(allowed, value);
    if (Array.isArray(value)) {
        return Array.isArray(allowed) && value.every(item => allowed.some(rule => permits(rule, item)));
    }
    if (value instanceof Uint8Array) {
        return (
            allowed instanceof Uint8Array && allowed.length === value.length && value.every((b, i) => b === allowed[i])
        );
    }
    if (value instanceof Date) return allowed instanceof Date && allowed.getTime() === value.getTime();
    if (value && typeof value === "object") {
        if (
            !allowed ||
            typeof allowed !== "object" ||
            Array.isArray(allowed) ||
            allowed instanceof Date ||
            allowed instanceof Uint8Array
        )
            return false;
        return Object.entries(value).every(([k, v]) => Object.hasOwn(allowed, k) && permits(allowed[k], v));
    }
    return allowed === value;
}

export function signingEntitlements(profile: Profile, id: string, existing: Uint8Array) {
    if (!matches(profile.pattern, id)) throw new Error(`The profile does not cover ${id}.`);
    const requested = existing.length ? dictionary(parse(existing)) : {};
    const appId = `${profile.prefix}.${id}`;
    const oldId = requested["application-identifier"];
    const result: Entitlements = {
        "application-identifier": appId,
        "com.apple.developer.team-identifier": profile.team,
        "get-task-allow": profile.allowed["get-task-allow"]
    };
    for (const [key, value] of Object.entries(requested)) {
        if (Object.hasOwn(result, key)) continue;
        if (key === "keychain-access-groups" && Array.isArray(value)) {
            result[key] = value.map(group => (group === oldId ? appId : group));
        } else if (key === "aps-environment" && ["development", "production"].includes(String(profile.allowed[key]))) {
            result[key] = profile.allowed[key];
        } else {
            result[key] = value;
        }
    }
    if (!Object.hasOwn(result, "keychain-access-groups") && profile.allowed["keychain-access-groups"]) {
        result["keychain-access-groups"] = [appId];
    }
    for (const [key, value] of Object.entries(result)) {
        if (!Object.hasOwn(profile.allowed, key) || !permits(profile.allowed[key], value)) {
            if (key === "aps-environment") {
                throw new Error(
                    `The profile for ${id} does not authorize push notifications (aps-environment). Use a matching profile with Push Notifications enabled. Removing this entitlement prevents APNs registration; signing alone cannot restore the app provider’s push delivery.`
                );
            }
            throw new Error(`The profile for ${id} does not authorize the requested ${key} entitlement.`);
        }
    }
    return utf8.encode(build(result));
}
