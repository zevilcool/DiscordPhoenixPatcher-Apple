// SPDX-License-Identifier: GPL-3.0-or-later
import { Resources, type ComposerSnapshot, type DraftScope } from "./platform.js";
import type { PluginName } from "./types.js";

export type Surface = "chatBar" | "composerFooter" | "composerMenu" | "messageMenu" | "userMenu" | "guildMenu" | "messageAccessory" | "memberDecoration" | "serverList";
export type View =
    | { kind: "button"; label: string; icon: string; action: string; active?: boolean }
    | { kind: "menuItem"; label: string; action: string; checked?: boolean }
    | { kind: "counter"; count: number; max: number; selected?: number; color: string };
export interface Contribution { id: string; plugin: PluginName; surface: Surface; view: View }

export class Contributions {
    private entries = new Map<string, { plugin: PluginName; surface: Surface; render(snapshot: ComposerSnapshot): View | null }>();
    register(plugin: PluginName, key: string, surface: Surface, render: (snapshot: ComposerSnapshot) => View | null, resources: Resources) {
        const id = plugin + "/" + key;
        if (this.entries.has(id)) throw new Error("Duplicate UI contribution: " + id);
        const entry = { plugin, surface, render };
        this.entries.set(id, entry);
        resources.add(() => { if (this.entries.get(id) === entry) this.entries.delete(id); });
    }
    render(snapshot: ComposerSnapshot): Contribution[] {
        const result: Contribution[] = [];
        for (const [id, entry] of this.entries) {
            const view = entry.render(structuredClone(snapshot));
            if (view) result.push({ id, plugin: entry.plugin, surface: entry.surface, view: structuredClone(view) });
        }
        return result;
    }
}
export interface LocalCommand {
    name: string;
    description: string;
    execute(args: string[], scope: DraftScope): Promise<{ feedback: string }> | { feedback: string };
}
export class Commands {
    private entries = new Map<string, LocalCommand>();
    register(command: LocalCommand, resources: Resources) {
        if (!/^[a-z][a-z0-9_-]{0,31}$/.test(command.name) || this.entries.has(command.name)) throw new Error("Invalid or duplicate local command");
        this.entries.set(command.name, command);
        resources.add(() => { if (this.entries.get(command.name) === command) this.entries.delete(command.name); });
    }
    complete(prefix: string) {
        return [...this.entries.values()].filter(c => c.name.startsWith(prefix.replace(/^\//, ""))).map(({ name, description }) => ({ name, description }));
    }
    async execute(text: string, scope: DraftScope) {
        if (text.length > 8192) throw new Error("Command too long");
        const [name, ...args] = text.trim().replace(/^\//, "").split(/\s+/);
        const command = this.entries.get(name);
        if (!command) return null;
        return { consumed: true as const, ...await command.execute(args, structuredClone(scope)) };
    }
}
