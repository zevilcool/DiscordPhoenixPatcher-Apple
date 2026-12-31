import { DOMParser } from "@xmldom/xmldom";

import { type IpaReport, inspectIpa, patchIpa } from "../../ios/archive.ts";
import { type SignatureReport, type SigningFiles, signIpa } from "../../ios/sign.ts";

export interface IosRequest {
    ipa: File;
    version: string;
    patch: boolean;
    signing?: SigningFiles;
}

export type IosMessage =
    | { status: string }
    | { error: string }
    | { report: IpaReport; blob?: Blob; signature?: SignatureReport };

// plist's browser reader expects a DOMParser, which Web Workers don't provide.
Object.assign(globalThis, { DOMParser });

function notify(message: IosMessage) {
    self.postMessage(message);
}

self.onmessage = async ({ data }: MessageEvent<IosRequest>) => {
    const { ipa, version, patch, signing } = data;
    try {
        if (signing) {
            notify(await signIpa(ipa, version, patch, signing, status => notify({ status })));
        } else if (patch) {
            const { report, blob } = await patchIpa(ipa, version);
            notify({ report, blob });
        } else {
            notify({ report: await inspectIpa(ipa, version) });
        }
    } catch (cause) {
        if (cause instanceof WebAssembly.RuntimeError || cause instanceof RangeError) {
            notify({ error: "The browser could not process this archive. Check the files or try a smaller build." });
        } else {
            notify({ error: cause instanceof Error ? cause.message : "Could not process this IPA." });
        }
    } finally {
        if (signing) signing.password = "";
    }
};
