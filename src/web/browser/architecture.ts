import type { architectures } from "../../android/splits.ts";

interface BrowserNavigator extends Navigator {
    userAgentData?: {
        platform: string;
        getHighEntropyValues(hints: string[]): Promise<{ architecture?: string; bitness?: string }>;
    };
}

export function detectPlatform(browser: Pick<Navigator, "platform" | "userAgent" | "maxTouchPoints">) {
    if (/Android/i.test(browser.userAgent)) return "android";
    if (/iPhone|iPad|iPod/i.test(browser.userAgent) || (/Mac/.test(browser.platform) && browser.maxTouchPoints > 1))
        return "ios";
    if (/Mac/.test(browser.platform)) return "macos";
    return "desktop";
}

export async function detectMacArchitecture(browser: BrowserNavigator) {
    const hints = await browser.userAgentData?.getHighEntropyValues(["architecture"]).catch(() => undefined);
    if (hints?.architecture === "arm") return "arm64";
    if (hints?.architecture === "x86") return "x64";
    // Safari can report MacIntel on Apple silicon.
    return undefined;
}

export async function detectAndroidArchitecture(
    browser: BrowserNavigator
): Promise<keyof typeof architectures | undefined> {
    const { userAgentData, platform, userAgent } = browser;
    if (!/\bAndroid\b/i.test(userAgent)) {
        return;
    }

    const hints = await userAgentData?.getHighEntropyValues(["architecture", "bitness"]).catch(() => undefined);
    if (hints?.bitness === "32" || hints?.bitness === "64") {
        if (hints.architecture === "arm") {
            return hints.bitness === "64" ? "arm64_v8a" : "armeabi_v7a";
        }
        if (hints.architecture === "x86") {
            return hints.bitness === "64" ? "x86_64" : "x86";
        }
    }

    const device = `${platform} ${userAgent}`;
    if (/\b(?:aarch64|arm64(?:[-_]v8a)?)\b/i.test(device)) {
        return "arm64_v8a";
    }
    if (/\b(?:x86[_-]64|amd64)\b/i.test(device)) {
        return "x86_64";
    }
    if (/\b(?:armv7l?|armeabi[-_]v7a)\b/i.test(device)) {
        return "armeabi_v7a";
    }
    if (/\b(?:x86|i[3-6]86)\b/i.test(device)) {
        return "x86";
    }
}
