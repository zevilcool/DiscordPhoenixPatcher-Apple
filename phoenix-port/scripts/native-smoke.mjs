// SPDX-License-Identifier: GPL-3.0-or-later
import { execFile } from "node:child_process";
import { mkdtemp, rm, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { startHost } from "../dist/host.js";

if (process.platform !== "darwin" || process.arch !== "arm64")
    throw new Error("Native gate requires Apple silicon macOS");
const [probe, signingPath, reportPath = fileURLToPath(new URL("../build/native-gate.probe.json", import.meta.url))] = process.argv.slice(2);
if (!probe || !signingPath) throw new Error("Missing compiled bridge probe or signing evidence");
const signing = JSON.parse(await readFile(signingPath, "utf8"));
if (signing.signaturesVerified !== true) throw new Error("Native harness signatures were not verified");
const directory = await mkdtemp(join(tmpdir(), "vcph-native-gate-"));
const execute = promisify(execFile);
const evidence = [];
try {
    for (const harness of [false, true]) {
        const host = await startHost(join(directory, "settings.json"), harness);
        try {
            const { stdout } = await execute(probe, [host.descriptor, harness ? "--harness" : "--probe"], {
                timeout: 10_000
            });
            const response = JSON.parse(stdout);
            if (harness && (!response.ok || response.result?.content !== "https://example.com/?keep=yes"))
                throw new Error("Signed native bridge transformation failed");
            if (
                !harness &&
                (response.ready !== false ||
                    response.nativeHooksVerified !== false ||
                    response.capabilities?.length !== 0)
            )
                throw new Error("Unverified native mode incorrectly claims support");
            evidence.push({ mode: harness ? "harness" : "unverified-native", passed: true, response });
        } finally {
            await host.close();
        }
    }
    const report = {
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        os: process.platform,
        arch: process.arch,
        runtimeVersion: process.version,
        ...signing,
        signedDylibLoadedInOwnHarness: true,
        evidence,
        phoenixLoaderVerified: false,
        nativeHooksVerified: false,
        remaining:
            "Load a correctly signed bridge in an authorized Phoenix copy and prove real native hooks and draft ownership."
    };
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(
        reportPath,
        JSON.stringify(report, null, 4) + "\n"
    );
    console.log(JSON.stringify({ signedDylibLoadedInOwnHarness: true, nativeHooksVerified: false, reportWritten: true }));
} finally {
    await rm(directory, { recursive: true, force: true });
}
