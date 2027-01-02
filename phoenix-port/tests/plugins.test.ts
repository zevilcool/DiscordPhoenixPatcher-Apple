// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { clearURLs } from "../dist/plugins/clearURLs.js";
import { noReplyMention } from "../dist/plugins/noReplyMention.js";
import { sendTimestamps } from "../dist/plugins/sendTimestamps.js";
import { compileRules, loadRules } from "../dist/rules.js";
import { defaults } from "../dist/types.js";
import { upstream } from "./upstream.ts";

const data = JSON.parse(await readFile(new URL("../data/rules.json", import.meta.url), "utf8"));

test("vendored Vencord files match recorded upstream hashes", async () => {
    const provenance = JSON.parse(await readFile(new URL("../provenance.json", import.meta.url), "utf8"));
    for (const [path, hash] of Object.entries(provenance.vencord.files)) {
        const name = path.split("/")[2];
        const extension = path.endsWith("tsx") ? "tsx" : "ts";
        const source = await readFile(new URL("../vendor/vencord/" + name + "." + extension + ".txt", import.meta.url));
        assert.equal(createHash("sha256").update(source).digest("hex"), hash);
    }
});

test("ClearURLs matches upstream across send/edit and URL edge cases", async () => {
    const rules = compileRules(data);
    const original = upstream("clearURLs");
    original.rules = rules;
    const port = clearURLs(rules);
    for (const content of [
        "https://example.com/?utm_source=chat&keep=yes",
        "hello <https://example.com/?fbclid=123&keep=yes> world",
        "https://example.com/?gclid=1&gclid=2&keep=encoded%20value#hash",
        "https://example.com/no-query.",
        "https://example.com/?q=hello&utm_medium=link, https://other.com/?mc_eid=a",
        "https://%bad/?utm_source=chat",
        "ordinary message",
        "https://example.com/?KEEP=1&UTM_SOURCE=x",
        "[label](https://example.com/?dclid=abc&value=1)"
    ]) {
        for (const kind of ["preSend", "preEdit"] as const) {
            const expected = { content };
            original.cleanMessage(expected);
            const result = await port.transform({ kind, channelId: "channel", messageId: "message", content });
            assert.equal(result.content, expected.content, kind + ": " + content);
        }
    }
});

test("ClearURLs retains upstream exceptions and raw-rule behavior", async () => {
    const rules = compileRules({
        providers: {
            example: {
                urlPattern: "example",
                rules: ["track"],
                exceptions: ["/keep"],
                rawRules: ["#tracking"]
            }
        }
    });
    const original = upstream("clearURLs");
    original.rules = rules;
    for (const content of ["https://example.com/keep?track=yes", "https://example.com/?q=1&track=yes#tracking"]) {
        const expected = { content };
        original.cleanMessage(expected);
        assert.equal(
            (await clearURLs(rules).transform({ kind: "preSend", channelId: "1", content })).content,
            expected.content
        );
    }
});

test("NoReplyMention matches all upstream list, role and Shift combinations", async () => {
    for (const listed of [false, true])
        for (const byRole of [false, true])
            for (const shouldPingListed of [false, true])
                for (const inverseShiftReply of [false, true])
                    for (const shift of [false, true]) {
                        const settings = {
                            userList: listed && !byRole ? "123,456" : "",
                            roleList: listed && byRole ? "role" : "",
                            shouldPingListed,
                            inverseShiftReply
                        };
                        const original = upstream("noReplyMention", settings, ["role"]);
                        const result = await noReplyMention(settings).transform({
                            kind: "replyInit",
                            channelId: "1",
                            authorId: "123",
                            guildId: "guild",
                            roles: ["role"],
                            shift,
                            manualOverride: false,
                            shouldMention: true
                        });
                        assert.equal(
                            result.shouldMention,
                            original.shouldMention({ author: { id: "123" }, channel_id: "1" }, shift)
                        );
                    }
});

test("reply initialization preserves a manual mention override", async () => {
    assert.deepEqual(
        await noReplyMention(defaults().noReplyMention).transform({
            kind: "replyInit",
            channelId: "1",
            authorId: "123",
            shift: true,
            manualOverride: true,
            shouldMention: false
        }),
        {}
    );
});

test("SendTimestamps matches upstream shortcuts including invalid times", async () => {
    const settings = { replaceMessageContents: true };
    const original = upstream("sendTimestamps", settings);
    for (const time of ["12:00", "3:51", "17:59", "24:00", "12:00 AM", "0:13PM", "99:99", "1:23pm"]) {
        const content = "meet at " + String.fromCharCode(96) + time + String.fromCharCode(96);
        const expected = { content };
        original.onBeforeMessageSend("1", expected);
        assert.equal(
            (await sendTimestamps(settings).transform({ kind: "preSend", channelId: "1", content })).content,
            expected.content
        );
    }
    assert.deepEqual(
        await sendTimestamps(settings).transform({ kind: "preEdit", channelId: "1", messageId: "2", content: "hello" }),
        {}
    );
    assert.deepEqual(
        await sendTimestamps({ replaceMessageContents: false }).transform({
            kind: "preSend",
            channelId: "1",
            content: "hello"
        }),
        {}
    );
});

test("rule validation rejects malformed patterns and bad checksums", async () => {
    assert.throws(() => compileRules({ providers: {} }));
    assert.throws(() => compileRules({ providers: { bad: { urlPattern: "[" } } }));
    assert.throws(() => compileRules({ providers: { bad: { urlPattern: "x", rules: [5] } } }));
    await assert.rejects(
        loadRules(fileURLToPath(new URL("../data/rules.json", import.meta.url)), "0".repeat(64)),
        /checksum/
    );
});
