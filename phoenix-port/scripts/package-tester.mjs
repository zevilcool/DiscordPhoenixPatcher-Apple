// SPDX-License-Identifier: GPL-3.0-or-later
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const target = process.argv[2] && resolve(process.argv[2]);
if (!target || process.argv.length !== 3 || !target.endsWith(".zip")) throw new Error("Usage: node scripts/package-tester.mjs NEW_OUTPUT.zip");
try { await lstat(target); throw new Error("Output already exists"); } catch (error) { if (error.code !== "ENOENT") throw error; }
await mkdir(dirname(target), { recursive: true });
const staging = await mkdtemp(join(tmpdir(), "vp-tester-package-"));
try {
    const destination = join(staging, "phoenix-port");
    await mkdir(destination);
    const files = ["src", "scripts", "tests", "data", "native", "companion", "vendor", "LICENSE", "NOTICE", "README.md", "DIRECT-LOADER.md", "Install-Direct-Loader.command", "MAC-BUILD.md", "MAC-TEST-RESULTS-0.0.7.md", "MAC-TEST-RESULTS-0.0.9.md", "MAC-TEST-RESULTS-0.0.10.md", "TEST-ALL.md", "Test-All.command", "package.json", "pnpm-lock.yaml", "tsconfig.json", "tsconfig.tests.json", "provenance.json", ".gitignore"];
    for (const file of files) await cp(join(root, file), join(destination, file), { recursive: true, filter: path => !path.split("/").includes("__pycache__") });
    const typesPath = await realpath(dirname(require.resolve("@types/node/package.json")));
    const typesRequire = createRequire(join(typesPath, "package.json"));
    const dependencies = {};
    for (const [name, path] of [
        ["typescript", dirname(require.resolve("typescript/package.json"))],
        ["@types/node", typesPath],
        ["undici-types", dirname(typesRequire.resolve("undici-types/package.json"))]
    ]) {
        await cp(await realpath(path), join(destination, "node_modules", name), { recursive: true, dereference: true });
        dependencies[name] = JSON.parse(await readFile(join(path, "package.json"), "utf8")).version;
    }
    for (const file of ["Test-All.command", "Install-Direct-Loader.command", "scripts/test-all-mac.sh"]) await chmod(join(destination, file), 0o755);
    const hashes = {};
    async function walk(path = "") {
        for (const entry of (await readdir(join(destination, path), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
            const file = join(path, entry.name);
            if (entry.isDirectory()) await walk(file);
            else if (entry.isFile()) hashes[file] = createHash("sha256").update(await readFile(join(destination, file))).digest("hex");
            else throw new Error("Tester package must not contain symlinks or special files: " + file);
        }
    }
    await walk();
    await writeFile(join(destination, "TESTER-MANIFEST.json"), JSON.stringify({ schemaVersion: 1, dependencies, nativeHooksVerified: false, verifiedPhoenixPlugins: 0, files: hashes }, null, 2) + "\n");
    await promisify(execFile)("python3", [join(root, "scripts/zip-directory.py"), staging, target], { timeout: 120_000 });
    const hash = createHash("sha256").update(await readFile(target)).digest("hex");
    await writeFile(target + ".sha256", hash + "  " + target.split("/").at(-1) + "\n");
    console.log(target);
    console.log(hash);
} finally { await rm(staging, { recursive: true, force: true }); }
