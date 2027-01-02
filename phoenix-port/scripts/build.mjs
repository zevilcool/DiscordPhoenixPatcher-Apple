// SPDX-License-Identifier: GPL-3.0-or-later
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
if (!process.argv.includes("--dev")) throw new Error("Experimental builds require --dev");
const result = spawnSync(process.execPath, [createRequire(import.meta.url).resolve("typescript/bin/tsc"), "-p", root], {
    stdio: "inherit"
});
if (result.status !== 0) process.exit(result.status ?? 1);
const rulesSHA256 = createHash("sha256")
    .update(readFileSync(new URL("../data/rules.json", import.meta.url)))
    .digest("hex");
const catalogSHA256 = createHash("sha256").update(readFileSync(new URL("../data/catalog.json", import.meta.url))).digest("hex");
writeFileSync(
    new URL("../build-manifest.json", import.meta.url),
    JSON.stringify(
        {
            schemaVersion: 1,
            nativeHooksVerified: false,
            rulesSHA256,
            catalogSHA256,
            rulesSource: "Limited first-party tracking-parameter fallback; not the full ClearURLs Rules dataset"
        },
        null,
        4
    ) + "\n"
);
console.log("Built experimental host. Native Phoenix hooks remain unverified.");
