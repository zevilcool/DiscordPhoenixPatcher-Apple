import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import "./prepare.ts";

const cwd = import.meta.dirname;
const options = { cwd, stdio: "inherit" } as const;
const target = "wasm32-unknown-unknown";
execFileSync("cargo", ["build", "--locked", "--release", "--target", target], options);
execFileSync(
    "wasm-bindgen",
    ["--target", "web", "--out-dir", "target/web", `target/${target}/release/ios_signing.wasm`],
    options
);
const output = join(cwd, "../src/ios/wasm");
mkdirSync(output, { recursive: true });
for (const file of ["ios_signing.js", "ios_signing.d.ts", "ios_signing_bg.wasm"]) {
    copyFileSync(join(cwd, "target/web", file), join(output, file));
}
const file = join(output, "ios_signing_bg.wasm");
const bytes = readFileSync(file);
writeFileSync(file + ".gz", gzipSync(bytes, { level: 9 }));
writeFileSync(file + ".sha256", createHash("sha256").update(bytes).digest("hex") + "\n");
copyFileSync(join(cwd, "target/zsign/LICENSE"), join(cwd, "LICENSE.zsign"));
