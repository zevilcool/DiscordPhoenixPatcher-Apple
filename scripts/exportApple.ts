import { parseArgs } from "node:util";

import { exportApple } from "./lib/exportApple.ts";

async function main() {
    const { values } = parseArgs({
        options: {
            archive: { type: "string" },
            options: { type: "string" },
            output: { type: "string" },
            patch: { type: "boolean" },
            help: { type: "boolean", short: "h" }
        }
    });
    if (values.help) {
        console.log(`Usage: node scripts/exportApple.ts --archive App.xcarchive --options ExportOptions.plist --output Folder [--patch]
Export a development build using local Xcode signing settings. The output folder must be new.
--patch removes Phoenix's account restriction from the archive before Xcode signs the export.`);
        return;
    }
    if (!values.archive || !values.options || !values.output) {
        throw new Error("Provide an .xcarchive, export options and output folder. See --help for options.");
    }
    const product = await exportApple(values.archive, values.options, values.output, undefined, values.patch);
    console.log(`Verified export at ${product}`);
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
