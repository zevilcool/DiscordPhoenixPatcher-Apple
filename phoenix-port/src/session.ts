// SPDX-License-Identifier: GPL-3.0-or-later
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

import { Commands, Contributions } from "./contributions.js";
import { parseComposer, parseScope, sameScope, Resources, SnapshotStore, STORE_TABLES, type StoreTable, type ComposerSnapshot, type DraftScope, type MediumCapability, type UploadSnapshot } from "./platform.js";
import { characterCounter, suppressTyping } from "./plugins/medium.js";
import type { Supervisor } from "./supervisor.js";
import { DEADLINE_MS, parseEvent, record, type Event, type Result, type Settings } from "./types.js";

interface Prepared { result: Result; uploads: UploadSnapshot[]; disableSilent: boolean }
interface Pending { scope: DraftScope; expires: number; disableSilent: boolean; timer: NodeJS.Timeout }

export class MediumSession {
    readonly generation = randomUUID();
    readonly stores = new SnapshotStore();
    readonly contributions = new Contributions();
    readonly commands = new Commands();
    private resources = new Resources();
    private snapshots = new Map<string, ComposerSnapshot>();
    private silent = new Map<string, boolean>();
    private pending = new Map<string, Pending>();
    private closed = false;
    private epoch = 0;
    private settings: Settings;
    constructor(private accountId: string, settings: Settings, private worker: Supervisor, private capabilities: readonly MediumCapability[]) {
        if (!accountId || accountId.length > 128) throw new Error("Account identity required");
        this.settings = structuredClone(settings);
        this.stores.reset(this.generation, accountId);
        this.register();
    }
    private has(...caps: MediumCapability[]) { return caps.every(c => this.capabilities.includes(c)); }
    private register() {
        const options = this.settings;
        if (options.plugins.CharacterCounter && this.has("composition", "selection"))
            this.contributions.register("CharacterCounter", "counter", "composerFooter", snapshot => characterCounter(this.settings, snapshot), this.resources);
        if (options.plugins.SilentTyping && this.has("composition", "typingControl")) {
            if (this.has("chatButtons")) this.contributions.register("SilentTyping", "toggle", "chatBar", () => this.settings.silentTyping.showIcon ? { kind: "button", label: this.settings.silentTyping.isEnabled ? "Disable Silent Typing" : "Enable Silent Typing", icon: "silent-typing", active: this.settings.silentTyping.isEnabled, action: "SilentTyping/toggle" } : null, this.resources);
            if (this.has("contextMenus")) this.contributions.register("SilentTyping", "menu", "composerMenu", () => this.settings.silentTyping.contextMenu ? { kind: "menuItem", label: "Enable Silent Typing", checked: this.settings.silentTyping.isEnabled, action: "SilentTyping/toggle" } : null, this.resources);
            if (this.has("commands")) this.commands.register({ name: "silenttype", description: "Toggle whether you're hiding that you're typing or not.", execute: (args, scope) => {
                this.current(scope);
                if (args.length > 1 || (args.length === 1 && !["true", "false"].includes(args[0]))) throw new Error("Expected /silenttype [true|false]");
                this.epoch++;
                this.clearPending();
                this.settings.silentTyping.isEnabled = args.length ? args[0] === "true" : !this.settings.silentTyping.isEnabled;
                return { feedback: this.settings.silentTyping.isEnabled ? "Silent typing enabled!" : "Silent typing disabled!" };
            } }, this.resources);
        }
        if (options.plugins.SilentMessageToggle && this.has("composition", "chatButtons"))
            this.contributions.register("SilentMessageToggle", "toggle", "chatBar", snapshot => {
                const enabled = this.silent.get(snapshot.scope.windowId) ?? false;
                return { kind: "button", label: enabled ? "Disable Silent Message" : "Enable Silent Message", icon: "silent-message", action: "SilentMessageToggle/toggle", active: enabled };
            }, this.resources);
    }
    private current(scope: DraftScope) {
        const snapshot = this.snapshots.get(scope.windowId);
        if (this.closed || !snapshot || !sameScope(snapshot.scope, scope)) throw new Error("Stale draft/session/settings; retain the draft");
        return snapshot;
    }
    publish(value: unknown) {
        const snapshot = parseComposer(value);
        const scope = snapshot.scope;
        if (this.closed || scope.generation !== this.generation || scope.accountId !== this.accountId || scope.settingsRevision !== this.settings.revision) throw new Error("Stale session or settings");
        const old = this.snapshots.get(scope.windowId);
        if (old && old.scope.draftId === scope.draftId && old.scope.channelId === scope.channelId) {
            if (scope.revision < old.scope.revision || (scope.revision === old.scope.revision && JSON.stringify(snapshot) !== JSON.stringify(old))) throw new Error("Draft revision must advance when state changes");
        }
        if (!old && this.snapshots.size >= 16) throw new Error("Window limit reached");
        if (old && old.scope.channelId !== scope.channelId && !this.settings.silentMessageToggle.persistState) this.silent.delete(scope.windowId);
        this.snapshots.set(scope.windowId, snapshot);
        for (const [id, pending] of this.pending) if (pending.scope.windowId === scope.windowId && !sameScope(pending.scope, scope)) this.discard(id);
        return this.state(scope);
    }
    state(value: unknown) {
        const snapshot = this.current(parseScope(value));
        return { scope: structuredClone(snapshot.scope), views: this.contributions.render(snapshot), typing: { suppress: this.has("typingControl") && suppressTyping(this.settings, snapshot.scope.channelId) }, commands: this.commands.complete(""), nativeRendererAvailable: false };
    }
    action(value: unknown, action: string) {
        const scope = parseScope(value);
        const views = this.state(scope).views;
        if (!views.some(c => "action" in c.view && c.view.action === action)) throw new Error("UI action is unavailable");
        this.epoch++;
        this.clearPending();
        if (action === "SilentMessageToggle/toggle") this.silent.set(scope.windowId, !this.silent.get(scope.windowId));
        else if (action === "SilentTyping/toggle") this.settings.silentTyping.isEnabled = !this.settings.silentTyping.isEnabled;
        else throw new Error("Unknown UI action");
        return this.state(scope);
    }
    async command(value: unknown, text: string) {
        const scope = parseScope(value);
        this.current(scope);
        return this.commands.execute(text, scope);
    }
    settingsSnapshot() { return structuredClone(this.settings); }
    store(value: unknown) {
        if (!this.has("stores") || !record(value) || typeof value.table !== "string" || !STORE_TABLES.includes(value.table as StoreTable) || typeof value.id !== "string" || !value.id || value.id.length > 128) throw new Error("Invalid store operation");
        const scope = parseScope(value.scope);
        this.current(scope);
        const table = value.table as StoreTable;
        if (value.op === "read") return this.stores.read(table, value.id) ?? null;
        if (value.op !== "publish" || !Number.isSafeInteger(value.revision) || (value.revision as number) < 0) throw new Error("Invalid store revision");
        return { accepted: this.stores.publish(scope.generation, scope.accountId, table, value.id, value.revision as number, value.value) };
    }
    async replaceSettings(settings: Settings, worker = this.worker) {
        if (this.closed || settings.revision <= this.settings.revision) throw new Error("Settings revision must advance");
        this.epoch++;
        this.clearPending();
        this.snapshots.clear();
        await this.resources.close();
        this.resources = new Resources();
        this.settings = structuredClone(settings);
        this.worker = worker;
        if (!this.settings.plugins.SilentMessageToggle || !this.settings.silentMessageToggle.persistState) this.silent.clear();
        this.register();
    }
    async prepare(scopeValue: unknown, eventValue: unknown) {
        const started = performance.now();
        const scope = parseScope(scopeValue);
        const snapshot = this.current(scope);
        const event: Event = parseEvent(eventValue);
        if (event.channelId !== scope.channelId || (event.kind !== "replyInit" && event.content !== snapshot.content)) throw new Error("Event does not match the current draft");
        if (!this.has("composition") || (snapshot.uploads.length && this.settings.plugins.AnonymiseFileNames && !this.has("uploads"))) throw new Error("Native capability unavailable");
        if (event.kind === "preSend" && event.content.trim().startsWith("/")) {
            const localCommand = await this.commands.execute(event.content, scope);
            if (localCommand) return { cancelled: true as const, preserveDraft: true as const, localCommand };
        }
        if (this.pending.size >= 32 || [...this.pending.values()].some(p => p.scope.windowId === scope.windowId)) throw new Error("Draft already has a pending transaction");
        const epoch = this.epoch;
        const prepared = await this.worker.request<Prepared>("prepare", { snapshot, event, silent: this.silent.get(scope.windowId) ?? false });
        this.current(scope);
        if (epoch !== this.epoch || performance.now() >= started + DEADLINE_MS) throw new Error("Preparation expired; retain the draft");
        if (prepared.result.content !== undefined && Buffer.byteLength(prepared.result.content) > 48 * 1024) throw new Error("Transformed message exceeds bridge limit");
        if (prepared.result.cancel) return { cancelled: true as const, preserveDraft: true as const };
        const token = randomUUID();
        const expires = started + DEADLINE_MS;
        const timer = setTimeout(() => this.discard(token), Math.max(1, expires - performance.now()));
        timer.unref();
        this.pending.set(token, { scope: structuredClone(scope), expires, disableSilent: prepared.disableSilent, timer });
        return { token, scope: structuredClone(scope), result: prepared.result, uploads: prepared.uploads, remainingMs: Math.max(0, expires - performance.now()), nativeCommitRequired: true as const };
    }
    finish(token: string, value: unknown, outcome: "committed" | "retained") {
        const pending = this.pending.get(token);
        if (!pending) throw new Error("Unknown or expired transaction; never resend automatically");
        this.discard(token);
        const scope = parseScope(value);
        this.current(scope);
        if (!sameScope(scope, pending.scope) || performance.now() >= pending.expires) throw new Error("Stale transaction; retain the draft");
        if (outcome === "committed" && pending.disableSilent) this.silent.set(scope.windowId, false);
        return { acknowledged: true, outcome };
    }
    private discard(token: string) {
        const pending = this.pending.get(token);
        if (pending) clearTimeout(pending.timer);
        this.pending.delete(token);
    }
    private clearPending() { for (const token of this.pending.keys()) this.discard(token); }
    async close() {
        if (this.closed) return;
        this.closed = true;
        this.epoch++;
        this.clearPending();
        this.snapshots.clear();
        this.silent.clear();
        this.stores.reset("closed", "");
        await this.resources.close();
    }
}
