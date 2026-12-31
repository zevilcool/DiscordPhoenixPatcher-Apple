import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { vesktopAsset, vesktopRelease, vesktopVersion } from "../src/desktop/vesktop.ts";
import { createProgressDisplay } from "./lib/progress.ts";
import { downloadVesktop } from "./lib/vesktop.ts";

const progress = createProgressDisplay();

async function main() {
    const { values } = parseArgs({
        options: {
            platform: { type: "string" },
            architecture: { type: "string", default: process.arch },
            output: { type: "string" },
            force: { type: "boolean", short: "f", default: false },
            info: { type: "boolean" },
            help: { type: "boolean", short: "h" }
        }
    });
    if (values.help) {
        console.log(`Usage: pnpm vencord [--platform win|linux|osx] [--architecture x64|arm64] [--output FILE] [--force|-f] [--info]

Downloads Vesktop ${vesktopVersion} for this computer and checks its size and SHA-256.
Vesktop runs Vencord in a separate desktop app. Phoenix stays unchanged.
Use --info to print the release details without downloading.
Use --force to replace an existing file only after verification.`);
        return;
    }
    const hosts: Record<string, string> = { darwin: "osx", win32: "win", linux: "linux" };
    const platform = values.platform ?? hosts[process.platform];
    const asset = vesktopAsset(platform, values.architecture);
    if (values.info) {
        console.log(JSON.stringify({ version: vesktopVersion, release: vesktopRelease, ...asset }, null, 2));
        return;
    }
    if (values.output === "") throw new Error("--output cannot be empty.");
    const destination = resolve(values.output ?? asset.filename);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    process.once("SIGINT", cancel);
    process.once("SIGTERM", cancel);
    progress.message(`Downloading ${asset.filename} for Vencord. Phoenix stays unchanged.`);
    try {
        await downloadVesktop(asset, destination, {
            force: values.force,
            signal: controller.signal,
            onProgress: progress.update
        });
    } finally {
        process.off("SIGINT", cancel);
        process.off("SIGTERM", cancel);
    }
    progress.finish();
    console.error(`Verified SHA-256 ${asset.sha256}`);
    console.log(destination);
}

main().catch(error => {
    progress.clear();
    console.error(error.name === "AbortError" ? "Vesktop download cancelled." : error.message);
    process.exitCode = 1;
});
