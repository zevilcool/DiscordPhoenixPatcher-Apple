// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { resolve, relative, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const upstream = resolve(process.argv[2] ?? "../vencord-sources/Vencord");
const pin = JSON.parse(await readFile(join(root, "provenance.json"), "utf8")).vencord.commit;
const revision = spawnSync("git", ["rev-parse", "HEAD"], { cwd: upstream, encoding: "utf8" });
if (revision.status !== 0 || revision.stdout.trim() !== pin) throw new Error("Vencord checkout does not match the pin");
const groups = JSON.parse(await readFile(join(root, "data/milestone.json"), "utf8"));
const selected = new Map(groups.groups.flatMap(g => g.directories.map(d => [d, g.id])));
const plugins = [];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

async function sources(directory) {
    const files = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) files.push(...await sources(path));
        else if (/\.(?:tsx?|css)$/.test(entry.name)) files.push(path);
    }
    return files.sort();
}

for (const entry of (await readdir(join(upstream, "src/plugins"), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
    if (entry.name.startsWith("_") || entry.name.startsWith(".") || entry.name.endsWith(".dev")) continue;
    const directory = join(upstream, "src/plugins", entry.name);
    const files = entry.isDirectory() ? await sources(directory) : [directory];
    const main = entry.isDirectory() ? files.find(f => /[/]index\.tsx?$/.test(f) && relative(directory, f).split("/").length === 1) : directory;
    if (!main) throw new Error("Missing plugin entry: " + entry.name);
    const bytes = await readFile(main);
    const ast = ts.createSourceFile(main, bytes.toString("utf8"), ts.ScriptTarget.Latest, true);
    const exported = ast.statements.find(n => ts.isExportAssignment(n) && ts.isCallExpression(n.expression) && n.expression.expression.getText(ast) === "definePlugin");
    if (!exported || !ts.isObjectLiteralExpression(exported.expression.arguments[0])) throw new Error("Invalid plugin: " + entry.name);
    const props = new Map(exported.expression.arguments[0].properties.map(n => [n.name?.getText(ast), n]));
    const literal = name => props.get(name)?.initializer?.text;
    if (typeof literal("name") !== "string" || typeof literal("description") !== "string") throw new Error("Invalid plugin metadata");
    const dependencies = props.get("dependencies")?.initializer;
    if (dependencies && (!ts.isArrayLiteralExpression(dependencies) || !dependencies.elements.every(ts.isStringLiteral))) throw new Error("Nonliteral dependencies");
    const imports = new Set();
    const sourceFiles = [];
    for (const file of files) {
        const data = await readFile(file);
        const sourcePath = relative(upstream, file).split("\\").join("/");
        sourceFiles.push({ path: sourcePath, sha256: hash(data) });
        if (!/\.tsx?$/.test(file)) continue;
        const tree = ts.createSourceFile(file, data.toString("utf8"), ts.ScriptTarget.Latest, true);
        for (const node of tree.statements) if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) imports.add(node.moduleSpecifier.text);
    }
    plugins.push({
        id: literal("name"), directory: entry.name, description: literal("description"),
        target: entry.name.split(".").find(x => ["web", "browser", "desktop", "discordDesktop", "vesktop"].includes(x)) ?? "all",
        sourcePath: relative(upstream, main).split("\\").join("/"), sourceSHA256: hash(bytes),
        contracts: [...props.keys()].filter(k => ["patches", "start", "stop", "settings", "flux", "commands", "contextMenus", "chatBarButton", "messagePopoverButton", "renderMessageAccessory", "onBeforeMessageSend", "onBeforeMessageEdit"].includes(k)),
        dependencies: dependencies?.elements.map(n => n.text) ?? [], imports: [...imports].sort(), sourceFiles,
        group: selected.get(entry.name) ?? null
    });
}
if (plugins.length !== 167 || plugins.filter(p => p.group).length !== 92 || new Set(plugins.map(p => p.id)).size !== plugins.length) throw new Error("Pinned inventory or milestone changed");
const result = { schemaVersion: 1, upstreamCommit: pin, denominator: plugins.length, target: 92, plugins };
const output = JSON.stringify(result, null, 4) + "\n";
const destination = join(root, "data/catalog.json");
if (process.argv.includes("--check")) {
    if (await readFile(destination, "utf8") !== output) throw new Error("Catalog is stale");
} else await writeFile(destination, output);
console.log("Pinned catalog: 167 production plugins; 92 selected. Native verification is separate.");
