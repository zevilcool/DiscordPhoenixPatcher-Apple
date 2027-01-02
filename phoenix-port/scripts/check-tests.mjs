// SPDX-License-Identifier: GPL-3.0-or-later
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const result = spawnSync(
    process.execPath,
    [
        createRequire(import.meta.url).resolve("typescript/bin/tsc"),
        "-p",
        fileURLToPath(new URL("../tsconfig.tests.json", import.meta.url))
    ],
    { stdio: "inherit" }
);
process.exitCode = result.status ?? 1;
