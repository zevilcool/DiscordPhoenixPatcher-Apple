// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { Runtime } from "../dist/runtime.js";
import { importSettings, saveSettings, loadSettings } from "../dist/settings.js";
import { defaults, parseEvent, type Plugin } from "../dist/types.js";

const event = { kind: "preSend" as const, channelId: "1", content: "draft" };

test("lifecycle awaits asynchronous initialization and orders dependencies", async () => {
    const runtime = new Runtime();
    const calls: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(r => {
        release = r;
    });
    const first: Plugin = {
        name: "ClearURLs",
        capabilities: ["preSend"],
        async start() {
            await gate;
            calls.push("start");
        },
        stop() {
            calls.push("stop");
        },
        transform() {
            return { content: "first" };
        }
    };
    const second: Plugin = {
        name: "SendTimestamps",
        dependencies: ["ClearURLs"],
        capabilities: ["preSend"],
        transform(e) {
            return { content: "content" in e ? e.content + " second" : "" };
        }
    };
    const starting = runtime.start([second, first], ["preSend"]);
    await assert.rejects(runtime.transform(event), /not ready/);
    release();
    await starting;
    assert.deepEqual(await runtime.transform(event), { content: "first second" });
    assert.equal(event.content, "draft");
    await runtime.stop();
    assert.deepEqual(calls, ["start", "stop"]);
});

test("missing capability, missing dependency, cancellation and initialization failure", async () => {
    const plugin: Plugin = {
        name: "ClearURLs",
        capabilities: ["preSend"],
        transform() {
            return { cancel: true };
        }
    };
    await assert.rejects(new Runtime().start([plugin], []), /capabilities/);
    await assert.rejects(
        new Runtime().start([{ ...plugin, dependencies: ["SendTimestamps"] }], ["preSend"]),
        /dependencies/
    );
    const runtime = new Runtime();
    await runtime.start([plugin], ["preSend"]);
    assert.deepEqual(await runtime.transform(event), { cancel: true });
    await runtime.stop();
    let stopped = false;
    await assert.rejects(
        new Runtime().start(
            [
                {
                    ...plugin,
                    start() {
                        throw new Error("failure");
                    },
                    stop() {
                        stopped = true;
                    }
                }
            ],
            ["preSend"]
        )
    );
    assert.equal(stopped, true);
});

test("strict event validation and copied fields", () => {
    assert.throws(() => parseEvent({ ...event, kind: "preEdit" }), /message ID/);
    assert.throws(() => parseEvent({ ...event, content: "x".repeat(50000) }), /content/);
    assert.throws(() => parseEvent({ ...event, kind: "unknown" }));
    assert.deepEqual(parseEvent({ ...event, nativePointer: 123 }), event);
});

test("settings import retains unsupported data without enabling it and round trips", async () => {
    const input = {
        plugins: {
            ClearURLs: { enabled: false },
            Unsupported: { enabled: true, data: "keep" },
            NoReplyMention: { userList: "123", inverseShiftReply: true }
        }
    };
    const settings = importSettings(input);
    assert.equal(settings.plugins.ClearURLs, false);
    assert.equal("Unsupported" in settings.plugins, false);
    assert.equal(settings.noReplyMention.userList, "123");
    assert.equal(settings.noReplyMention.inverseShiftReply, true);
    assert.deepEqual(settings.retained, input);
    const dir = await mkdtemp(join(tmpdir(), "vcph-settings-"));
    try {
        const path = join(dir, "settings.json");
        assert.deepEqual(await loadSettings(path), defaults());
        const saved = await saveSettings(path, settings);
        assert.deepEqual(await loadSettings(path), saved);
        assert.equal(saved.revision, 1);
        assert.match(await readFile(path, "utf8"), /Unsupported/);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
