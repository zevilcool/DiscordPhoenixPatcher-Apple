import { parseArgs } from "node:util";

import { inspectIos } from "./lib/ios.ts";

async function main() {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            os: { type: "string" },
            device: { type: "string" },
            verify: { type: "boolean" },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" }
        }
    });
    if (values.help) {
        console.log(`Usage: node scripts/inspectIos.ts App.ipa [--os 18.2] [--verify] [--device UDID] [--json]
Checks the archive locally. On macOS, --verify also checks signatures and profiles.
--device checks the device against all profiles and implies --verify.`);
        return;
    }
    if (positionals.length !== 1 || !positionals[0].toLowerCase().endsWith(".ipa"))
        throw new Error("Choose one .ipa file. See --help for options.");
    if (values.device === "" || values.os === "") throw new Error("Device ID and OS version cannot be empty.");
    const report = await inspectIos(positionals[0], values);
    if (values.json) {
        console.log(JSON.stringify(report, null, 2));
    } else {
        console.log(
            `${report.id} ${report.version} (${report.build}) · ${report.architecture} · minimum iOS ${report.minimumOS ?? "unknown"}`
        );
        console.log(`Frameworks ${report.frameworks} · Extensions ${report.extensions}`);
        console.log(
            report.verified
                ? `Signature and profile checks passed. Earliest expiry ${report.expires}`
                : "Structure only. Use --verify on a Mac to check signing."
        );
        for (const warning of report.warnings) console.warn(warning);
    }
    if (report.warnings.length) process.exitCode = 2;
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
