// SPDX-License-Identifier: GPL-3.0-or-later
import { parentPort, workerData } from "node:worker_threads";

import { loadRules } from "./rules.js";
import { Runtime, registry } from "./runtime.js";
import { parseEvent } from "./types.js";
import { record } from "./types.js";
import { parseComposer } from "./platform.js";
import { anonymiseUploads, silentMessage } from "./plugins/medium.js";

const runtime = new Runtime();
try {
    const rules = await loadRules(workerData.rulesPath, workerData.rulesSHA256);
    await runtime.start(registry(workerData.settings, rules), workerData.capabilities);
    parentPort!.on("message", async ({ id, op, event }) => {
        try {
            if (op === "prepare") {
                if (!record(event) || typeof event.silent !== "boolean") throw new Error("Invalid preparation");
                const snapshot = parseComposer(event.snapshot);
                const message = parseEvent(event.event);
                if (message.channelId !== snapshot.scope.channelId || (message.kind !== "replyInit" && message.content !== snapshot.content)) throw new Error("Composer/event mismatch");
                const result = await runtime.transform(message);
                if (result.cancel) { parentPort!.postMessage({ id, result: { result, uploads: snapshot.uploads, disableSilent: false } }); return; }
                if (message.kind === "preSend" && result.content !== undefined) result.content = silentMessage(workerData.settings, event.silent, result.content);
                const uploads = message.kind === "preSend" ? anonymiseUploads(workerData.settings, snapshot.uploads) : snapshot.uploads;
                parentPort!.postMessage({ id, result: { result, uploads, disableSilent: message.kind === "preSend" && event.silent && workerData.settings.plugins.SilentMessageToggle && workerData.settings.silentMessageToggle.autoDisable } });
            } else if (op === undefined || op === "transform") parentPort!.postMessage({ id, result: await runtime.transform(parseEvent(event)) });
            else throw new Error("Unsupported worker operation");
        } catch {
            parentPort!.postMessage({ id, error: "Plugin transformation failed" });
        }
    });
    parentPort!.postMessage({ ready: true });
} catch {
    parentPort!.postMessage({ error: "Plugin initialization failed" });
    process.exitCode = 1;
}
