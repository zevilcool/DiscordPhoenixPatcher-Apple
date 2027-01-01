import type { FileEntry } from "@zip.js/zip.js/lib/zip-core-native.js";
import { parse } from "plist";

import { bundleCode, dictionary, readBundleInfo, supportsVersion } from "../apple/bundle.ts";
import type { Bytes } from "../shared/binary.ts";
import { iphoneDeviceWarnings, prepareIphoneInfo } from "./compatibility.ts";

export interface Bundle {
    root: string;
    id: string;
    info: Bytes;
    executable: FileEntry;
    framework: boolean;
    children: Bundle[];
    libraries: FileEntry[];
    resources: FileEntry[];
}

function bundleRoot(app: string, path: string) {
    const relative = path.slice(app.length);
    const nested = /^(?:PlugIns\/[^/]+\.appex\/)?(?:Frameworks\/[^/]+\.framework\/)?/.exec(relative)![0];
    const name = relative.slice(nested.length);
    if (/(?:^|\/)[^/]+\.(app|appex|xpc|framework)\//i.test(name)) {
        throw new Error(`Unsupported nested code in ${relative}. Use an iOS export without Watch apps or App Clips.`);
    }
    return app + nested;
}

async function readBundle(root: string, files: Map<string, FileEntry>, app: string, version: string): Promise<Bundle> {
    const plist = files.get(root + "Info.plist");
    if (!plist?.uncompressedSize || plist.uncompressedSize > 1024 * 1024) {
        throw new Error(`Missing or oversized Info.plist in ${root}.`);
    }
    const info = new Uint8Array(await plist.arrayBuffer());
    const framework = root.endsWith(".framework/");
    const properties = dictionary(parse(info));
    const metadata = bundleCode(properties, "ios", framework ? "FMWK" : root === app ? "APPL" : "XPC!");
    const minimum = properties.MinimumOSVersion;
    if (minimum !== undefined && (typeof minimum !== "string" || !/^\d+(?:\.\d+){0,2}$/.test(minimum))) {
        throw new Error(`Invalid MinimumOSVersion for ${metadata.id}.`);
    }
    if (version && minimum && !supportsVersion(version, minimum)) {
        throw new Error(`${metadata.id} requires iOS ${minimum} or later.`);
    }
    const executable = files.get(root + metadata.executable);
    if (
        !executable?.uncompressedSize ||
        /^(Info\.plist|embedded\.mobileprovision|_CodeSignature)$/i.test(metadata.executable)
    ) {
        throw new Error(`Missing or invalid executable for ${metadata.id}.`);
    }
    return { root, id: metadata.id, info, executable, framework, children: [], libraries: [], resources: [] };
}

export async function signingBundles(files: Map<string, FileEntry>, app: string, version: string, ipa?: Blob) {
    if (version) supportsVersion(version, "0");
    const main = await readBundle(app, files, app, version);
    const prepared = ipa
        ? await prepareIphoneInfo(ipa, main.info)
        : { info: main.info, warnings: iphoneDeviceWarnings(main.info) };
    main.info = prepared.info;
    const metadata = readBundleInfo(main.info, "ios");
    const bundles = new Map([[app, main]]);
    const ids = new Set([main.id]);
    const paths = new Map<string, string>();
    for (const [path, entry] of files) {
        const key = path.normalize("NFC").toLowerCase();
        if (paths.get(key) === "directory") throw new Error("A bundle path is both a file and a directory.");
        paths.set(key, "file");
        for (let end = key.indexOf("/"); end >= 0; end = key.indexOf("/", end + 1)) {
            const parent = key.slice(0, end);
            if (paths.get(parent) === "file") throw new Error("A bundle path is both a file and a directory.");
            paths.set(parent, "directory");
        }
        const root = bundleRoot(app, path);
        let bundle = bundles.get(root);
        if (!bundle) {
            bundle = await readBundle(root, files, app, version);
            bundles.set(root, bundle);
            if (!bundle.framework) {
                if (ids.has(bundle.id) || !bundle.id.startsWith(main.id + ".")) {
                    throw new Error(`Invalid or duplicate extension bundle ID ${bundle.id}.`);
                }
                ids.add(bundle.id);
            }
        }
        const name = path.slice(root.length);
        if (
            entry === bundle.executable ||
            name === "Info.plist" ||
            name.startsWith("_CodeSignature/") ||
            name === "embedded.mobileprovision"
        )
            continue;
        if (/^(?:_CodeSignature|Info\.plist|embedded\.mobileprovision)(?:\/|$)/i.test(name)) {
            throw new Error(`Unexpected signing metadata in ${root}.`);
        }
        if (/^(?:Frameworks\/)?[^/]+\.dylib$/i.test(name)) bundle.libraries.push(entry);
        else bundle.resources.push(entry);
    }
    for (const bundle of bundles.values()) {
        if (bundle === main) continue;
        const parent = bundle.framework ? bundle.root.slice(0, bundle.root.lastIndexOf("Frameworks/")) : app;
        const owner = bundles.get(parent);
        if (!owner) throw new Error(`Missing bundle containing ${bundle.id}.`);
        owner.children.push(bundle);
    }
    const frameworks = bundles.size - ids.size;
    const warnings = [
        ...prepared.warnings,
        ...(metadata.minimumOS ? [] : ["The app does not declare a minimum iOS version."])
    ];
    const report = { ...metadata, architecture: "arm64" as const, extensions: ids.size - 1, frameworks, warnings };
    return { main, ids: [...ids], report };
}
