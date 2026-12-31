import {
    BlobReader,
    ERR_BAD_FORMAT,
    ERR_EOCDR_NOT_FOUND,
    type FileEntry,
    ZipReader
} from "@zip.js/zip.js/lib/zip-core-native.js";

import { readBundleInfo, supportsVersion } from "../apple/bundle.ts";
import { headerLimit, readArchitectures } from "../apple/executable.ts";

const MiB = 1024 * 1024;

export async function withIpa<T>(
    file: Blob,
    inspect: (files: Map<string, FileEntry>, root: string) => Promise<T>,
    signal?: AbortSignal
) {
    const reader = new ZipReader(new BlobReader(file), {
        signal,
        useWebWorkers: false,
        strictness: "strict",
        checkCrc32: true,
        checkOverlappingEntry: true
    });
    try {
        const files = new Map<string, FileEntry>();
        const apps = new Set<string>();
        const names = new Set<string>();
        let total = 0;
        for await (const entry of reader.getEntriesGenerator()) {
            const name = entry.filename;
            const key = name.normalize("NFC").toLowerCase().replace(/\/$/, "");
            if (/[\\:\p{Cc}]/u.test(name) || names.has(key) || entry.symlink || entry.encrypted) {
                throw new Error("The IPA contains an invalid, duplicate, linked or encrypted entry.");
            }
            names.add(key);
            total += entry.uncompressedSize;
            if (names.size > 100_000 || entry.uncompressedSize > 1024 * MiB || total > 4096 * MiB) {
                throw new Error("This IPA exceeds the supported archive size or file count.");
            }
            const root = /^Payload\/[^/]+\.app\//.exec(name)?.[0];
            if (root) {
                apps.add(root);
                if (!entry.directory) files.set(name, entry);
            }
        }
        const [root] = apps;
        if (apps.size !== 1) throw new Error("Expected one app in the IPA’s Payload folder.");
        return await inspect(files, root);
    } catch (error) {
        if (error instanceof Error && [ERR_BAD_FORMAT, ERR_EOCDR_NOT_FOUND].includes(error.message)) {
            throw new Error("Invalid IPA ZIP archive. Choose an intact .ipa exported by Xcode.", { cause: error });
        }
        throw error;
    } finally {
        await reader.close();
    }
}

async function executableHeader(entry: FileEntry, signal?: AbortSignal) {
    const header = new Uint8Array(Math.min(entry.uncompressedSize, headerLimit));
    let size = 0;
    await entry.getData(
        new WritableStream<Uint8Array>({
            write(chunk) {
                if (size < header.length) header.set(chunk.subarray(0, header.length - size), size);
                size += chunk.length;
                if (size > entry.uncompressedSize) throw new Error("Invalid executable size.");
            }
        }),
        { signal }
    );
    if (size !== entry.uncompressedSize) throw new Error("Incomplete app executable.");
    return header;
}

export async function inspectIpa(file: Blob, osVersion?: string, signal?: AbortSignal) {
    return withIpa(
        file,
        async (files, root) => {
            const plist = files.get(root + "Info.plist");
            if (!plist || !plist.uncompressedSize || plist.uncompressedSize > MiB) {
                throw new Error("The app needs an Info.plist of at most 1 MiB.");
            }
            const info = readBundleInfo(new Uint8Array(await plist.arrayBuffer({ signal })), "ios");
            const compatible = !osVersion || supportsVersion(osVersion, info.minimumOS ?? "0");
            const executable = files.get(root + info.executable);
            if (!executable) throw new Error("The executable named in Info.plist is missing.");
            if (executable.unixMode !== undefined && !executable.executable) {
                throw new Error("The app executable is missing execute permissions.");
            }
            const [architecture] = readArchitectures(
                await executableHeader(executable, signal),
                executable.uncompressedSize,
                "ios"
            );
            const nested = [...files.keys()].map(name => name.slice(root.length));
            const frameworks = nested.filter(name => /^Frameworks\/[^/]+\.framework\/Info\.plist$/.test(name)).length;
            const extensions = nested.filter(name => /^PlugIns\/[^/]+\.appex\/Info\.plist$/.test(name)).length;
            const warnings: string[] = [];
            if (!files.get(root + "embedded.mobileprovision")?.uncompressedSize)
                warnings.push("The app has no embedded provisioning profile. Use a development export.");
            if (!files.get(root + "_CodeSignature/CodeResources")?.uncompressedSize)
                warnings.push("The app’s signature resources are missing.");
            if (!info.minimumOS) warnings.push("The app does not declare a minimum iOS version.");
            if (!compatible) warnings.push(`This build requires iOS ${info.minimumOS} or later.`);
            return { ...info, architecture, frameworks, extensions, warnings };
        },
        signal
    );
}

export type IpaReport = Awaited<ReturnType<typeof inspectIpa>>;
