// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { AppKitHost } from "../dist/appkit-host.js";

test("the draft host runs the real three-plugin pipeline and persists only supported toggles", async () => {
    const directory = await mkdtemp(join(tmpdir(), "vp-appkit-test-"));
    const host = new AppKitHost(join(directory, "settings.json"));
    const session = "appkit-unit-session"; let next = 0;
    const request = (op: string, fields = {}) => host.request({ version: 1, id: String(++next), session, op, ...fields });
    try {
        const hello = await request("hello");
        assert.equal("mode" in hello && hello.mode, "appkit-plain-draft");
        assert.equal("nativeHooksVerified" in hello && hello.nativeHooksVerified, false);
        assert.deepEqual("plugins" in hello && Object.keys(hello.plugins ?? {}), ["ClearURLs", "SendTimestamps", "Unindent"]);
        assert.deepEqual(await request("transformDraft", { content: "https://example.com/?utm_source=test&keep=1" }), { content: "https://example.com/?keep=1" });
        assert.match((await request("transformDraft", { content: "Meet at `23:59`" }) as { content: string }).content, /^Meet at <t:[0-9]+:t>$/);
        const timestamp = "Meet at <t:1798934340:t>";
        assert.deepEqual(await request("transformDraft", { content: timestamp }), { content: timestamp });
        await request("settings", { plugins: { ClearURLs: false, SendTimestamps: false, Unindent: true } });
        const content = "```js\n    one\n    two\n```";
        assert.deepEqual(await request("transformDraft", { content }), { content: "```js\none\ntwo\n```" });
        const untouched = "https://example.com/?utm_source=test";
        assert.deepEqual(await request("transformDraft", { content: untouched }), { content: untouched });
        await assert.rejects(request("settings", { plugins: { NoReplyMention: true } }), /settings/);
        await assert.rejects(host.request({ version: 1, id: "1", session, op: "status" }), /protocol/);
        await assert.rejects(host.request({ version: 1, id: "new-session", session: "another-session-id", op: "status" }), /session/);
        for (const value of ["<@123>", "email@example.com", "x".repeat(16385), "\u0000", ""])
            await assert.rejects(request("transformDraft", { content: value }), /draft/);
        assert.deepEqual("plugins" in (await request("status")) && (await request("status") as { plugins: object }).plugins, { ClearURLs: false, SendTimestamps: false, Unindent: true });
    } finally { host.close(); await rm(directory, { recursive: true, force: true }); }
});

test("the installed stdio entrypoint works without JIT and returns private bounded errors", async () => {
    const directory = await mkdtemp(join(tmpdir(), "vp-stdio-test-"));
    const entry = join(directory, "host-alias.js");
    await symlink(new URL("../dist/appkit-host.js", import.meta.url), entry);
    const child = spawn(process.execPath, ["--jitless", entry, join(directory, "settings.json")], { stdio: ["pipe", "pipe", "pipe"] });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const session = "appkit-stdio-session";
    async function request(id: string, op: string, fields = {}) {
        child.stdin.write(JSON.stringify({ version: 1, id, session, op, ...fields }) + "\n");
        const response = await lines.next(); assert.equal(response.done, false);
        return JSON.parse(response.value!);
    }
    try {
        assert.equal((await request("hello", "hello")).ok, true);
        const response = await request("clean", "transformDraft", { content: "https://example.com/?fbclid=remove&keep=1" });
        assert.equal(response.result.content, "https://example.com/?keep=1");
        const rejected = await request("reject", "transformDraft", { content: "private@example.com" });
        assert.equal(rejected.ok, false); assert.equal(rejected.preserveDraft, true);
        assert.ok(!JSON.stringify(rejected).includes("private@example.com"));
    } finally { child.stdin.end(); child.kill(); await rm(directory, { recursive: true, force: true }); }
});
