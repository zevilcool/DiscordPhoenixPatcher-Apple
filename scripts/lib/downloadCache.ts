import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

export class DownloadCache {
    private pending = new Map<string, Promise<string>>();
    private directory: string;

    constructor(directory: string) {
        this.directory = directory;
    }

    async get(name: string, load: () => Promise<Response>, expected?: { size: number; sha256: string }) {
        if (!/^[a-zA-Z0-9_.-]+$/.test(name)) throw new Error("Invalid cache filename.");
        const path = join(this.directory, name);
        const saved = await stat(path).catch(() => undefined);
        if (saved?.isFile() && (!expected || saved.size === expected.size)) return path;
        const existing = this.pending.get(name);
        if (existing) return existing;
        if (this.pending.size >= 6) throw new Error("Downloads are busy. Please try again shortly.");
        const task = this.store(path, load, expected);
        this.pending.set(name, task);
        try {
            return await task;
        } finally {
            this.pending.delete(name);
        }
    }

    private async store(path: string, load: () => Promise<Response>, expected?: { size: number; sha256: string }) {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        const temporary = path + "." + randomUUID() + ".tmp";
        try {
            const response = await load();
            if (!response.ok || !response.body) {
                await response.body?.cancel();
                throw new Error("The app provider returned HTTP " + response.status);
            }
            const declared = Number(response.headers.get("Content-Length")) || undefined;
            const limit = expected?.size ?? declared ?? 768 * 1024 * 1024;
            if (limit > 768 * 1024 * 1024 || (expected && declared && declared !== expected.size)) {
                await response.body.cancel();
                throw new Error("The provider returned an unexpected app size.");
            }
            const file = await open(temporary, "wx", 0o600);
            const hash = createHash("sha256");
            let size = 0;
            try {
                for await (const chunk of response.body) {
                    size += chunk.byteLength;
                    if (size > limit) throw new Error("The app download exceeds its expected size.");
                    hash.update(chunk);
                    let offset = 0;
                    while (offset < chunk.length) offset += (await file.write(chunk.subarray(offset))).bytesWritten;
                }
                if (!size || (declared && size !== declared) || (expected && size !== expected.size))
                    throw new Error("The app download is incomplete.");
                if (expected && hash.digest("hex") !== expected.sha256)
                    throw new Error("App SHA-256 verification failed.");
                await file.sync();
            } finally {
                await file.close();
            }
            await rename(temporary, path);
            await this.prune(path);
            return path;
        } finally {
            await rm(temporary, { force: true });
        }
    }

    private async prune(current: string) {
        const files = await Promise.all(
            (await readdir(this.directory))
                .filter(name => !name.endsWith(".tmp"))
                .map(async name => {
                    const path = join(this.directory, name);
                    const info = await stat(path).catch(() => undefined);
                    return info?.isFile() ? { name, path, size: info.size, time: info.mtimeMs } : undefined;
                })
        );
        const saved = files.filter(file => file !== undefined).sort((a, b) => a.time - b.time);
        let total = saved.reduce((sum, file) => sum + file.size, 0);
        if (total <= 8 * 1024 ** 3) return;
        for (const file of saved) {
            if (file.path === current || this.pending.has(file.name)) continue;
            await rm(file.path, { force: true });
            total -= file.size;
            if (total <= 6 * 1024 ** 3) break;
        }
    }
}
