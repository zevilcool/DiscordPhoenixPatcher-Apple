// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppKitHost } from "./appkit-host.js";

const directory = await mkdtemp(join(tmpdir(), "vp-draft-smoke-"));
const host = new AppKitHost(join(directory, "settings.json"));
try {
    const session = "standalone-runtime-smoke";
    await host.request({ version: 1, id: "hello", session, op: "hello" });
    const value = await host.request({ version: 1, id: "transform", session, op: "transformDraft", content: "https://example.com/?utm_source=test&keep=1" });
    if (!("content" in value) || value.content !== "https://example.com/?keep=1") throw new Error("Draft host smoke failed");
    process.stdout.write("appkit-host-smoke-ok\n");
} finally { host.close(); await rm(directory, { recursive: true, force: true }); }
