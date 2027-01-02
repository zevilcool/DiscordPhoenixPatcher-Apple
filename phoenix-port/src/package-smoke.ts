// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startCompanion } from "./companion.js";

const directory = await mkdtemp(join(tmpdir(), "vcph-package-smoke-"));
const companion = await startCompanion(join(directory, "settings.json"));
try {
    const response = await fetch(companion.origin + "/api/preview", {
        method: "POST",
        headers: { Authorization: "Bearer " + companion.token },
        body: JSON.stringify({
            kind: "preSend",
            channelId: "package-test",
            content: "https://example.com/?gclid=x&keep=yes"
        })
    });
    const result = (await response.json()) as { result?: { content?: string }; nativeHooksVerified?: boolean };
    if (
        !response.ok ||
        result.result?.content !== "https://example.com/?keep=yes" ||
        result.nativeHooksVerified !== false
    )
        throw new Error("Packaged runtime preview failed");
    console.log("companion-smoke-ok");
} finally {
    await companion.close();
    await rm(directory, { recursive: true, force: true });
}
