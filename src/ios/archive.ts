import {
    BlobReader,
    type Entry as ZipEntry,
    ERR_BAD_FORMAT,
    ERR_EOCDR_NOT_FOUND,
    type FileEntry,
    ZipReader
} from "@zip.js/zip.js/lib/zip-core-native.js";

import { readBundleInfo, supportsVersion } from "../apple/bundle.ts";
import { headerLimit, readArchitectures, readThinCode } from "../apple/executable.ts";
import { patchPhoenixHost } from "../native/host.ts";
import { type Bytes, streamBytes } from "../shared/binary.ts";
import { type Entry, compressFile, pack, storeBytes, storeFile } from "../shared/zip.ts";
import { iphoneDeviceWarnings, prepareIphoneInfo } from "./compatibility.ts";
import { patchIosStartup } from "./startup.ts";

const MiB = 1024 * 1024;

export async function withIpa<T>(
    file: Blob,
    inspect: (files: Map<string, FileEntry>, root: string, entries: ZipEntry[]) => Promise<T>,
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
        const entries: ZipEntry[] = [];
        const apps = new Set<string>();
        const names = new Set<string>();
        let total = 0;
        for await (const entry of reader.getEntriesGenerator()) {
            entries.push(entry);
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
        return await inspect(files, root, entries);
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

async function readApp(
    file: Blob,
    files: Map<string, FileEntry>,
    root: string,
    osVersion?: string,
    signal?: AbortSignal,
    prepare = false
) {
    const plist = files.get(root + "Info.plist");
    if (!plist || !plist.uncompressedSize || plist.uncompressedSize > MiB) {
        throw new Error("The app needs an Info.plist of at most 1 MiB.");
    }
    const original = new Uint8Array(await plist.arrayBuffer({ signal }));
    const prepared = prepare
        ? await prepareIphoneInfo(file, original)
        : { info: original, warnings: iphoneDeviceWarnings(original) };
    const info = readBundleInfo(prepared.info, "ios");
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
    const warnings: string[] = [...prepared.warnings];
    if (!files.get(root + "embedded.mobileprovision")?.uncompressedSize)
        warnings.push("The app has no embedded provisioning profile. Use a development export.");
    if (!files.get(root + "_CodeSignature/CodeResources")?.uncompressedSize)
        warnings.push("The app’s signature resources are missing.");
    if (!info.minimumOS) warnings.push("The app does not declare a minimum iOS version.");
    if (!compatible) warnings.push(`This build requires iOS ${info.minimumOS} or later.`);
    const report = { ...info, architecture, frameworks, extensions, warnings };
    return { report, executable, plist, info: prepared.info, changedInfo: prepared.info !== original };
}

export async function inspectIpa(file: Blob, osVersion?: string, signal?: AbortSignal) {
    return withIpa(file, async (files, root) => (await readApp(file, files, root, osVersion, signal)).report, signal);
}

export type IpaReport = Awaited<ReturnType<typeof inspectIpa>>;

async function entryBytes(entry: FileEntry, signal?: AbortSignal) {
    const bytes = new Uint8Array(entry.uncompressedSize);
    let size = 0;
    await entry.getData(
        new WritableStream<Uint8Array>({
            write(chunk) {
                if (size + chunk.length > bytes.length) throw new Error("Invalid executable size.");
                bytes.set(chunk, size);
                size += chunk.length;
            }
        }),
        { signal }
    );
    if (size !== bytes.length) throw new Error("Incomplete app executable.");
    return bytes;
}

async function storeEntry(ipa: Blob, entry: ZipEntry, signal?: AbortSignal): Promise<Entry> {
    const mode = entry.unixMode ?? (entry.directory ? 0o040755 : 0o100644);
    if (entry.directory) return storeFile(entry.filename, new Blob().stream(), mode);
    let size = 0;
    await entry.getData(
        new WritableStream<Uint8Array>({
            write(chunk) {
                size += chunk.length;
                if (size > entry.uncompressedSize) throw new Error("Invalid IPA entry size.");
            }
        }),
        { signal }
    );
    const start = entry.localDirectory?.dataOffset;
    if (
        size !== entry.uncompressedSize ||
        start === undefined ||
        start + entry.compressedSize > ipa.size ||
        entry.crc32 === undefined ||
        ![0, 8].includes(entry.compressionMethod)
    )
        throw new Error("Invalid compressed IPA entry.");
    return {
        name: entry.filename,
        method: entry.compressionMethod,
        crc: entry.crc32,
        size,
        body: ipa.slice(start, start + entry.compressedSize),
        unixMode: mode
    };
}

export function patchExecutable(bytes: Bytes) {
    try {
        return patchPhoenixHost(bytes, "arm64-v8a").offsets;
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`Could not remove the Phoenix account restriction: ${reason}`, { cause: error });
    }
}

export function ipaPatchTargets(files: Map<string, FileEntry>, root: string, executable: FileEntry) {
    const framework = files.get(root + "Frameworks/PhoenixFatClient.framework/PhoenixFatClient");
    const target = framework ?? executable;
    const startup = framework
        ? files.get(root + "Frameworks/DiscordExtensionShared.framework/DiscordExtensionShared")
        : undefined;
    if (framework && !startup) throw new Error("The Phoenix build is missing its startup framework.");
    return { target, startup, framework: !!framework };
}

export async function patchIpa(file: Blob, osVersion?: string, signal?: AbortSignal, status?: (text: string) => void) {
    return withIpa(
        file,
        async (files, root, allEntries) => {
            const { report, executable, plist, info, changedInfo } = await readApp(
                file,
                files,
                root,
                osVersion,
                signal,
                true
            );
            const { target, startup, framework } = ipaPatchTargets(files, root, executable);
            let offsets: number[] = [];
            const entries: Entry[] = [];
            for (const [i, entry] of allEntries.entries()) {
                if (entry === plist && changedInfo) {
                    status?.("Preparing the verified source’s iPhone device metadata…");
                    entries.push(storeBytes(entry.filename, info, entry.unixMode ?? 0o100644));
                } else if (entry.filename === target.filename || entry.filename === startup?.filename) {
                    if (entry.directory) throw new Error("Expected an IPA executable file.");
                    status?.(entry === target ? "Patching the Phoenix access gate…" : "Patching iPhone startup…");
                    const bytes = await entryBytes(entry, signal);
                    readThinCode(bytes, bytes.length, "ios", framework);
                    if (entry === target) offsets = patchExecutable(bytes);
                    else patchIosStartup(bytes);
                    entries.push(await compressFile(entry.filename, streamBytes(bytes), entry.unixMode ?? 0o100755));
                } else {
                    if (i % 25 === 0)
                        status?.("Checking and packaging app files (" + (i + 1) + " of " + allEntries.length + ")…");
                    entries.push(await storeEntry(file, entry, signal));
                }
            }
            const { files: body, directory, end } = pack(entries);
            return {
                blob: new Blob([body, directory, end], { type: "application/zip" }),
                report,
                offsets
            };
        },
        signal
    );
}
