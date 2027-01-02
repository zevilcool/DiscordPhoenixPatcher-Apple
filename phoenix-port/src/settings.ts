import { randomUUID } from "node:crypto";
// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdir, readFile, rename, writeFile, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { defaults, record, type Settings } from "./types.js";

export function importSettings(value: unknown): Settings {
    if (!record(value)) throw new Error("Settings must be an object");
    if (value.schemaVersion !== undefined && value.schemaVersion !== 1 && value.schemaVersion !== 2)
        throw new Error("Unsupported settings schema version");
    const result = defaults();
    result.retained = structuredClone(record(value.retained) ? value.retained : value);
    if (value.schemaVersion !== undefined && value.revision !== undefined) {
        if (!Number.isSafeInteger(value.revision) || (value.revision as number) < 0) throw new Error("Invalid settings revision");
        result.revision = value.revision as number;
    }
    const plugins = record(value.plugins) ? value.plugins : {};
    for (const name of Object.keys(result.plugins) as (keyof Settings["plugins"])[]) {
        const entry = plugins[name];
        if (typeof entry === "boolean") result.plugins[name] = entry;
        if (record(entry) && typeof entry.enabled === "boolean") result.plugins[name] = entry.enabled;
    }
    const reply = record(value.noReplyMention) ? value.noReplyMention : plugins.NoReplyMention;
    const timestamps = record(value.sendTimestamps) ? value.sendTimestamps : plugins.SendTimestamps;
    const replacements = record(value.textReplace) ? value.textReplace : plugins.TextReplace;
    if (record(replacements))
        for (const key of ["stringRules", "regexRules"] as const) {
            const rules = replacements[key];
            if (rules === undefined) continue;
            if (!Array.isArray(rules) || rules.length > 200)
                throw new Error("TextReplace requires at most 200 rules per list");
            result.textReplace[key] = rules.map(rule => {
                if (
                    !record(rule) ||
                    !["find", "replace", "onlyIfIncludes"].every(
                        k => typeof rule[k] === "string" && (rule[k] as string).length <= 8192
                    )
                )
                    throw new Error("Invalid TextReplace rule fields");
                return {
                    name: typeof rule.name === "string" ? rule.name.slice(0, 256) : "",
                    id: typeof rule.id === "string" ? rule.id.slice(0, 128) : randomUUID(),
                    find: rule.find as string,
                    replace: rule.replace as string,
                    onlyIfIncludes: rule.onlyIfIncludes as string
                };
            });
        }
    if (record(reply))
        for (const key of ["userList", "roleList"] as const) {
            if (typeof reply[key] === "string" && reply[key].length <= 16384) result.noReplyMention[key] = reply[key];
        }
    if (record(reply))
        for (const key of ["shouldPingListed", "inverseShiftReply"] as const) {
            if (typeof reply[key] === "boolean") result.noReplyMention[key] = reply[key];
        }
    if (record(timestamps) && typeof timestamps.replaceMessageContents === "boolean")
        result.sendTimestamps.replaceMessageContents = timestamps.replaceMessageContents;
    for (const [key, plugin] of [["silentTyping", "SilentTyping"], ["silentMessageToggle", "SilentMessageToggle"], ["anonymiseFileNames", "AnonymiseFileNames"], ["characterCounter", "CharacterCounter"]] as const) {
        const input = record(value[key]) ? value[key] : plugins[plugin];
        if (!record(input)) continue;
        const target = result[key] as unknown as Record<string, unknown>;
        for (const [name, current] of Object.entries(target)) {
            if (input[name] === undefined) continue;
            if (typeof input[name] !== typeof current) throw new Error(plugin + ": invalid " + name);
            if (typeof current === "string" && (input[name] as string).length > 16384) throw new Error(plugin + ": setting too long");
            target[name] = input[name];
        }
    }
    const names = result.anonymiseFileNames;
    if (![0, 1, 2].includes(names.method) || !Number.isSafeInteger(names.randomisedLength) || names.randomisedLength < 1 || names.randomisedLength > 256)
        throw new Error("Invalid AnonymiseFileNames method or length");
    return result;
}

export async function loadSettings(path: string): Promise<Settings> {
    try {
        const bytes = await readFile(path);
        if (bytes.length > 1024 * 1024) throw new Error("Settings file too large");
        const value: unknown = JSON.parse(bytes.toString("utf8"));
        const settings = importSettings(value);
        if (record(value) && record(value.retained)) settings.retained = value.retained;
        return settings;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return defaults();
        throw error;
    }
}

const writes = new Map<string, Promise<unknown>>();
export function saveSettings(path: string, settings: Settings, expectedRevision?: number): Promise<Settings> {
    path = resolve(path);
    const input = importSettings(settings);
    const previous = writes.get(path) ?? Promise.resolve();
    const write = previous.catch(() => {}).then(async () => {
        const current = await loadSettings(path);
        if (expectedRevision !== undefined && current.revision !== expectedRevision) throw new Error("Settings revision conflict; reload before saving");
        const next = { ...input, revision: current.revision + 1 };
        if (!Number.isSafeInteger(next.revision)) throw new Error("Settings revision exhausted");
        const bytes = JSON.stringify(next, null, 2) + "\n";
        if (Buffer.byteLength(bytes) > 1024 * 1024) throw new Error("Settings file too large");
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        const temporary = path + "." + randomUUID() + ".tmp";
        const backup = temporary + ".backup";
        try {
            try {
                await writeFile(backup, await readFile(path), { mode: 0o600, flag: "wx" });
                await rename(backup, path + ".backup");
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
            }
            await writeFile(temporary, bytes, { mode: 0o600, flag: "wx" });
            await rename(temporary, path);
            return next;
        } finally {
            await Promise.all([rm(temporary, { force: true }), rm(backup, { force: true })]);
        }
    });
    writes.set(path, write);
    void write.finally(() => { if (writes.get(path) === write) writes.delete(path); }).catch(() => {});
    return write;
}
