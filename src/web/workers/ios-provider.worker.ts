import { DOMParser } from "@xmldom/xmldom";

import { patchIpa } from "../../ios/archive.ts";
import { iosSource } from "../../ios/provider.ts";
import { apiUrl } from "../browser/api.ts";
import { fetchApp } from "../browser/download.ts";

Object.assign(globalThis, { DOMParser });

export type ProviderMessage = { status: string } | { error: string } | { blob: Blob; filename: string };

self.onmessage = async () => {
    const status = (status: string) => self.postMessage({ status } satisfies ProviderMessage);
    try {
        status("Fetching the source IPA from the provider…");
        const source = await fetchApp(apiUrl("/api/ios"), iosSource, status);
        status("Checking the IPA and preparing the patch…");
        const { blob } = await patchIpa(source, undefined, undefined, status);
        self.postMessage({
            blob,
            filename: iosSource.outputFilename
        } satisfies ProviderMessage);
    } catch (cause) {
        self.postMessage({
            error: cause instanceof Error ? cause.message : "Could not prepare the iPhone app."
        } satisfies ProviderMessage);
    }
};
