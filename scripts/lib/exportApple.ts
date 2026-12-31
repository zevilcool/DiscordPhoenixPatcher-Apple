import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import { parse } from "plist";

import { dictionary } from "../../src/apple/bundle.ts";
import { macTools } from "./apple.ts";
import { inspectIos } from "./ios.ts";
import { findProduct, inspectMac } from "./macos.ts";

export async function exportApple(archivePath: string, optionsPath: string, outputPath: string, run = macTools()) {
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
        const options = join(staged, "ExportOptions.plist");
        await writeFile(options, settings);
        const products = join(staged, "products");
        await run("xcodebuild", [
            "-exportArchive",
            "-archivePath",
            archive,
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
