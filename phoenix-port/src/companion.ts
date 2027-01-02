import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
// SPDX-License-Identifier: GPL-3.0-or-later
import { createServer, type IncomingMessage } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { importSettings, loadSettings, saveSettings } from "./settings.js";
import { Supervisor } from "./supervisor.js";
import { parseEvent, record } from "./types.js";
import { MediumSession } from "./session.js";
import { HARNESS_CAPABILITIES } from "./platform.js";
import { coverage } from "./catalog.js";

const root = new URL("../", import.meta.url);
async function body(request: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > 1024 * 1024) throw new Error("Request exceeds 1 MiB");
        chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function startCompanion(settingsPath: string) {
    const token = randomBytes(32).toString("hex");
    const page = await readFile(new URL("companion/index.html", root));
    const workers = new Set<Supervisor>();
    let writes: Promise<unknown> = Promise.resolve();
    let origin = "";
    const server = createServer(async (request, response) => {
        const send = (status: number, value: unknown) => {
            response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
            response.end(JSON.stringify(value));
        };
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        );
        if (request.headers.host !== origin.slice(7) || (request.headers.origin && request.headers.origin !== origin)) {
            send(403, { error: "Local origin required" });
            return;
        }
        if (request.method === "GET" && request.url === "/") {
            response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            response.end(page);
            return;
        }
        if (request.method === "GET" && ["/app.js", "/style.css"].includes(request.url ?? "")) {
            const name = request.url!.slice(1);
            response.writeHead(200, { "Content-Type": name.endsWith("js") ? "text/javascript" : "text/css" });
            response.end(await readFile(new URL("companion/" + name, root)));
            return;
        }
        const authorization = request.headers.authorization ?? "";
        const expected = "Bearer " + token;
        if (
            Buffer.byteLength(authorization) !== Buffer.byteLength(expected) ||
            !timingSafeEqual(Buffer.from(authorization), Buffer.from(expected))
        ) {
            send(401, { error: "Companion authentication required" });
            return;
        }
        try {
            if (request.method === "GET" && request.url === "/api/coverage") {
                send(200, await coverage());
            } else if (request.method === "GET" && request.url === "/api/state") {
                await writes;
                send(200, {
                    nativeHooksVerified: false,
                    connection: "Native Phoenix adapter unavailable",
                    mode: "companion-preview",
                    settings: await loadSettings(settingsPath)
                });
            } else if (request.method === "PUT" && request.url === "/api/settings") {
                const input = await body(request);
                const settings = importSettings(input);
                if (
                    typeof input === "object" &&
                    input &&
                    "retained" in input &&
                    typeof input.retained === "object" &&
                    input.retained &&
                    !Array.isArray(input.retained)
                )
                    settings.retained = input.retained as Record<string, unknown>;
                const write = writes.then(() => saveSettings(settingsPath, settings, record(input) && input.schemaVersion !== undefined ? settings.revision : undefined));
                writes = write.catch(() => {});
                const saved = await write;
                send(200, { settings: saved });
            } else if (request.method === "POST" && request.url === "/api/preview") {
                if (workers.size >= 4) throw new Error("Preview is busy; try again");
                const event = parseEvent(await body(request));
                await writes;
                const manifest = JSON.parse(await readFile(new URL("build-manifest.json", root), "utf8"));
                const supervisor = new Supervisor({
                    workerData: {
                        settings: await loadSettings(settingsPath),
                        capabilities: ["preSend", "preEdit", "replyInit", "memberSnapshot"],
                        rulesPath: fileURLToPath(new URL("data/rules.json", root)),
                        rulesSHA256: manifest.rulesSHA256
                    }
                });
                workers.add(supervisor);
                try {
                    await supervisor.start();
                    send(200, {
                        result: await supervisor.transform(event),
                        nativeHooksVerified: false,
                        mode: "preview"
                    });
                } finally {
                    supervisor.fail();
                    workers.delete(supervisor);
                }
            } else if (request.method === "POST" && request.url === "/api/medium-preview") {
                if (workers.size >= 4) throw new Error("Preview is busy; try again");
                const input = await body(request);
                if (!record(input) || !record(input.snapshot) || typeof input.silentMessage !== "boolean") throw new Error("Invalid SDK preview");
                await writes;
                const settings = await loadSettings(settingsPath);
                const manifest = JSON.parse(await readFile(new URL("build-manifest.json", root), "utf8"));
                const worker = new Supervisor({ workerData: { settings, capabilities: ["preSend", "preEdit", "replyInit", "memberSnapshot"], rulesPath: fileURLToPath(new URL("data/rules.json", root)), rulesSHA256: manifest.rulesSHA256 } });
                workers.add(worker);
                let session: MediumSession | undefined;
                try {
                    await worker.start();
                    session = new MediumSession("preview-account", settings, worker, HARNESS_CAPABILITIES);
                    const scope = { generation: session.generation, accountId: "preview-account", windowId: "preview-window", channelId: "preview-channel", draftId: "preview-draft", revision: 0, settingsRevision: settings.revision };
                    session.publish({ ...input.snapshot, scope });
                    if (input.silentMessage && settings.plugins.SilentMessageToggle) session.action(scope, "SilentMessageToggle/toggle");
                    const state = session.state(scope);
                    const prepared = await session.prepare(scope, { kind: "preSend", channelId: scope.channelId, content: input.snapshot.content });
                    send(200, { mode: "sdk-preview", nativeHooksVerified: false, nativeRendererAvailable: false, state, prepared });
                } finally {
                    await session?.close();
                    worker.fail();
                    workers.delete(worker);
                }
            } else send(404, { error: "Unknown operation" });
        } catch (error) {
            if (!response.writableEnded)
                send(400, { error: error instanceof Error ? error.message : "Request failed" });
        }
    });
    server.requestTimeout = 10_000;
    server.headersTimeout = 10_000;
    await new Promise<void>((done, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", done);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Companion address unavailable");
    origin = "http://127.0.0.1:" + address.port;
    return {
        url: origin + "/#" + token,
        origin,
        token,
        async close() {
            for (const worker of workers) worker.fail();
            server.closeAllConnections();
            await new Promise<void>(done => server.close(() => done()));
            await writes;
        }
    };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const companion = await startCompanion(resolve(process.argv[2] ?? "settings.json"));
    console.log("Open this private companion URL on this computer:");
    console.log(companion.url);
    for (const signal of ["SIGINT", "SIGTERM"] as const)
        process.once(signal, () => {
            void companion.close().then(() => process.exit());
        });
}
