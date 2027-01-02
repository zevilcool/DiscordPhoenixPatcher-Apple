// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGIN_NAMES } from "./types.js";

interface CatalogPlugin { id: string; directory: string; description: string; target: string; sourcePath: string; sourceSHA256: string; contracts: string[]; dependencies: string[]; imports: string[]; sourceFiles: { path: string; sha256: string }[]; group: string | null }
interface Catalog { schemaVersion: number; upstreamCommit: string; denominator: number; target: number; plugins: CatalogPlugin[] }
export async function coverage() {
    const root = new URL("../", import.meta.url);
    const manifest = JSON.parse(await readFile(new URL("build-manifest.json", root), "utf8"));
    const bytes = await readFile(new URL("data/catalog.json", root));
    if (createHash("sha256").update(bytes).digest("hex") !== manifest.catalogSHA256) throw new Error("Bundled catalog changed; rebuild required");
    const catalog: Catalog = JSON.parse(bytes.toString("utf8"));
    const selected = catalog.plugins.filter(p => p.group !== null);
    if (catalog.denominator !== 167 || catalog.target !== 92 || catalog.plugins.length !== 167 || selected.length !== 92 || new Set(catalog.plugins.map(p => p.id)).size !== 167) throw new Error("Invalid pinned coverage denominator");
    const logic = new Set<string>(PLUGIN_NAMES);
    return {
        upstreamCommit: catalog.upstreamCommit, denominator: catalog.denominator, target: catalog.target,
        targetPercent: Number((92 / 167 * 100).toFixed(1)), verified: 0, verifiedPercent: 0, remaining: 92,
        logicPorts: selected.filter(p => logic.has(p.id)).length, nativeHooksVerified: false, nativeRendererAvailable: false,
        blocker: "Bootstrap startup is recorded; native plugin ABI, ownership and rendering remain unimplemented and unverified",
        plugins: catalog.plugins.map(plugin => ({ ...plugin, status: logic.has(plugin.id) ? "partial" : "planned",
            implementation: logic.has(plugin.id) ? "Ported logic; native integration and exact UI pending" : "Not implemented",
            nativeVerified: false, visualVerified: false }))
    };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const result = await coverage();
    console.log(JSON.stringify(process.argv.includes("--json") ? result : { ...result, plugins: undefined }, null, 4));
    if (process.argv.includes("--require-target") && result.verified < result.target) process.exitCode = 1;
}
