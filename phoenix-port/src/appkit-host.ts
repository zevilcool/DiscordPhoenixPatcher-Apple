// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

import { loadSettings, saveSettings } from "./settings.js";
import { Supervisor } from "./supervisor.js";
import { record, type Settings } from "./types.js";

export const DRAFT_PLUGINS = ["ClearURLs", "SendTimestamps", "Unindent"] as const;
const root = fileURLToPath(new URL("../", import.meta.url));
const MAX_FRAME = 64 * 1024;
const MAX_CONTENT = 16 * 1024;

export class AppKitHost {
    private worker?: Supervisor;
    private settings?: Settings;
    private session?: string;
    private seen = new Set<string>();
    constructor(private settingsPath: string) {}

    private async replace(settings: Settings) {
        const manifest = JSON.parse(await readFile(join(root, "build-manifest.json"), "utf8"));
        const rulesPath = join(root, "data/rules.json");
        if (createHash("sha256").update(await readFile(rulesPath)).digest("hex") !== manifest.rulesSHA256)
            throw new Error("Bundled rules changed");
        const filtered = structuredClone(settings);
        for (const name of Object.keys(filtered.plugins) as (keyof Settings["plugins"])[])
            if (!DRAFT_PLUGINS.some(allowed => allowed === name)) filtered.plugins[name] = false;
        const worker = new Supervisor({ workerData: {
            settings: filtered, capabilities: ["preSend", "preEdit"], rulesPath, rulesSHA256: manifest.rulesSHA256
        } }, undefined, 60);
        try { await worker.start(); } catch (error) { worker.fail(); throw error; }
        this.worker?.fail();
        this.worker = worker;
        this.settings = settings;
    }

    async request(value: unknown) {
        if (!record(value) || value.version !== 1 || typeof value.id !== "string" ||
            !/^[A-Za-z0-9-]{1,64}$/.test(value.id) || this.seen.has(value.id) ||
            typeof value.session !== "string" || !/^[A-Za-z0-9-]{16,64}$/.test(value.session))
            throw new Error("Invalid draft protocol");
        if (this.seen.size >= 10000) throw new Error("Restart the plugin host");
        this.seen.add(value.id);
        if (!this.session) {
            if (value.op !== "hello") throw new Error("Hello required");
            this.session = value.session;
            await this.replace(await loadSettings(this.settingsPath));
        } else if (value.session !== this.session || value.op === "hello") throw new Error("Stale draft session");
        if (!this.worker?.ready || !this.settings) throw new Error("Plugin host needs restarting");
        if (value.op === "transformDraft") {
            if (typeof value.content !== "string" || !value.content ||
                Buffer.byteLength(value.content) > MAX_CONTENT ||
                /[@<>\ufffc\u0000]/u.test(value.content.replace(/<t:[0-9]{1,12}:[tTdDfFR]>/gu, "")))
                throw new Error("Unsupported plain-text draft");
            const result = await this.worker.transform({ kind: "preSend", channelId: "appkit-plain-draft", content: value.content });
            if (result.cancel || typeof result.content !== "string" || Buffer.byteLength(result.content) > MAX_CONTENT)
                throw new Error("Draft transformation cancelled");
            return { content: result.content };
        }
        if (value.op === "settings") {
            if (!record(value.plugins) || Object.keys(value.plugins).some(name => !DRAFT_PLUGINS.some(allowed => allowed === name)) ||
                DRAFT_PLUGINS.some(name => typeof (value.plugins as Record<string, unknown>)[name] !== "boolean"))
                throw new Error("Invalid draft plugin settings");
            const next = structuredClone(this.settings);
            for (const name of DRAFT_PLUGINS) next.plugins[name] = value.plugins[name] as boolean;
            await this.replace(await saveSettings(this.settingsPath, next, this.settings.revision));
        } else if (value.op !== "hello" && value.op !== "status") throw new Error("Unsupported draft operation");
        return { version: "0.0.11", mode: "appkit-plain-draft",
            plugins: Object.fromEntries(DRAFT_PLUGINS.map(name => [name, this.settings!.plugins[name]])),
            settingsRevision: this.settings.revision, nativeHooksVerified: false, verifiedPhoenixPlugins: 0 };
    }

    close() { this.worker?.fail(); this.worker = undefined; }
}

async function main() {
    const path = process.argv[2];
    if (!path || process.argv.length !== 3 || !process.execArgv.includes("--jitless"))
        throw new Error("The private draft host requires a settings path and --jitless");
    const host = new AppKitHost(resolve(path));
    let pending = Buffer.alloc(0);
    let chain = Promise.resolve();
    let queued = 0;
    let stopped = false;
    const stop = () => { stopped = true; host.close(); process.stdin.destroy(); };
    process.stdin.on("data", (chunk: Buffer) => {
        if (stopped) return;
        pending = Buffer.concat([pending, chunk]);
        if (pending.length > MAX_FRAME || ++queued > 8) { stop(); return; }
        const end = pending.indexOf(10);
        if (end < 0) { queued--; return; }
        if (end !== pending.length - 1) { stop(); return; }
        const frame = pending.subarray(0, end).toString("utf8");
        pending = Buffer.alloc(0);
        chain = chain.then(async () => {
            let request: unknown;
            try {
                request = JSON.parse(frame);
                const result = await host.request(request);
                const response = JSON.stringify({ version: 1, id: (request as { id: string }).id, ok: true, result });
                if (Buffer.byteLength(response) >= MAX_FRAME) throw new Error("Draft result too large");
                if (!stopped) process.stdout.write(response + "\n");
            } catch {
                if (!stopped) process.stdout.write(JSON.stringify({ version: 1,
                    id: record(request) && typeof request.id === "string" ? request.id.slice(0, 64) : "invalid",
                    ok: false, preserveDraft: true, error: "Draft kept; check the Vencord window or restart the integration." }) + "\n");
            } finally { queued--; }
        });
    });
    process.stdin.on("end", () => { void chain.finally(stop); });
    for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, stop);
}

if (process.argv[1] && await realpath(process.argv[1]) === fileURLToPath(import.meta.url))
    void main().catch(() => { process.stderr.write("Draft host could not start.\n"); process.exitCode = 1; });
