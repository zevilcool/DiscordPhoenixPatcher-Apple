import { createWriteStream, openAsBlob } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Writable } from "node:stream";

import { inspectIpa, withIpa } from "../../src/ios/archive.ts";
import { type AppleTool, macTools, verifyProfile, verifySignature } from "./apple.ts";

export async function inspectIos(
    path: string,
    options: { os?: string; verify?: boolean; device?: string } = {},
    tools?: AppleTool
) {
    const run = options.verify || options.device ? (tools ?? macTools()) : undefined;
    const file = await openAsBlob(path);
    const report = await inspectIpa(file, options.os);
    if (!run) return { ...report, verified: false as const };
    const temp = await mkdtemp(join(tmpdir(), "ios-verify-"));
    try {
        const expires = await withIpa(file, async (files, root) => {
            const apps = [];
            for (const [name, entry] of files) {
                const dest = join(temp, name);
                await mkdir(dirname(dest), { recursive: true });
                const stream = createWriteStream(dest, { flags: "wx", mode: entry.executable ? 0o700 : 0o600 });
                try {
                    await entry.getData(Writable.toWeb(stream));
                } finally {
                    stream.destroy();
                }
                if (name.endsWith(".appex/Info.plist") || name.endsWith(".app/Info.plist")) apps.push(dirname(dest));
            }
            await verifySignature(join(temp, root), run);
            const expirations = [];
            for (const app of apps) expirations.push(await verifyProfile(app, run, options.device));
            return expirations.sort()[0];
        });
        return { ...report, verified: true as const, expires };
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
}
