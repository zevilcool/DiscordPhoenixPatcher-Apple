import type { FileEntry } from "@zip.js/zip.js/lib/zip-core-native.js";

import { readThinCode } from "../apple/executable.ts";
import { type Bytes, streamBytes } from "../shared/binary.ts";
import { type Entry, compressFile, pack, storeBytes } from "../shared/zip.ts";
import { ipaPatchTargets, patchExecutable, withIpa } from "./archive.ts";
import { type Bundle, signingBundles } from "./bundles.ts";
import { notificationReport, type PushNotificationReport } from "./notifications.ts";
import { type Profile, readProfile, selectProfiles, signingEntitlements } from "./profiles.ts";
import { patchIosStartup } from "./startup.ts";
import init, { Executable, Identity, Resources, verify_profile } from "./wasm/ios_signing.js";

export interface SigningFiles {
    certificate: File;
    password: string;
    profiles: File[];
    device: string;
}

export interface SignatureReport {
    development: boolean;
    enterprise: boolean;
    expires: number;
    deviceChecked: boolean;
    notifications: PushNotificationReport;
}

interface Seal {
    root: string;
    resources: Resources;
}

const empty = new Uint8Array();
const MiB = 1024 * 1024;

async function unlock(options: SigningFiles) {
    const file = options.certificate;
    if (!/\.(p12|pfx)$/i.test(file.name) || !file.size || file.size > 4 * MiB) {
        throw new Error("Choose a .p12 or .pfx file of up to 4 MiB.");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
        return new Identity(bytes, options.password);
    } finally {
        bytes.fill(0);
        options.password = "";
    }
}

async function loadProfiles(files: File[], identity: Identity) {
    if (!files.length || files.length > 64 || files.reduce((sum, file) => sum + file.size, 0) > 16 * MiB) {
        throw new Error("Select up to 64 provisioning profiles totaling at most 16 MiB.");
    }
    const profiles: Profile[] = [];
    for (const file of files) {
        if (!/\.mobileprovision$/i.test(file.name) || !file.size || file.size > 4 * MiB) {
            throw new Error("Choose .mobileprovision files of up to 4 MiB each.");
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        try {
            profiles.push(readProfile(bytes, verify_profile(bytes), identity));
        } catch (cause) {
            const reason = cause instanceof Error ? cause.message : "Could not verify this profile.";
            throw new Error(`${file.name} — ${reason}`, { cause });
        }
    }
    return profiles;
}

async function streamFile(entry: FileEntry, consume: (chunk: Uint8Array) => void) {
    let size = 0;
    await entry.getData(
        new WritableStream<Uint8Array>({
            write(chunk) {
                size += chunk.length;
                if (size > entry.uncompressedSize) throw new Error("Invalid entry size in the IPA.");
                consume(chunk);
            }
        })
    );
    if (size !== entry.uncompressedSize) throw new Error("Incomplete entry in the IPA.");
}

async function copyResource(ipa: Blob, entry: FileEntry, seals: Seal[]): Promise<Entry> {
    const { filename: name, compressedSize, uncompressedSize: size, compressionMethod: method, crc32: crc } = entry;
    if ((method !== 0 && method !== 8) || crc === undefined) throw new Error(`Unsupported ZIP entry in ${name}.`);
    const header = new Uint8Array(4);
    let count = 0;
    await streamFile(entry, chunk => {
        if (count < header.length) {
            header.set(chunk.subarray(0, header.length - count), count);
            count += chunk.length;
        }
        for (const { resources } of seals) resources.update(chunk);
    });
    const magic = new DataView(header.buffer).getUint32(0);
    if ([0xcffaedfe, 0xcefaedfe, 0xfeedface, 0xfeedfacf, 0xcafebabe, 0xcafebabf].includes(magic)) {
        throw new Error(`Unsupported executable location in ${name}.`);
    }
    for (const { root, resources } of seals) resources.finish_file(name.slice(root.length));
    // Reuse the compressed bytes only after zip.js has checked their size and CRC.
    const start = entry.localDirectory?.dataOffset;
    if (start === undefined || start + compressedSize > ipa.size)
        throw new Error("Invalid resource offset in the IPA.");
    const body = ipa.slice(start, start + compressedSize);
    return { name, method, crc, size, body, unixMode: entry.executable ? 0o100755 : 0o100644 };
}

function metadata(name: string, bytes: Bytes, seals: Seal[]) {
    for (const { root, resources } of seals) {
        resources.update(bytes);
        resources.finish_file(name.slice(root.length));
    }
    return storeBytes(name, bytes, 0o100644);
}

interface BundleSignature {
    id: string;
    info: Bytes;
    resources: Bytes;
    profile?: Profile;
}

async function signCode(
    entry: FileEntry,
    memory: WebAssembly.Memory,
    identity: Identity,
    parents: Seal[],
    status: (text: string) => void,
    bundle?: BundleSignature,
    patchCode?: (bytes: Bytes) => void
) {
    const id = bundle?.id ?? entry.filename.split("/").at(-1)!;
    status("Reading " + id + "…");
    const code = new Executable(entry.uncompressedSize);
    try {
        await streamFile(entry, chunk => code.append(chunk));
        const bytes = new Uint8Array(memory.buffer, code.address(), entry.uncompressedSize);
        const { signature } = readThinCode(bytes, bytes.length, "ios", !bundle?.profile);
        patchCode?.(bytes);
        const existing = signature?.length ? code.entitlements(signature.offset) : empty;
        if (!bundle?.profile && existing.length) throw new Error("Libraries with entitlements are unsupported.");
        const xml = bundle?.profile ? signingEntitlements(bundle.profile, id, existing) : empty;
        const notifications = notificationReport(existing, xml);
        status("Signing " + id + "…");
        const length = code.sign(identity, id, bundle?.info ?? empty, bundle?.resources ?? empty, xml);
        for (const { root, resources } of parents) code.seal(resources, entry.filename.slice(root.length));
        status("Compressing " + id + "…");
        // Keep the WASM buffer alive until compression finishes. Allocations can detach older views.
        const packed = await compressFile(
            entry.filename,
            streamBytes(new Uint8Array(memory.buffer, code.address(), length)),
            0o100755
        );
        return { entry: packed, notifications };
    } finally {
        code.free();
    }
}

export async function signIpa(
    ipa: Blob,
    version: string,
    patch: boolean,
    options: SigningFiles,
    status: (text: string) => void
) {
    status("Loading the on-device signer…");
    const { memory } = await init();
    status("Checking the signing certificate…");
    const identity = await unlock(options);
    try {
        status("Verifying the provisioning profiles…");
        const profiles = await loadProfiles(options.profiles, identity);
        return await withIpa(ipa, async (files, root) => {
            status("Checking the app and extensions…");
            const { main, ids, report } = await signingBundles(files, root, version, ipa);
            const selected = selectProfiles(profiles, ids, options.device);
            const patches = new Map<FileEntry, (bytes: Bytes) => void>();
            if (patch) {
                const { target, startup } = ipaPatchTargets(files, root, main.executable);
                patches.set(target, bytes => {
                    status("Patching the Phoenix access gate…");
                    patchExecutable(bytes);
                });
                if (startup) {
                    patches.set(startup, bytes => {
                        status("Patching iPhone startup…");
                        patchIosStartup(bytes);
                    });
                }
            }
            const entries: Entry[] = [];
            async function signBundle(bundle: Bundle, parents: Seal[]): Promise<PushNotificationReport> {
                const resources = new Resources();
                const seals = [...parents, { root: bundle.root, resources }];
                try {
                    for (const child of bundle.children) await signBundle(child, seals);
                    for (const library of bundle.libraries) {
                        const signed = await signCode(
                            library,
                            memory,
                            identity,
                            seals,
                            status,
                            undefined,
                            patches.get(library)
                        );
                        entries.push(signed.entry);
                    }
                    const { root, id, info } = bundle;
                    const profile = bundle.framework ? undefined : selected.get(id);
                    entries.push(metadata(root + "Info.plist", info, seals));
                    if (profile) entries.push(metadata(root + "embedded.mobileprovision", profile.bytes, seals));
                    for (const [i, file] of bundle.resources.entries()) {
                        if (i % 100 === 0) status(`Checking ${id} resources (${i + 1} of ${bundle.resources.length})…`);
                        entries.push(await copyResource(ipa, file, seals));
                    }
                    const manifest = new Uint8Array(resources.build());
                    entries.push(metadata(root + "_CodeSignature/CodeResources", manifest, parents));
                    const signed = await signCode(
                        bundle.executable,
                        memory,
                        identity,
                        parents,
                        status,
                        { id, info, resources: manifest, profile },
                        patches.get(bundle.executable)
                    );
                    entries.push(signed.entry);
                    return signed.notifications;
                } finally {
                    resources.free();
                }
            }
            const notifications = await signBundle(main, []);
            status("Packaging the signed IPA…");
            const { files: body, directory, end } = pack(entries);
            const blob = new Blob([body, directory, end], { type: "application/octet-stream" });
            const expires = Math.min(identity.expires, ...Array.from(selected.values(), p => p.expires));
            if (expires <= Date.now()) throw new Error("The profile or signing certificate has expired.");
            const enterprise = Array.from(selected.values()).every(profile => profile.enterprise);
            const signature: SignatureReport = {
                development: identity.development,
                enterprise,
                expires,
                deviceChecked: !!options.device.trim() && !enterprise,
                notifications
            };
            return { blob, report, signature };
        });
    } finally {
        identity.free();
    }
}
