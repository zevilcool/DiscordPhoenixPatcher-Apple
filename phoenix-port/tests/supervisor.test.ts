// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";

import { Supervisor } from "../dist/supervisor.js";

test("external supervisor terminates a plugin that blocks its event loop", async () => {
    const supervisor = new Supervisor({}, new URL("./stalled-worker.mjs", import.meta.url));
    try {
        await supervisor.start();
        const start = performance.now();
        await assert.rejects(
            supervisor.transform({ kind: "preSend", channelId: "1", content: "draft" }),
            /draft must be retained/
        );
        assert.ok(performance.now() - start < 2000, "worker must not block the supervising event loop");
        assert.equal(supervisor.ready, false);
        await assert.rejects(
            supervisor.transform({ kind: "preSend", channelId: "1", content: "draft" }),
            /unavailable/
        );
    } finally {
        supervisor.fail();
    }
});
