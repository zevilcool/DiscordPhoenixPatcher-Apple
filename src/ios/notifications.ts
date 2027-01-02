import { parse } from "plist";

import { dictionary } from "../apple/bundle.ts";

type PushEnvironment = "development" | "production";

export interface PushNotificationReport {
    environment: PushEnvironment | null;
    identityChanged: boolean | null;
    environmentChanged: boolean | null;
    deliveryVerified: false;
}

export function notificationReport(existing: Uint8Array, signed: Uint8Array): PushNotificationReport {
    const before = existing.length ? dictionary(parse(existing)) : {};
    const after = signed.length ? dictionary(parse(signed)) : {};
    const identityKeys = ["application-identifier", "com.apple.developer.team-identifier"];
    const comparable = identityKeys.filter(key => typeof before[key] === "string" && typeof after[key] === "string");
    const value = after["aps-environment"];
    const original = before["aps-environment"];
    return {
        environment: value === "development" || value === "production" ? value : null,
        identityChanged: comparable.some(key => before[key] !== after[key])
            ? true
            : comparable.length === identityKeys.length
              ? false
              : null,
        environmentChanged: original === "development" || original === "production" ? original !== value : null,
        deliveryVerified: false
    };
}
