import { openAsBlob } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { patchIpa } from "../src/ios/archive.ts";
import { writeArchive } from "./lib/archiveOutput.ts";
import { checkOutput } from "./lib/output.ts";
import { createProgressDisplay } from "./lib/progress.ts";

const progress = createProgressDisplay();

async function main() {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            output: { type: "string" },
            os: { type: "string" },
            force: { type: "boolean", short: "f", default: false },
            json: { type: "boolean" },
            help: { type: "boolean", short: "h" }
        }
    });
    if (values.help) {
        console.log(`Usage: node scripts/patchIos.ts App.ipa [--output Patched.ipa] [--os 18.2] [--force|-f] [--json]
Patches the ARM64 executable to remove Phoenix's account restriction. The patched IPA needs re-signing before installation.`);
        return;
    }
    if (positionals.length !== 1 || !positionals[0].toLowerCase().endsWith(".ipa"))
        throw new Error("Choose one .ipa file. See --help for options.");
    if (values.os === "") throw new Error("The iOS version cannot be empty.");
    if (values.output === "") throw new Error("The output path cannot be empty.");
    const input = resolve(positionals[0]);
    const output = values.output ?? input.replace(/\.ipa$/i, "-patched.ipa");
    const destination = resolve(output);
    checkOutput(destination, values.force);
    const file = await openAsBlob(input);
    progress.message("Patching the IPA…");
    const { blob, report } = await patchIpa(file, values.os);
    progress.message("Writing the patched IPA…");
    await writeArchive(blob, destination, values.force, "Writing the patched IPA", progress.update);
    progress.update({ status: "IPA patch complete", completed: 1, total: 1 });
    progress.finish();
    if (values.json) {
        console.log(JSON.stringify({ ...report, output, patched: true }, null, 2));
    } else {
        console.log(output);
        console.warn(
            "The patched executable invalidates the IPA’s signature. Re-sign it before installing on an iPhone."
        );
    }
}

main().catch(error => {
    progress.clear();
    console.error(error.message);
    process.exitCode = 1;
});
