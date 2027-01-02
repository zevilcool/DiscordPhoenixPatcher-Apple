import type { RuleSet } from "./plugins/clearURLs.js";
import { clearURLs } from "./plugins/clearURLs.js";
import { noReplyMention } from "./plugins/noReplyMention.js";
import { sendTimestamps } from "./plugins/sendTimestamps.js";
import { textReplace } from "./plugins/textReplace.js";
import { unindent } from "./plugins/unindent.js";
// SPDX-License-Identifier: GPL-3.0-or-later
import type { Capability, Event, Plugin, Result, Settings } from "./types.js";

export class Runtime {
    private started: Plugin[] = [];
    private ready = false;

    async start(plugins: Plugin[], capabilities: Capability[]) {
        if (this.ready || this.started.length) throw new Error("Runtime already started");
        const pending = new Map(plugins.map(p => [p.name, p]));
        try {
            while (pending.size) {
                let progress = false;
                for (const [name, plugin] of pending) {
                    if (!plugin.capabilities.every(c => capabilities.includes(c)))
                        throw new Error(name + ": native capabilities unavailable");
                    if (plugin.dependencies?.some(d => !this.started.some(p => p.name === d))) continue;
                    this.started.push(plugin);
                    await plugin.start?.();
                    pending.delete(name);
                    progress = true;
                }
                if (!progress) throw new Error("Missing or cyclic plugin dependencies");
            }
            this.ready = true;
        } catch (error) {
            await this.stop();
            throw error;
        }
    }

    async transform(event: Event): Promise<Result> {
        if (!this.ready) throw new Error("Plugin host is not ready");
        const copy = structuredClone(event);
        let mention: boolean | undefined;
        for (const plugin of this.started) {
            if (!plugin.capabilities.includes(copy.kind)) continue;
            const result = await plugin.transform(copy);
            if (result.cancel) return { cancel: true };
            if (copy.kind !== "replyInit" && result.content !== undefined) copy.content = result.content;
            if (copy.kind === "replyInit" && result.shouldMention !== undefined) {
                copy.shouldMention = result.shouldMention;
                mention = result.shouldMention;
            }
        }
        return copy.kind === "replyInit" ? { shouldMention: mention } : { content: copy.content };
    }

    async stop() {
        this.ready = false;
        const plugins = this.started.splice(0).reverse();
        for (const plugin of plugins) {
            try { await plugin.stop?.(); } catch { /* Continue releasing dependent plugin resources. */ }
        }
    }
}

export function registry(settings: Settings, rules: RuleSet[]): Plugin[] {
    return [
        clearURLs(rules),
        noReplyMention(settings.noReplyMention),
        sendTimestamps(settings.sendTimestamps),
        unindent(),
        textReplace(settings.textReplace)
    ].filter(p => settings.plugins[p.name]);
}
