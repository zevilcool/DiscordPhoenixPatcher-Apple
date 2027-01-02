// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { anonymiseUploads, characterCounter, silentMessage, suppressTyping } from "../dist/plugins/medium.js";
import { HARNESS_CAPABILITIES, Resources, SnapshotStore, parseComposer, type ComposerSnapshot } from "../dist/platform.js";
import { Contributions, Commands } from "../dist/contributions.js";
import { MediumSession } from "../dist/session.js";
import { Supervisor } from "../dist/supervisor.js";
import { defaults } from "../dist/types.js";
import { upstream } from "./upstream.ts";

const fixture = (generation = "test", settingsRevision = 0): ComposerSnapshot => ({
    scope: { generation, accountId: "a", windowId: "w", channelId: "c", draftId: "d", revision: 0, settingsRevision },
    content: "hello", selectedText: "", focused: true, maxLength: 2000, uploads: []
});
const options = () => { const settings = defaults(); for (const key of ["SilentTyping", "SilentMessageToggle", "AnonymiseFileNames", "CharacterCounter"] as const) settings.plugins[key] = true; return settings; };
async function engine() {
    const settings = options();
    const manifest = JSON.parse(readFileSync(new URL("../build-manifest.json", import.meta.url), "utf8"));
    const worker = new Supervisor({ workerData: { settings, capabilities: ["preSend", "preEdit", "replyInit", "memberSnapshot"], rulesPath: fileURLToPath(new URL("../data/rules.json", import.meta.url)), rulesSHA256: manifest.rulesSHA256 } });
    await worker.start();
    return { settings, worker, session: new MediumSession("a", settings, worker, HARNESS_CAPABILITIES) };
}

test("SilentTyping matches upstream disabled, enabled and substring exception behavior", async () => {
    const settings = options();
    for (const enabled of [true, false]) for (const exceptions of ["", "123,456"]) for (const channel of ["123", "12", "other"]) {
        settings.silentTyping.isEnabled = enabled;
        settings.silentTyping.showTypingIn = exceptions;
        const dispatched: unknown[] = [];
        const original = upstream("silentTyping", settings.silentTyping, [], { common: { FluxDispatcher: { dispatch: (event: unknown) => dispatched.push(event) } } });
        await original.startTyping(channel);
        assert.equal(suppressTyping(settings, channel), dispatched.length === 0);
    }
});

test("SilentMessageToggle matches the original effect listener and avoids duplicate prefixes", () => {
    const settings = options();
    for (const enabled of [false, true]) for (const autoDisable of [false, true]) for (const content of ["hello", "@silent hello", "", "@silent"]) {
        settings.silentMessageToggle.autoDisable = autoDisable;
        let listener: any;
        const stateChanges: boolean[] = [];
        const original = upstream("silentMessageToggle", settings.silentMessageToggle, [], {
            common: { useState: () => [enabled, (v: boolean) => stateChanges.push(v)], useEffect: (fn: () => void) => fn() },
            messageEvents: { addMessagePreSendListener: (fn: unknown) => { listener = fn; } }
        });
        original.chatBarButton.render({ isMainChat: true });
        const message = { content };
        listener("c", message);
        assert.equal(silentMessage(settings, enabled, content), message.content);
        assert.deepEqual(stateChanges, enabled && autoDisable ? [false] : []);
    }
});

test("AnonymiseFileNames matches upstream modes, extensions and metadata-only mutation", () => {
    const settings = options();
    const fixedMath = Object.create(Math);
    fixedMath.random = () => 0.25;
    class FixedDate extends Date { static now() { return 1700000000000; } }
    for (const method of [0, 1, 2] as const) for (const filename of ["image.png", "archive.tar.gz", "no-extension", ".dotfile", "photo.JPG"]) {
        settings.anonymiseFileNames.method = method;
        const original = upstream("anonymiseFileNames", settings.anonymiseFileNames, [], { globals: { Math: fixedMath, Date: FixedDate } });
        const upload = { filename };
        original.anonymise(upload);
        const input = [{ id: "u", filename }];
        const result = anonymiseUploads(settings, input, () => 0.25, FixedDate.now);
        assert.equal(result[0].filename, upload.filename);
        assert.equal(input[0].filename, filename);
        assert.equal(result[0].id, "u");
        assert.equal(anonymiseUploads(settings, [{ ...input[0], anonymise: false }])[0].filename, filename);
    }
});

test("CharacterCounter matches upstream UTF-16 lengths, selection, limits and color thresholds", () => {
    const settings = options();
    for (const text of ["", "👋", "x".repeat(50), "x".repeat(75), "x".repeat(90), "x".repeat(110)]) for (const focused of [true, false]) for (const colorEffects of [true, false]) {
        const snapshot = { ...fixture(), content: text, selectedText: text.slice(0, 2), focused, maxLength: 100 };
        settings.characterCounter.colorEffects = colorEffects;
        const original = upstream("characterCounter", settings.characterCounter, [], { common: { useState: () => [snapshot.selectedText.length, () => {}] } });
        const rendered = original.renderCharCounter({ text, editorRef: { current: { state: { focused }, props: { maxCharacterCount: 100 } } } });
        const result = characterCounter(settings, snapshot);
        if (!text) assert.equal(result, rendered);
        else {
            assert.equal("var(--" + result!.color + ")", rendered.props.style.color);
            assert.equal(result!.count, text.length);
            assert.equal(result!.selected ?? 0, focused ? snapshot.selectedText.length : 0);
        }
    }
});

test("snapshot validation strips pointers and rejects duplicate uploads or malformed scopes", () => {
    const value = fixture();
    assert.deepEqual(parseComposer({ ...value, nativePointer: 42 }), value);
    assert.throws(() => parseComposer({ ...value, scope: { ...value.scope, revision: -1 } }), /revision/);
    assert.throws(() => parseComposer({ ...value, selectedText: "longer than draft" }), /snapshot/);
    assert.throws(() => parseComposer({ ...value, uploads: [{ id: "x", filename: "a" }, { id: "x", filename: "b" }] }), /upload/);
});

test("plugin resources release UI, commands and subscriptions in reverse awaited order", async () => {
    const resources = new Resources();
    const calls: number[] = [];
    const views = new Contributions();
    const commands = new Commands();
    const store = new SnapshotStore();
    store.reset("g", "a");
    let notified = 0;
    views.register("SilentTyping", "button", "chatBar", () => ({ kind: "button", label: "Test", icon: "test", action: "test" }), resources);
    commands.register({ name: "test", description: "test", execute: () => ({ feedback: "local only" }) }, resources);
    store.subscribe("messages", () => { notified++; }, resources);
    resources.add(() => { calls.push(1); });
    resources.add(async () => { await Promise.resolve(); calls.push(2); });
    const input = { content: "copy" };
    store.publish("g", "a", "messages", "m", 1, input);
    input.content = "changed";
    const copy = store.read<typeof input>("messages", "m")!;
    copy.content = "changed again";
    assert.equal(store.read<typeof input>("messages", "m")!.content, "copy");
    assert.equal(store.publish("g", "a", "messages", "m", 0, {}), false);
    assert.throws(() => store.publish("old", "a", "messages", "m", 2, {}), /Stale/);
    await resources.close();
    await resources.close();
    assert.deepEqual(calls, [2, 1]);
    assert.deepEqual(views.render(fixture()), []);
    assert.deepEqual(commands.complete(""), []);
    store.publish("g", "a", "messages", "m", 2, {});
    assert.equal(notified, 1);
});

test("real worker preparation consumes a one-shot toggle only after matching committed acknowledgement", async () => {
    const { session, worker } = await engine();
    try {
        const snapshot = fixture(session.generation);
        snapshot.content = "https://example.com/?utm_source=test&keep=yes";
        snapshot.uploads = [{ id: "u", filename: "photo.png" }];
        session.publish(snapshot);
        session.action(snapshot.scope, "SilentMessageToggle/toggle");
        const event = { kind: "preSend", channelId: "c", content: snapshot.content };
        const retained = await session.prepare(snapshot.scope, event);
        assert.ok(retained.token);
        assert.equal(retained.result.content, "@silent https://example.com/?keep=yes");
        assert.notEqual(retained.uploads[0].filename, "photo.png");
        session.finish(retained.token, snapshot.scope, "retained");
        const committed = await session.prepare(snapshot.scope, event);
        assert.ok(committed.token);
        session.finish(committed.token, snapshot.scope, "committed");
        assert.throws(() => session.finish(committed.token, snapshot.scope, "committed"), /expired/);
        const next = await session.prepare(snapshot.scope, event);
        assert.ok(next.token);
        assert.equal(next.result.content, "https://example.com/?keep=yes");
    } finally { await session.close(); worker.fail(); }
});

test("draft edits, settings changes, channel changes and expiry invalidate pending results", async () => {
    const { session, worker, settings } = await engine();
    try {
        let snapshot = fixture(session.generation);
        session.publish(snapshot);
        const prepared = await session.prepare(snapshot.scope, { kind: "preSend", channelId: "c", content: "hello" });
        assert.ok(prepared.token);
        assert.throws(() => session.publish({ ...snapshot, content: "edited" }), /revision/);
        snapshot = { ...snapshot, scope: { ...snapshot.scope, revision: 1 }, content: "edited" };
        session.publish(snapshot);
        assert.throws(() => session.finish(prepared.token, prepared.scope, "committed"), /expired/);
        session.action(snapshot.scope, "SilentMessageToggle/toggle");
        snapshot = { ...snapshot, scope: { ...snapshot.scope, channelId: "other", draftId: "other-draft" } };
        const state = session.publish(snapshot);
        const toggle = state.views.find(c => c.plugin === "SilentMessageToggle")!.view;
        assert.ok("active" in toggle && toggle.active === false);
        const expiring = await session.prepare(snapshot.scope, { kind: "preSend", channelId: "other", content: "edited" });
        assert.ok(expiring.token);
        await delay(120);
        assert.throws(() => session.finish(expiring.token, snapshot.scope, "committed"), /expired/);
        await session.replaceSettings({ ...settings, revision: 1 });
        assert.throws(() => session.publish(snapshot), /settings/);
        assert.throws(() => session.state(snapshot.scope), /Stale/);
    } finally { await session.close(); worker.fail(); }
});

test("local commands are consumed before transforms and missing capabilities do not create controls", async () => {
    const { session, worker, settings } = await engine();
    try {
        const snapshot = { ...fixture(session.generation), content: "/silenttype false" };
        session.publish(snapshot);
        const result = await session.prepare(snapshot.scope, { kind: "preSend", channelId: "c", content: snapshot.content });
        assert.ok(result.cancelled && "localCommand" in result);
        assert.equal(session.state(snapshot.scope).typing.suppress, false);
        const limited = new MediumSession("a", settings, worker, []);
        try {
            const value = fixture(limited.generation);
            assert.deepEqual(limited.publish(value).views, []);
            assert.throws(() => limited.action(value.scope, "SilentMessageToggle/toggle"), /unavailable/);
            await assert.rejects(limited.prepare(value.scope, { kind: "preSend", channelId: "c", content: "hello" }), /capability/);
        } finally { await limited.close(); }
    } finally { await session.close(); worker.fail(); }
});
