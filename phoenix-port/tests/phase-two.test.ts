// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { startCompanion } from "../dist/companion.js";
import { textReplace } from "../dist/plugins/textReplace.js";
import { unindent } from "../dist/plugins/unindent.js";
import { importSettings } from "../dist/settings.js";
import { defaults, type TextRule } from "../dist/types.js";
import { upstream } from "./upstream.ts";

test("Unindent matches upstream for send/edit, tabs, empty and inline codeblocks", async () => {
    const original = upstream("unindent");
    const port = unindent();
    const fence = String.fromCharCode(96).repeat(3);
    for (const content of [
        "hello",
        fence + "inline" + fence,
        fence + "js\n    const a = 1;\n        nested();\n" + fence,
        fence + "\n\tfoo\n\t\tbar\n" + fence,
        fence + "\n\n" + fence,
        fence + "js\n  x" + fence,
        fence + "\n    a\n" + fence + " text " + fence + "\n  b\n" + fence
    ]) {
        const expected = { content };
        original.unindentMsg(expected);
        for (const kind of ["preSend", "preEdit"] as const)
            assert.equal(
                (await port.transform({ kind, channelId: "1", messageId: "2", content })).content,
                expected.content
            );
    }
});

test("TextReplace retains upstream ordering, flags, guards, captures and exempt channel", async () => {
    const rule = (find: string, replace: string, onlyIfIncludes = ""): TextRule => ({
        id: "test",
        find,
        replace,
        onlyIfIncludes
    });
    const cases = [
        { stringRules: [rule("brb", "be right back")], regexRules: [] },
        { stringRules: [rule("one", "two"), rule("two", "three")], regexRules: [] },
        { stringRules: [rule("one", "two", "guard"), rule("", "skip")], regexRules: [] },
        { stringRules: [rule("brb", "a\\nb")], regexRules: [rule("/hello/gi", "hi")] },
        { stringRules: [], regexRules: [rule("/(one)(two)/g", "$2-$1")] },
        { stringRules: [], regexRules: [rule("/hello/gig", "hi"), rule("[", "invalid")] }
    ];
    for (const settings of cases) {
        const original = upstream("textReplace", settings);
        const errors: string[] = [];
        const port = textReplace(settings, message => errors.push(message));
        for (const content of ["", "   ", "brb hello HELLO", "one two onetwo", "guard one", "  brb  "]) {
            for (const channelId of ["normal", "1102784112584040479"]) {
                const expected = { content };
                original.onBeforeMessageSend(channelId, expected);
                const result = await port.transform({ kind: "preSend", channelId, content });
                assert.equal(result.content ?? content, expected.content);
            }
        }
        assert.deepEqual(
            await port.transform({ kind: "preEdit", channelId: "normal", messageId: "2", content: "brb" }),
            {}
        );
    }
});

test("new plugins are opt in and replacement settings validate and import", () => {
    assert.equal(defaults().plugins.Unindent, false);
    assert.equal(defaults().plugins.TextReplace, false);
    const settings = importSettings({
        plugins: {
            TextReplace: {
                enabled: true,
                stringRules: [{ find: "brb", replace: "be right back", onlyIfIncludes: "" }],
                regexRules: []
            }
        }
    });
    assert.equal(settings.plugins.TextReplace, true);
    assert.equal(settings.textReplace.stringRules[0].find, "brb");
    assert.ok(settings.textReplace.stringRules[0].id);
    assert.throws(() => importSettings({ textReplace: { stringRules: [{}] } }), /fields/);
    assert.throws(() => importSettings({ textReplace: { stringRules: Array(201).fill({}) } }), /200/);
});

test("companion authenticates, rejects cross-origin access, saves and previews plugins", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vcph-companion-"));
    const companion = await startCompanion(join(dir, "settings.json"));
    const headers = { Authorization: "Bearer " + companion.token, "Content-Type": "application/json" };
    try {
        const page = await fetch(companion.origin);
        assert.equal(page.status, 200);
        assert.match(page.headers.get("content-security-policy")!, /frame-ancestors 'none'/);
        assert.ok(!(await page.text()).includes(companion.token));
        assert.equal((await fetch(companion.origin + "/api/state")).status, 401);
        assert.equal(
            (await fetch(companion.origin + "/api/state", { headers: { ...headers, Origin: "https://other.example" } }))
                .status,
            403
        );
        const state = await (await fetch(companion.origin + "/api/state", { headers })).json();
        assert.equal(state.nativeHooksVerified, false);
        state.settings.plugins.TextReplace = true;
        state.settings.textReplace.stringRules = [
            { find: "brb", replace: "be right back", onlyIfIncludes: "", id: "one" }
        ];
        state.settings.retained = { unsupported: { enabled: true } };
        const saved = await fetch(companion.origin + "/api/settings", {
            method: "PUT",
            headers,
            body: JSON.stringify(state.settings)
        });
        assert.equal(saved.status, 200);
        state.settings = (await saved.json()).settings;
        const response = await fetch(companion.origin + "/api/preview", {
            method: "POST",
            headers,
            body: JSON.stringify({
                kind: "preSend",
                channelId: "1",
                content: "brb https://example.com/?gclid=x&keep=yes"
            })
        });
        const preview = await response.json();
        assert.equal(preview.result.content, "be right back https://example.com/?keep=yes");
        assert.equal(preview.nativeHooksVerified, false);
        const exported = await (await fetch(companion.origin + "/api/state", { headers })).json();
        assert.deepEqual(exported.settings.retained, { unsupported: { enabled: true } });
        const bad = await fetch(companion.origin + "/api/settings", {
            method: "PUT",
            headers,
            body: JSON.stringify({ textReplace: { stringRules: [{}] } })
        });
        assert.equal(bad.status, 400);
        const unchanged = await (await fetch(companion.origin + "/api/state", { headers })).json();
        assert.equal(unchanged.settings.plugins.TextReplace, true);
        state.settings.textReplace.stringRules = [];
        state.settings.textReplace.regexRules = [{ find: "^(a+)+$", replace: "x", onlyIfIncludes: "", id: "stall" }];
        const stalledSettings = await fetch(companion.origin + "/api/settings", {
            method: "PUT",
            headers,
            body: JSON.stringify(state.settings)
        });
        state.settings = (await stalledSettings.json()).settings;
        const stalled = await fetch(companion.origin + "/api/preview", {
            method: "POST",
            headers,
            body: JSON.stringify({ kind: "preSend", channelId: "1", content: "a".repeat(40) + "!" })
        });
        assert.equal(stalled.status, 400);
        assert.match((await stalled.json()).error, /deadline|draft/);
        state.settings.textReplace.regexRules = [];
        await fetch(companion.origin + "/api/settings", {
            method: "PUT",
            headers,
            body: JSON.stringify(state.settings)
        });
        const recovered = await fetch(companion.origin + "/api/preview", {
            method: "POST",
            headers,
            body: JSON.stringify({ kind: "preSend", channelId: "1", content: "retry" })
        });
        assert.equal((await recovered.json()).result.content, "retry");
    } finally {
        await companion.close();
        await rm(dir, { recursive: true, force: true });
    }
});
