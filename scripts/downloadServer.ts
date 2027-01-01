import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

import { downloadSplit } from "../src/android/download.ts";
import { architectures, densities, languages, latestAlpha } from "../src/android/splits.ts";
import { downloadDesktopPackage, getDesktopPackage, isArchitecture, isPlatform } from "../src/desktop/download.ts";
import { iosSource } from "../src/ios/provider.ts";
import { DownloadCache } from "./lib/downloadCache.ts";

const splits = new Set([
    "base",
    ...[architectures, densities, languages].flatMap(group => Object.keys(group).map(key => "config." + key))
]);
const exposed = "X-Zip-Filename, X-APK-Size, X-Source-SHA256, Content-Range, Content-Length";

export function downloadServer(directory = join(homedir(), ".cache/phoenix-downloads")) {
    const cache = new DownloadCache(directory);
    let alpha: { version: number; expires: number } | undefined;
    async function currentAlpha() {
        if (!alpha || Date.now() >= alpha.expires)
            alpha = { version: await latestAlpha(), expires: Date.now() + 60_000 };
        return alpha.version;
    }
    return createServer(async (request, response) => {
        const origin = request.headers.origin;
        if (
            origin &&
            origin !== "https://zevilcool.github.io" &&
            origin !== "https://phoenix-api.long-har.boxd.sh" &&
            !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
        ) {
            response.writeHead(403).end("This website is not allowed to use the download service.");
            return;
        }
        if (origin) response.setHeader("Access-Control-Allow-Origin", origin);
        response.setHeader("Vary", "Origin");
        response.setHeader("Access-Control-Expose-Headers", exposed);
        response.setHeader("X-Content-Type-Options", "nosniff");
        if (request.method === "OPTIONS") {
            response
                .writeHead(204, {
                    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
                    "Access-Control-Allow-Headers": "Range",
                    "Access-Control-Max-Age": "86400"
                })
                .end();
            return;
        }
        if (request.method !== "GET" && request.method !== "HEAD") {
            response.writeHead(405, { Allow: "GET, HEAD, OPTIONS" }).end("Use GET.");
            return;
        }
        const url = new URL(request.url ?? "/", "http://localhost");
        try {
            let path: string;
            let brotli = false;
            if (url.pathname === "/health") {
                response
                    .writeHead(200, { "Content-Type": "application/json" })
                    .end(JSON.stringify({ status: "ok", platforms: ["ios", "android", "win", "osx", "linux"] }));
                return;
            }
            if (url.pathname === "/api/android/latest") {
                const version = await currentAlpha();
                response
                    .writeHead(200, { "Content-Type": "application/json", "Cache-Control": "public, max-age=60" })
                    .end(JSON.stringify({ version }));
                return;
            }
            if (url.pathname === "/api/ios") {
                path = await cache.get(
                    "ios-" + iosSource.sha256 + ".ipa",
                    () => fetch(iosSource.url, { signal: AbortSignal.timeout(240_000) }),
                    iosSource
                );
                response.setHeader("Content-Type", "application/octet-stream");
                response.setHeader("X-Source-SHA256", iosSource.sha256);
            } else if (url.pathname === "/api/desktop") {
                const platform = url.searchParams.get("platform") ?? "";
                const arch = url.searchParams.get("arch") ?? "";
                if (!isPlatform(platform) || !isArchitecture(arch)) {
                    response.writeHead(400).end("Choose a supported desktop platform and architecture.");
                    return;
                }
                const source = await getDesktopPackage(platform, arch, AbortSignal.timeout(30_000));
                path = await cache.get(
                    source.sha256 + ".distro",
                    async () => {
                        const result = await downloadDesktopPackage(source, AbortSignal.timeout(240_000));
                        return new Response(result.body, { headers: { "Content-Length": String(result.size) } });
                    },
                    source
                );
                response.setHeader("Content-Type", "application/x-tar");
                response.setHeader("X-Zip-Filename", source.filename);
                response.setHeader("X-Source-SHA256", source.sha256);
                brotli = true;
                response.setHeader("Content-Encoding", "br");
            } else if (url.pathname === "/api/download") {
                const version = url.searchParams.get("version") ?? "";
                const split = url.searchParams.get("split") ?? "";
                if (!/^\d{1,10}$/.test(version) || !splits.has(split)) {
                    response.writeHead(400).end("Invalid Android version or split.");
                    return;
                }
                if (Number(version) !== (await currentAlpha())) {
                    response.writeHead(400).end("The Android alpha changed. Start the download again.");
                    return;
                }
                path = await cache.get("android-" + version + "-" + split + ".apk", () =>
                    downloadSplit(Number(version), split, { signal: AbortSignal.timeout(240_000) })
                );
                response.setHeader("Content-Type", "application/vnd.android.package-archive");
                response.setHeader("X-APK-Size", (await stat(path)).size);
            } else {
                response.writeHead(404).end("Unknown download endpoint.");
                return;
            }
            response.setHeader("Cache-Control", "public, max-age=3600");
            const size = (await stat(path)).size;
            let start = 0;
            let end = size - 1;
            if (request.headers.range && !brotli) {
                const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range);
                start = range ? Number(range[1]) : -1;
                end = range?.[2] ? Number(range[2]) : end;
                if (start < 0 || start > end || end >= size) {
                    response.writeHead(416, { "Content-Range": "bytes */" + size }).end();
                    return;
                }
                response.statusCode = 206;
                response.setHeader("Cache-Control", "no-store");
                response.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + size);
            }
            response.setHeader("Content-Length", end - start + 1);
            if (request.method === "HEAD") {
                response.end();
                return;
            }
            const stream = createReadStream(path, { start, end });
            await pipeline(stream, response);
        } catch (error) {
            if (response.destroyed) return;
            if (response.headersSent) {
                response.destroy();
                return;
            }
            response.removeHeader("Content-Encoding");
            response.removeHeader("Content-Length");
            response
                .writeHead(502, { "Content-Type": "text/plain", "Cache-Control": "no-store" })
                .end(error instanceof Error ? error.message : "The app provider could not be reached.");
        }
    });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const port = Number(process.env.PHOENIX_DOWNLOAD_PORT ?? 8788);
    downloadServer(process.env.PHOENIX_DOWNLOAD_CACHE).listen(port, "0.0.0.0", () =>
        console.log("Phoenix download service listening on " + port)
    );
}
