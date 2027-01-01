import { desktopZip } from "../../desktop/archive.ts";
import type { platforms, architectures } from "../../desktop/download.ts";
import { apiUrl } from "../browser/api.ts";

export interface DesktopRequest {
    platform: keyof typeof platforms;
    arch: keyof typeof architectures;
    experiments: boolean;
    original?: boolean;
}

export type DesktopMessage =
    | { status: string; completed?: number }
    | { warning: string }
    | { error: string }
    | { zip: Blob; filename: string };

self.onmessage = async ({ data }: MessageEvent<DesktopRequest>) => {
    try {
        let nextProgress = 0;
        let previousStatus = "";
        const query = new URLSearchParams({ platform: data.platform, arch: data.arch });
        const response = await fetch(apiUrl("/api/desktop?" + query), { credentials: "omit" });
        if (!response.ok) {
            throw new Error((await response.text()) || `Desktop download failed (HTTP ${response.status}).`);
        }
        const filename = response.headers.get("X-Zip-Filename");
        if (!filename) {
            throw new Error("Missing desktop download filename.");
        }
        if (!response.body) {
            throw new Error("Missing desktop download body.");
        }
        const zip = await desktopZip(response.body, data.platform, data.arch, {
            compress: true,
            original: data.original,
            experiments: data.experiments,
            onProgress: ({ status, completed }) => {
                if (status !== previousStatus || performance.now() >= nextProgress) {
                    self.postMessage({ status, completed } satisfies DesktopMessage);
                    previousStatus = status;
                    nextProgress = performance.now() + 250;
                }
            },
            onWarning: warning => {
                self.postMessage({ warning } satisfies DesktopMessage);
            }
        });
        const output = data.original ? filename.replace(/\.zip$/, "-original.zip") : filename;
        self.postMessage({ zip, filename: output } satisfies DesktopMessage);
    } catch (error) {
        self.postMessage({
            error: error instanceof Error ? error.message : "Could not package the desktop app."
        } satisfies DesktopMessage);
    }
};
