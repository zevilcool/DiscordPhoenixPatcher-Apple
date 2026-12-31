import { openAsBlob } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

import { parse } from "plist";

import { dictionary, readBundleInfo } from "../../src/apple/bundle.ts";
import { headerLimit, type MacArchitecture, readArchitectures } from "../../src/apple/executable.ts";
import { macTools, verifySignature } from "./apple.ts";

export async function findProduct(directory: string, extension?: ".app") {
    const files = await readdir(directory, { withFileTypes: true });
    const matches = files.filter(
        entry =>
            (entry.name.endsWith(".app") && entry.isDirectory()) ||
            (!extension && entry.name.endsWith(".ipa") && entry.isFile())
    );
    if (matches.length !== 1) throw new Error(`Expected one ${extension ?? ".app or .ipa"} in the output folder.`);
    return join(directory, matches[0].name);
}

async function checkExecutable(path: string) {
    const file = await lstat(path);
    if (!file.isFile() || (process.platform !== "win32" && !(file.mode & 0o111))) {
        throw new Error(`Expected an executable file with execute permission at ${path}.`);
    }
}

async function metadata(path: string) {
    const file = await openAsBlob(path);
    if (file.size > 8 * 1024 * 1024) throw new Error("Oversized Mac bundle metadata.");
    return new Uint8Array(await file.arrayBuffer());
}

async function checkNestedCode(contents: string) {
    const resources = dictionary(parse(await metadata(join(contents, "_CodeSignature", "CodeResources"))));
    const entries = dictionary(resources.files2);
    let helpers = 0;
    let frameworks = 0;
    for (const [name, entry] of Object.entries(entries)) {
        if (!name.startsWith("Helpers/") && !name.startsWith("Frameworks/")) continue;
        if (name.split("/").some(part => !part || part === ".." || part === ".") || /[\\:\0]/.test(name)) {
            throw new Error("Unexpected path in the Mac app’s resource manifest.");
        }
        const resource = dictionary(entry);
        if (!resource.cdhash || resource.optional) continue;
        const path = join(contents, name);
        if (name.endsWith(".app")) {
            const info = readBundleInfo(await metadata(join(path, "Contents/Info.plist")), "osx");
            await checkExecutable(join(path, "Contents/MacOS", info.executable));
            helpers++;
        } else if (name.endsWith(".framework")) {
            if (!(await lstat(path)).isDirectory()) throw new Error(`Missing framework ${name}.`);
            frameworks++;
        } else if (name.endsWith(".dylib")) {
            if (!(await lstat(path)).isFile()) throw new Error(`Missing library ${name}.`);
        }
    }
    return { helpers, frameworks };
}

export async function inspectMac(
    app: string,
    arch?: MacArchitecture,
    run = process.platform === "darwin" ? macTools() : undefined
) {
    const contents = join(app, "Contents");
    const info = readBundleInfo(await metadata(join(contents, "Info.plist")), "osx");
    const path = join(contents, "MacOS", info.executable);
    await checkExecutable(path);
    const file = await openAsBlob(path);
    const header = await file.slice(0, headerLimit).arrayBuffer();
    const architectures = readArchitectures(new Uint8Array(header), file.size, "osx");
    if (arch && !architectures.includes(arch)) throw new Error(`This app does not support ${arch}.`);
    const nested = await checkNestedCode(contents);
    if (run) await verifySignature(app, run);
    return { ...info, ...nested, architectures, verified: !!run };
}
