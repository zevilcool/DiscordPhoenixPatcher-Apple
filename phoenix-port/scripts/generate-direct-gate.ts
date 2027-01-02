// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { patchPhoenixHost } from "../../src/native/host.ts";

const [input, output] = process.argv.slice(2);
if (!input || !output || process.argv.length !== 4)
    throw new Error("Usage: node scripts/generate-direct-gate.ts ORIGINAL_EXECUTABLE NEW_MANIFEST.json");
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const original = await readFile(input);
const expected = "4b9163c7d778e63e56549e892d70b982886a978c10c50ce1d4854ee043297437";
if (digest(original) !== expected) throw new Error("Expected the original pinned macOS ARM64 executable");
const patched = Uint8Array.from(original);
const result = patchPhoenixHost(patched, "arm64-v8a");
if (result.length !== 8 || result.offsets.length < 1 || result.offsets.length > 8)
    throw new Error("Unexpected number or length of client rollout evaluators");
const patches = [...result.offsets].sort((a, b) => a - b).map(offset => {
    const before = original.subarray(offset, offset + result.length).toString("hex");
    const after = Buffer.from(patched.subarray(offset, offset + result.length)).toString("hex");
    if (offset % 4 || before === after || after !== "20008052c0035fd6")
        throw new Error("Unexpected client rollout evaluator patch");
    return { offset, before, after };
});
const files = ["src/native/host.ts", "src/native/macho.ts", "src/native/image.ts", "src/native/references.ts", "src/shared/binary.ts"];
const sourceFiles: Record<string, string> = {};
for (const file of files) sourceFiles[file] = digest(await readFile(new URL("../../" + file, import.meta.url)));
await writeFile(output, JSON.stringify({
    schemaVersion: 1,
    kind: "phoenix-client-rollout-gate",
    version: "2.0.102043",
    architecture: "arm64",
    originalExecutableSHA256: expected,
    gatePatchedExecutableSHA256: digest(patched),
    source: "Existing DiscordPhoenixPatcher patchPhoenixHost implementation",
    sourceFiles,
    patches,
    phoenixAccessVerified: false
}, null, 2) + "\n", { flag: "wx" });
console.log("Recorded " + patches.length + " pinned client rollout evaluator patches.");
