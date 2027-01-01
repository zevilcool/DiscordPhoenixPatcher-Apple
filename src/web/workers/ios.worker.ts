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
    let step = "Opening the IPA…";
    const status = (text: string) => {
        step = text;
        notify({ status: text });
    };
    try {
        if (signing) {
            notify(await signIpa(ipa, version, patch, signing, status));
        } else if (patch) {
            const { report, blob } = await patchIpa(ipa, version, undefined, status);
            notify({ report, blob });
        } else {
            notify({ report: await inspectIpa(ipa, version) });
        }
    } catch (cause) {
        const reason = cause instanceof Error ? cause.message : "Could not process this IPA.";
        notify({ error: reason + " Last step: " + step });
    } finally {
        if (signing) signing.password = "";
    }
};
