// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { mkdtemp, rm, stat, access } from "node:fs/promises";
import { createConnection, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { startHost } from "../dist/host.js";

async function connect(path: string) {
    const socket = createConnection(path);
    await new Promise<void>((resolve, reject) => {
        socket.once("connect", resolve);
        socket.once("error", reject);
    });
    return socket;
}
function request(socket: Socket, body: object, split = false): Promise<any> {
    return new Promise((resolve, reject) => {
        let data = "";
        const timer = setTimeout(() => finish(new Error("Socket request timed out")), 6000);
        function finish(error?: Error) {
            clearTimeout(timer);
            socket.off("data", receive);
            socket.off("error", fail);
            socket.off("end", end);
            if (error) reject(error);
            else {
                try {
                    resolve(JSON.parse(data));
                } catch (e) {
                    reject(e);
                }
            }
        }
        function receive(chunk: Buffer) {
            data += chunk;
            if (data.includes("\n")) finish();
        }
        function fail(error: Error) {
            finish(error);
        }
        function end() {
            if (!data.includes("\n")) finish(new Error("Socket closed"));
        }
        socket.on("data", receive);
        socket.once("error", fail);
        socket.once("end", end);
        const wire = Buffer.from(JSON.stringify(body) + "\n");
        if (split) {
            socket.write(wire.subarray(0, 7));
            setImmediate(() => socket.write(wire.subarray(7)));
        } else socket.write(wire);
    });
}

test("private socket authenticates and transforms fragmented UTF-8 send/edit requests", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vcph-host-test-"));
    const host = await startHost(join(dir, "settings.json"), true);
    const socket = await connect(host.socketPath);
    try {
        assert.equal((await stat(host.socketPath)).mode & 0o777, 0o600);
        assert.equal((await stat(host.descriptor)).mode & 0o777, 0o600);
        const hello = await request(socket, {
            version: 1,
            id: "hello",
            op: "hello",
            adapter: "harness",
            token: host.token
        });
        assert.equal(hello.ready, true);
        assert.equal(hello.mode, "harness");
        assert.equal(hello.nativeHooksVerified, false);
        for (const kind of ["preSend", "preEdit"]) {
            const response = await request(
                socket,
                {
                    version: 1,
                    id: kind,
                    op: "transform",
                    event: {
                        kind,
                        channelId: "1",
                        messageId: "2",
                        content: "👋 https://example.com/?utm_source=chat&keep=yes"
                    }
                },
                true
            );
            assert.equal(response.ok, true);
            assert.equal(response.result.content, "👋 https://example.com/?keep=yes");
        }
        const bad = await request(socket, {
            version: 1,
            id: "bad",
            op: "transform",
            event: { kind: "preEdit", channelId: "1", content: "draft" }
        });
        assert.equal(bad.cancel, true);
        assert.equal(bad.preserveDraft, true);
        const duplicate = await request(socket, { version: 1, id: "bad", op: "transform", event: {} });
        assert.equal(duplicate.ok, false);
    } finally {
        socket.destroy();
        await host.close();
        await assert.rejects(access(host.descriptor));
        await rm(dir, { recursive: true, force: true });
    }
});

test("production mode cannot claim verified hooks or accept harness transformations", async () => {
    const host = await startHost("/nonexistent-vcph-settings-file");
    const socket = await connect(host.socketPath);
    try {
        const hello = await request(socket, {
            version: 1,
            id: "hello",
            op: "hello",
            adapter: "harness",
            token: host.token
        });
        assert.equal(hello.ready, false);
        assert.deepEqual(hello.capabilities, []);
        assert.equal(hello.nativeHooksVerified, false);
        const response = await request(socket, {
            version: 1,
            id: "send",
            op: "transform",
            event: {
                kind: "preSend",
                channelId: "1",
                content: "draft"
            }
        });
        assert.equal(response.cancel, true);
        assert.equal(response.preserveDraft, true);
    } finally {
        socket.destroy();
        await host.close();
    }
});

test("wrong token is rejected without initializing plugin execution", async () => {
    const host = await startHost("/nonexistent-vcph-settings-file", true);
    const socket = await connect(host.socketPath);
    try {
        const response = await request(socket, {
            version: 1,
            id: "hello",
            op: "hello",
            adapter: "harness",
            token: "0".repeat(64)
        });
        assert.equal(response.ok, false);
        assert.match(response.error, /Authentication/);
    } finally {
        socket.destroy();
        await host.close();
    }
});
