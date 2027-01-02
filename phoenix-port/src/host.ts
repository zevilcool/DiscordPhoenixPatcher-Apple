// SPDX-License-Identifier: GPL-3.0-or-later
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

import { importSettings, loadSettings, saveSettings } from "./settings.js";
import { coverage } from "./catalog.js";
import { HARNESS_CAPABILITIES, PLATFORM_VERSION, PHOENIX_SHA256 } from "./platform.js";
import { MediumSession } from "./session.js";
import { Supervisor } from "./supervisor.js";
import { MAX_FRAME, VERSION, parseEvent, record, type Capability, type Settings } from "./types.js";

const root = fileURLToPath(new URL("../", import.meta.url));
export async function startHost(settingsPath: string, harness = false) {
    const rulesPath = join(root, "data/rules.json");
    const manifest = JSON.parse(await readFile(join(root, "build-manifest.json"), "utf8")) as { rulesSHA256: string };
    const rulesSHA256 = manifest.rulesSHA256;
    if (
        createHash("sha256")
            .update(await readFile(rulesPath))
            .digest("hex") !== rulesSHA256
    )
        throw new Error("Bundled rules were modified; rebuild required");
    await loadSettings(settingsPath);
    const directory = await mkdtemp(join(tmpdir(), "vcph-"));
    await chmod(directory, 0o700);
    const socketPath = join(directory, "bridge.sock");
    const token = randomBytes(32).toString("hex");
    const connections = new Set<import("node:net").Socket>();
    const supervisors = new Set<Supervisor>();
    const server = createServer(socket => {
        connections.add(socket);
        let data = Buffer.alloc(0);
        let authenticated = false;
        let accepting = false;
        let supervisor: Supervisor | undefined;
        let session: MediumSession | undefined;
        let wireVersion: number | undefined;
        let settings: Settings | undefined;
        let processing = false;
        const ids = new Set<string>();
        socket.setTimeout(30_000, () => socket.destroy());
        const send = (value: unknown) => {
            if (!socket.destroyed) socket.write(JSON.stringify(value) + "\n");
        };
        const replaceWorker = async (next: Settings) => {
            const capabilities: Capability[] = ["preSend", "preEdit", "replyInit", "memberSnapshot"];
            const worker = new Supervisor({ workerData: { settings: next, capabilities, rulesPath, rulesSHA256 } });
            supervisors.add(worker);
            try {
                await worker.start();
                if (socket.destroyed) throw new Error("Connection closed during initialization");
                if (session) await session.replaceSettings(next, worker);
                if (supervisor) { supervisor.fail(); supervisors.delete(supervisor); }
                supervisor = worker;
                settings = next;
            } catch (error) { worker.fail(); supervisors.delete(worker); throw error; }
        };
        socket.on("data", async chunk => {
            if (processing || data.length + chunk.length > (authenticated && wireVersion === PLATFORM_VERSION ? 256 * 1024 : MAX_FRAME)) {
                socket.destroy();
                return;
            }
            data = Buffer.concat([data, chunk]);
            const end = data.indexOf(10);
            if (end < 0) return;
            if (end !== data.length - 1) {
                socket.destroy();
                return;
            }
            processing = true;
            const frame = data.subarray(0, end).toString("utf8");
            data = Buffer.alloc(0);
            let id: string | undefined;
            try {
                const request: unknown = JSON.parse(frame);
                if (
                    !record(request) ||
                    (request.version !== VERSION && request.version !== PLATFORM_VERSION) ||
                    (wireVersion !== undefined && request.version !== wireVersion) ||
                    typeof request.id !== "string" ||
                    !request.id ||
                    request.id.length > 128 ||
                    ids.has(request.id)
                )
                    throw new Error("Invalid protocol envelope");
                id = request.id;
                wireVersion = request.version as number;
                ids.add(id);
                if (ids.size > 10_000) throw new Error("Reconnect required");
                if (!authenticated) {
                    if (
                        request.op !== "hello" ||
                        typeof request.token !== "string" ||
                        Buffer.byteLength(request.token) !== Buffer.byteLength(token) ||
                        !timingSafeEqual(Buffer.from(request.token), Buffer.from(token))
                    )
                        throw new Error("Authentication failed");
                    authenticated = true;
                    socket.setTimeout(0);
                    if (request.adapter === "harness" && harness) {
                        if (wireVersion === PLATFORM_VERSION && (typeof request.accountId !== "string" || !request.accountId || request.accountId.length > 128)) throw new Error("Harness account identity required");
                        await replaceWorker(await loadSettings(settingsPath));
                        if (wireVersion === PLATFORM_VERSION) session = new MediumSession(request.accountId as string, settings!, supervisor!, HARNESS_CAPABILITIES);
                        accepting = true;
                    }
                    send({
                        version: wireVersion,
                        id,
                        ready: accepting,
                        mode: accepting ? "harness" : "unverified-native",
                        nativeHooksVerified: false,
                        capabilities: accepting ? ["preSend", "preEdit", "replyInit", "memberSnapshot", ...(wireVersion === PLATFORM_VERSION ? HARNESS_CAPABILITIES : [])] : [],
                        generation: session?.generation,
                        settingsRevision: settings?.revision,
                        nativeRendererAvailable: false,
                        executableSHA256: PHOENIX_SHA256
                    });
                } else {
                    if (wireVersion === PLATFORM_VERSION && request.op === "status") {
                        send({ version: wireVersion, id, ok: true, ready: accepting, mode: accepting ? "harness" : "unverified-native", coverage: await coverage(), settingsRevision: settings?.revision });
                        return;
                    }
                    if (!accepting || !supervisor || !settings) throw new Error("Phoenix native hooks are not verified");
                    const disk = await loadSettings(settingsPath);
                    if (disk.revision !== settings.revision) {
                        if (disk.revision < settings.revision) throw new Error("Settings rolled back; reconnect required");
                        await replaceWorker(disk);
                    }
                    let result: unknown;
                    if (wireVersion === VERSION && request.op === "transform") {
                        const transformed = await supervisor.transform(parseEvent(request.event));
                        if (transformed.content !== undefined && Buffer.byteLength(transformed.content) > 48 * 1024) throw new Error("Transformed message exceeds bridge size limit");
                        result = transformed;
                    } else if (wireVersion === PLATFORM_VERSION && session) {
                        if (request.op === "snapshot") result = session.publish(request.snapshot);
                        else if (request.op === "state") result = session.state(request.scope);
                        else if (request.op === "store") result = session.store(request.store);
                        else if (request.op === "action" && typeof request.action === "string") {
                            result = session.action(request.scope, request.action);
                            if (request.action === "SilentTyping/toggle") {
                                const next = await saveSettings(settingsPath, session.settingsSnapshot(), settings.revision);
                                await replaceWorker(next);
                                result = { requiresSnapshot: true, settingsRevision: next.revision };
                            }
                        } else if (request.op === "command" && typeof request.text === "string") {
                            result = await session.command(request.scope, request.text);
                            if (result !== null) {
                                const next = await saveSettings(settingsPath, session.settingsSnapshot(), settings.revision);
                                await replaceWorker(next);
                                result = { ...(result as object), requiresSnapshot: true, settingsRevision: next.revision };
                            }
                        } else if (request.op === "prepare") {
                            result = await session.prepare(request.scope, request.event);
                            if (record(result) && result.localCommand) {
                                const next = await saveSettings(settingsPath, session.settingsSnapshot(), settings.revision);
                                await replaceWorker(next);
                                result = { ...result, requiresSnapshot: true, settingsRevision: next.revision };
                            }
                        }
                        else if (request.op === "complete" && typeof request.token === "string" && (request.outcome === "committed" || request.outcome === "retained")) result = session.finish(request.token, request.scope, request.outcome);
                        else if (request.op === "settings") {
                            const next = await saveSettings(settingsPath, importSettings(request.settings), settings.revision);
                            await replaceWorker(next);
                            result = { requiresSnapshot: true, settingsRevision: next.revision };
                        } else throw new Error("Unsupported version 2 operation");
                    } else throw new Error("Unsupported operation");
                    send({ version: wireVersion, id, ok: true, result });
                }
            } catch (error) {
                send({
                    version: wireVersion ?? VERSION,
                    id,
                    ok: false,
                    cancel: true,
                    preserveDraft: true,
                    retryable: true,
                    settingsRevision: settings?.revision,
                    error: error instanceof Error ? error.message : "Request failed"
                });
                if (!authenticated || !supervisor?.ready) socket.end();
            } finally {
                processing = false;
            }
        });
        socket.on("error", () => {});
        socket.on("close", () => {
            connections.delete(socket);
            void session?.close().catch(() => {});
            if (supervisor) {
                supervisor.fail();
                supervisors.delete(supervisor);
            }
        });
    });
    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(socketPath, resolve);
    });
    await chmod(socketPath, 0o600);
    const descriptor = join(directory, "connection.json");
    await writeFile(descriptor, JSON.stringify({ version: VERSION, supportedVersions: [VERSION, PLATFORM_VERSION], socketPath, token }), { mode: 0o600 });
    return {
        descriptor,
        socketPath,
        token,
        async close() {
            for (const supervisor of supervisors) supervisor.fail();
            for (const socket of connections) socket.destroy();
            await new Promise<void>(resolve => server.close(() => resolve()));
            await rm(directory, { recursive: true, force: true });
        }
    };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const args = process.argv.slice(2);
    const host = await startHost(
        resolve(args.find(a => !a.startsWith("--")) ?? "settings.json"),
        args.includes("--harness")
    );
    process.stdout.write(JSON.stringify({ descriptor: host.descriptor, nativeHooksVerified: false }) + "\n");
    for (const signal of ["SIGINT", "SIGTERM"] as const)
        process.once(signal, () => {
            void host.close().then(() => process.exit());
        });
}
