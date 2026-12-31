import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";

import { type vesktopAsset, vesktopSource, vesktopVersion } from "../../src/desktop/vesktop.ts";
import type { Progress } from "../../src/shared/progress.ts";
import { checkOutput, publishFile } from "./output.ts";
import { trackBytes } from "./progress.ts";

type Asset = ReturnType<typeof vesktopAsset>;

async function fetchAsset({ url, filename, size }: Asset, signal?: AbortSignal) {
    if (
        !/^Vesktop-[\w.-]+$/.test(filename) ||
        url !== `${vesktopSource}/releases/download/v${vesktopVersion}/${filename}`
    )
        throw new Error("Unexpected Vesktop release URL.");

    const options = { redirect: "manual", signal } as const;
    let response = await fetch(url, options);
    if (response.status === 302) {
        await response.body?.cancel();
        const target = new URL(response.headers.get("location") ?? "", url);
        if (
            target.origin !== "https://release-assets.githubusercontent.com" ||
            target.username ||
            target.password ||
            !target.pathname.startsWith("/github-production-release-asset/621059019/")
        )
            throw new Error("Unexpected redirect for the Vesktop release.");
        response = await fetch(target, options);
    }
    if (response.status !== 200 || !response.body) {
        await response.body?.cancel();
        throw new Error(`Vesktop download returned HTTP ${response.status}.`);
    }
    const length = response.headers.get("content-length");
    if (length !== null && Number(length) !== size) {
        await response.body.cancel();
        throw new Error("Vesktop download size differs from the release.");
    }
    return response.body;
}

export async function downloadVesktop(
    asset: Asset,
    destination: string,
    {
        force = false,
        signal,
        onProgress
    }: {
        force?: boolean;
        signal?: AbortSignal;
        onProgress?: (progress: Progress) => void;
    } = {}
) {
    checkOutput(destination, force);
    const directory = await mkdtemp(join(dirname(destination), ".vesktop-"));
    try {
        const staging = join(directory, "download");
        const body = await fetchAsset(asset, signal);
        const hash = createHash("sha256");
        let received = 0;
        const checked = body.pipeThrough(
            trackBytes(
                completed => {
                    if (completed > asset.size) throw new Error("Vesktop download exceeds the release size.");
                    received = completed;
                    onProgress?.({ status: `Downloading ${asset.filename}`, completed, total: asset.size });
                },
                chunk => hash.update(chunk)
            )
        );
        await pipeline(checked, createWriteStream(staging), { signal });
        if (received !== asset.size) throw new Error("Incomplete Vesktop download.");
        if (hash.digest("hex") !== asset.sha256) throw new Error("Vesktop download failed SHA-256 verification.");
        signal?.throwIfAborted();
        await publishFile(staging, destination, force);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}
