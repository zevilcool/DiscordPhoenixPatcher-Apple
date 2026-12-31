import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import { parse } from "plist";

import { dictionary, readBundleInfo } from "../../src/apple/bundle.ts";
import { headerLimit, readArchitectures } from "../../src/apple/executable.ts";
import { patchPhoenixHost } from "../../src/native/host.ts";
import { macTools } from "./apple.ts";
import { inspectIos } from "./ios.ts";
import { findProduct, inspectMac } from "./macos.ts";

async function patchArchivedApp(archive: string, staged: string) {
    const copy = join(staged, basename(archive));
    await cp(archive, copy, { recursive: true });
    const app = await findProduct(join(copy, "Products", "Applications"), ".app");
    const mac = existsSync(join(app, "Contents", "Info.plist"));
    const info = readBundleInfo(
        await readFile(mac ? join(app, "Contents", "Info.plist") : join(app, "Info.plist")),
        mac ? "osx" : "ios"
    );
    const executable = mac ? join(app, "Contents", "MacOS", info.executable) : join(app, info.executable);
    const bytes = new Uint8Array(await readFile(executable));
    const architectures = readArchitectures(bytes.subarray(0, headerLimit), bytes.length, mac ? "osx" : "ios");
    try {
        patchPhoenixHost(bytes, architectures.includes("arm64") ? "arm64-v8a" : "x86_64");
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`Could not remove the Phoenix account restriction: ${reason}`, { cause: error });
    }
    await writeFile(executable, bytes);
    return copy;
}

export async function exportApple(
    archivePath: string,
    optionsPath: string,
    outputPath: string,
    run = macTools(),
    patch = false
) {
    const archive = resolve(archivePath);
    const output = resolve(outputPath);
    if (existsSync(output)) throw new Error("Choose a new folder for the export.");
    if (!archive.endsWith(".xcarchive") || !(await stat(archive)).isDirectory()) {
        throw new Error("Expected an Xcode .xcarchive folder.");
    }
    const settings = await readFile(optionsPath);
    const { destination, method } = dictionary(parse(settings));
    if (
        (destination !== undefined && destination !== "export") ||
        typeof method !== "string" ||
        !["debugging", "development", "release-testing", "ad-hoc"].includes(method)
    ) {
        throw new Error("Choose a local Debugging or Release Testing export in Xcode.");
    }
    const staged = await mkdtemp(join(dirname(output), ".apple-export-"));
    try {
        const archiveForExport = patch ? await patchArchivedApp(archive, staged) : archive;
        const options = join(staged, "ExportOptions.plist");
        await writeFile(options, settings);
        const products = join(staged, "products");
        await run("xcodebuild", [
            "-exportArchive",
            "-archivePath",
            archiveForExport,
            "-exportOptionsPlist",
            options,
            "-exportPath",
            products
        ]);
        const product = await findProduct(products);
        if (product.endsWith(".ipa")) {
            const report = await inspectIos(product, { verify: true }, run);
            if (report.warnings.length) throw new Error(report.warnings.join(" "));
        } else {
            await inspectMac(product, undefined, run);
        }
        const result = join(output, basename(product));
        await mkdir(output);
        try {
            await rename(product, result);
        } catch (error) {
            await rmdir(output);
            throw error;
        }
        return result;
    } finally {
        await rm(staged, { recursive: true, force: true });
    }
}
