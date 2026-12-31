import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { isArchitecture } from "../src/desktop/download.ts";
import { inspectMac } from "./lib/macos.ts";

async function main() {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: { architecture: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } }
    });
    if (values.help) {
        console.log(`Usage: node scripts/inspectMac.ts App.app [--architecture arm64|x64] [--json]
Checks bundle metadata and architectures. On macOS this also verifies nested code signatures.`);
        return;
    }
    const arch = values.architecture;
    if (arch !== undefined && !isArchitecture(arch)) throw new Error("Choose --architecture arm64 or x64.");
    if (positionals.length !== 1 || !resolve(positionals[0]).endsWith(".app"))
        throw new Error("Choose one .app bundle. See --help for options.");
    const report = await inspectMac(resolve(positionals[0]), arch);
    if (values.json) console.log(JSON.stringify(report, null, 2));
    else {
        console.log(
            `${report.id} ${report.version} (${report.build}) · ${report.architectures.join(", ")} · minimum macOS ${report.minimumOS ?? "unknown"}`
        );
        console.log(`Helpers ${report.helpers} · Frameworks ${report.frameworks}`);
        console.log(
            report.verified
                ? "Signature verified, including nested code."
                : "Structure only. Recheck on a Mac to verify signatures."
        );
    }
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
