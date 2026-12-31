import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const file = join(import.meta.dirname, "../src/ios/wasm/ios_signing_bg.wasm");
const expected = readFileSync(file + ".sha256", "utf8").trim();
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
if (!/^[a-f0-9]{64}$/.test(expected)) throw new Error("Invalid signer asset checksum.");
if (!existsSync(file) || digest(readFileSync(file)) !== expected) {
    const bytes = gunzipSync(readFileSync(file + ".gz"), { maxOutputLength: 64 * 1024 * 1024 });
    if (digest(bytes) !== expected) throw new Error("The packaged iOS signer failed its checksum check.");
    writeFileSync(file, bytes);
}
