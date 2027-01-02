// SPDX-License-Identifier: GPL-3.0-or-later
import { record } from "./types.js";

export const PLATFORM_VERSION = 2;
export const PHOENIX_SHA256 = "4b9163c7d778e63e56549e892d70b982886a978c10c50ce1d4854ee043297437";
export const MEDIUM_CAPABILITIES = ["composition", "selection", "typingControl", "uploads", "chatButtons", "commands", "contextMenus", "messageViews", "memberViews", "serverList", "stores", "userSettings", "navigation", "notifications", "voiceState"] as const;
export type MediumCapability = typeof MEDIUM_CAPABILITIES[number];
export const HARNESS_CAPABILITIES: readonly MediumCapability[] = ["composition", "selection", "typingControl", "uploads", "chatButtons", "commands", "contextMenus", "stores"];
export interface DraftScope {
    generation: string;
    accountId: string;
    windowId: string;
    channelId: string;
    draftId: string;
    revision: number;
    settingsRevision: number;
}
export interface UploadSnapshot {
    id: string;
    filename: string;
    anonymise?: boolean;
}
export interface ComposerSnapshot {
    scope: DraftScope;
    content: string;
    selectedText: string;
    focused: boolean;
    maxLength: number;
    uploads: UploadSnapshot[];
}
export function parseScope(value: unknown): DraftScope {
    if (!record(value)) throw new Error("Draft scope required");
    for (const key of ["generation", "accountId", "windowId", "channelId", "draftId"] as const)
        if (typeof value[key] !== "string" || !value[key] || value[key].length > 128) throw new Error("Invalid draft identity");
    for (const key of ["revision", "settingsRevision"] as const)
        if (!Number.isSafeInteger(value[key]) || (value[key] as number) < 0) throw new Error("Invalid draft revision");
    return Object.fromEntries(["generation", "accountId", "windowId", "channelId", "draftId", "revision", "settingsRevision"].map(k => [k, value[k]])) as unknown as DraftScope;
}
export function sameScope(a: DraftScope, b: DraftScope) {
    return (["generation", "accountId", "windowId", "channelId", "draftId", "revision", "settingsRevision"] as const).every(k => a[k] === b[k]);
}
export function parseComposer(value: unknown): ComposerSnapshot {
    if (!record(value) || typeof value.content !== "string" || Buffer.byteLength(value.content) > 48 * 1024 ||
        typeof value.selectedText !== "string" || value.selectedText.length > value.content.length ||
        typeof value.focused !== "boolean" || !Number.isSafeInteger(value.maxLength) || (value.maxLength as number) < 1 || (value.maxLength as number) > 100000 ||
        !Array.isArray(value.uploads) || value.uploads.length > 100) throw new Error("Invalid composer snapshot");
    const ids = new Set<string>();
    const uploads = value.uploads.map(upload => {
        if (!record(upload) || typeof upload.id !== "string" || !upload.id || upload.id.length > 128 || ids.has(upload.id) ||
            typeof upload.filename !== "string" || !upload.filename || upload.filename.length > 1024 ||
            (upload.anonymise !== undefined && typeof upload.anonymise !== "boolean")) throw new Error("Invalid upload metadata");
        ids.add(upload.id);
        return { id: upload.id, filename: upload.filename, ...(upload.anonymise === undefined ? {} : { anonymise: upload.anonymise }) };
    });
    return { scope: parseScope(value.scope), content: value.content, selectedText: value.selectedText, focused: value.focused, maxLength: value.maxLength as number, uploads };
}

export class Resources {
    private disposers: (() => void | Promise<void>)[] = [];
    private closed = false;
    private closing?: Promise<void>;
    add(dispose: () => void | Promise<void>) {
        if (this.closed) throw new Error("Plugin scope closed");
        this.disposers.push(dispose);
        return dispose;
    }
    close(): Promise<void> {
        if (this.closing) return this.closing;
        this.closed = true;
        return this.closing = (async () => {
            const errors: unknown[] = [];
            for (const dispose of this.disposers.splice(0).reverse()) {
                try { await dispose(); } catch (error) { errors.push(error); }
            }
            if (errors.length) throw new AggregateError(errors, "Plugin cleanup failed");
        })();
    }
}

export const STORE_TABLES = ["messages", "channels", "guilds", "members", "relationships", "presence", "typing", "reactions", "readState", "voice"] as const;
export type StoreTable = typeof STORE_TABLES[number];
export class SnapshotStore {
    private entries = new Map<string, { revision: number; value: unknown }>();
    private listeners = new Map<StoreTable, Set<(id: string) => void>>();
    private identity = "";
    reset(generation: string, accountId: string) {
        this.identity = JSON.stringify([generation, accountId]);
        this.entries.clear();
        this.listeners.clear();
    }
    publish(generation: string, accountId: string, table: StoreTable, id: string, revision: number, value: unknown) {
        if (this.identity !== JSON.stringify([generation, accountId])) throw new Error("Stale store session");
        if (!Number.isSafeInteger(revision) || revision < 0) throw new Error("Invalid store revision");
        const key = JSON.stringify([table, id]);
        if (revision <= (this.entries.get(key)?.revision ?? -1)) return false;
        if (!this.entries.has(key) && this.entries.size >= 10000) throw new Error("Snapshot store full");
        this.entries.set(key, { revision, value: structuredClone(value) });
        for (const listener of this.listeners.get(table) ?? []) listener(id);
        return true;
    }
    read<T>(table: StoreTable, id: string): T | undefined {
        return structuredClone(this.entries.get(JSON.stringify([table, id]))?.value) as T | undefined;
    }
    subscribe(table: StoreTable, listener: (id: string) => void, resources: Resources) {
        const set = this.listeners.get(table) ?? new Set();
        set.add(listener);
        this.listeners.set(table, set);
        resources.add(() => { set.delete(listener); if (!set.size && this.listeners.get(table) === set) this.listeners.delete(table); });
    }
}
