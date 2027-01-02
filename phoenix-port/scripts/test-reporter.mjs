// SPDX-License-Identifier: GPL-3.0-or-later
import { basename } from "node:path";

// Keep synthetic message bodies, credentials and private socket paths out of reports.
export default async function* reporter(events) {
    for await (const { type, data } of events) {
        if (type === "test:pass" || type === "test:fail") {
            yield JSON.stringify({
                type: "test", file: data.file ? basename(data.file) : null, name: data.name,
                status: data.skip ? "skipped" : data.todo ? "todo" : type === "test:pass" ? "passed" : "failed",
                durationMs: data.details?.duration_ms ?? 0,
                errorCode: data.details?.error?.code ?? null
            }) + "\n";
        } else if (type === "test:summary" && !data.file) {
            yield JSON.stringify({ type: "summary", counts: data.counts, success: data.success, durationMs: data.duration_ms }) + "\n";
        }
    }
}
