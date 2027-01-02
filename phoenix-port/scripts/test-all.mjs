// SPDX-License-Identifier: GPL-3.0-or-later
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir, release, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const LIVE_BLOCKER = "The 0.0.10 report records bootstrap startup and a user-reported view without No Access. Signed-in channels remain unverified; Phoenix adapter, native hooks and exact plugin UI remain unimplemented.";
const readJSON = async path => JSON.parse(await readFile(path, "utf8"));

export function runCommand({ command, args = [], cwd = ROOT, timeoutMs = 120_000, signal }) {
    return new Promise(resolveResult => {
        let output = "", timedOut = false, errorCode = null, killTimer;
        const child = spawn(command, args, { cwd, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
        const kill = sig => { try { process.kill(-child.pid, sig); } catch {} };
        const stop = () => { kill("SIGTERM"); killTimer ??= setTimeout(() => kill("SIGKILL"), 1000); };
        const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
        signal?.addEventListener("abort", stop, { once: true });
        if (signal?.aborted) stop();
        const collect = chunk => { if (output.length < 2_000_000) output += chunk.toString("utf8"); };
        child.stdout.on("data", collect);
        child.stderr.on("data", collect);
        child.on("error", error => { errorCode = error.code ?? "SPAWN_ERROR"; });
        child.on("close", (code, childSignal) => {
            clearTimeout(timer); clearTimeout(killTimer); signal?.removeEventListener("abort", stop);
            resolveResult({ code, signal: childSignal, timedOut, errorCode, output });
        });
    });
}

export function pluginMatrix(catalog, plan, tests, prerequisites) {
    const integrity = tests.some(t => t.file === "plugins.test.ts" && t.name === "vendored Vencord files match recorded upstream hashes" && t.status === "passed");
    return catalog.plugins.filter(p => p.group !== null).map(p => {
        const expected = plan.plugins[p.id];
        const checks = (expected ?? []).map(([file, name]) => {
            const matches = tests.filter(t => t.file === file && t.name === name);
            return { file, name, status: matches.length === 1 ? matches[0].status : "missing" };
        });
        const status = !expected ? "blocked" : checks.some(t => t.status === "failed") ? "failed"
            : prerequisites && integrity && checks.length > 0 && checks.every(t => t.status === "passed") ? "passed" : "blocked";
        return { id: p.id, group: p.group, implementation: expected ? "partial-logic-port" : "not-implemented",
            automatedLogic: { status, checks, reason: status === "passed" ? "Synthetic logic fixtures only; partial upstream behavior."
                : !expected ? "Plugin implementation and automated fixtures are not available." : "Required fixture, integrity or build check failed or did not run." },
            phoenix: { status: "blocked", reason: LIVE_BLOCKER }, visual: { status: "blocked", reason: "Exact native plugin UI and visual fixtures are not available." } };
    });
}

export function exitStatus(report) {
    if (report.interrupted || report.steps.some(s => s.status === "failed")) return 1;
    if (report.steps.some(s => s.status === "blocked") || report.plugins.some(p => p.phoenix.status === "blocked")) return 2;
    return 0;
}

function redact(text, paths) {
    for (const path of paths.filter(Boolean).sort((a, b) => b.length - a.length)) text = text.split(path).join("<local-path>");
    return text.replace(/Bearer\s+[^\s"',}]+/gi, "Bearer <redacted>")
        .replace(/((?:token|secret|password)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1<redacted>")
        .replace(/\b[a-f0-9]{48,}\b/gi, "<digest-or-token>");
}

async function fingerprint(root) {
    const hash = createHash("sha256");
    async function visit(path) {
        for (const entry of (await readdir(join(root, path), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
            const file = join(path, entry.name);
            if (entry.isDirectory() && entry.name !== "__pycache__") await visit(file);
            else if (entry.isFile()) hash.update(file).update("\0").update(await readFile(join(root, file))).update("\0");
        }
    }
    for (const directory of ["src", "scripts", "tests", "native", "data", "companion", "vendor"]) await visit(directory);
    for (const file of ["package.json", "pnpm-lock.yaml", "tsconfig.json", "tsconfig.tests.json", "provenance.json"]) hash.update(file).update(await readFile(join(root, file)));
    return hash.digest("hex");
}

export async function runAll({ root = ROOT, app = "/Applications/Discord Development.app", output, identity = "-", portable = false, execute = runCommand,
    environment = { platform: process.platform, arch: process.arch, nodeVersion: process.version, osRelease: release() }, signal, progress = () => {} } = {}) {
    output = resolve(output ?? join(root, "reports", new Date().toISOString().replace(/[:.]/g, "-")));
    await mkdir(resolve(output, ".."), { recursive: true });
    await mkdir(output, { mode: 0o700 }); // Refuse to merge old test evidence.
    const scratch = await mkdtemp(join(tmpdir(), "vp-tests-"));
    const report = { schemaVersion: 1, kind: "vencord-phoenix-automated-tests", startedAt: new Date().toISOString(), completedAt: null,
        environment, nativeHooksVerified: false, phoenixPluginsVerified: 0, target: 92, denominator: 167,
        steps: [], tests: [], plugins: [], interrupted: false, status: "running" };
    const checkpoint = () => writeFile(join(output, "report.json"), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
    const passed = id => report.steps.some(s => s.id === id && s.status === "passed");
    const paths = [root, resolve(app), output, scratch, homedir(), tmpdir()];
    async function step(id, task, reason, status = "blocked") {
        const started = Date.now();
        let item;
        if (signal?.aborted) { report.interrupted = true; item = { id, status: "skipped", reason: "Run interrupted." }; }
        else if (reason) item = { id, status, reason };
        else {
            progress("Running " + id + "…");
            try { item = { id, status: "passed", ...(await task()) }; }
            catch (error) { item = { id, status: "failed", reason: redact(error.message, paths) }; }
        }
        item.durationMs = Date.now() - started;
        report.steps.push(item);
        progress(item.status.toUpperCase() + " " + id + (item.reason ? ": " + item.reason : ""));
        await checkpoint();
        return item;
    }
    async function command(id, executable, args, { log = true, timeoutMs = 120_000 } = {}) {
        const result = await execute({ command: executable, args, cwd: root, timeoutMs, signal });
        if (log) await writeFile(join(output, id + ".log"), redact(result.output, paths), { mode: 0o600 });
        if (result.errorCode || result.timedOut || result.code !== 0) {
            throw new Error(id + " failed (" + (result.timedOut ? "timeout" : result.errorCode ?? result.signal ?? "exit " + result.code) + ")." + (log ? " See " + id + ".log." : ""));
        }
        return result;
    }
    let catalog, plan;
    try {
        await step("source-inventory", async () => {
            catalog = await readJSON(join(root, "data/catalog.json"));
            plan = await readJSON(join(root, "data/test-plan.json"));
            if (catalog.denominator !== 167 || catalog.target !== 92 || catalog.plugins.length !== 167 || catalog.plugins.filter(p => p.group !== null).length !== 92
                || new Set(catalog.plugins.map(p => p.id)).size !== 167 || plan.schemaVersion !== 1) throw new Error("Pinned catalog or test plan is invalid.");
            for (const [id, checks] of Object.entries(plan.plugins)) {
                if (!catalog.plugins.some(p => p.id === id && p.group !== null) || !Array.isArray(checks) || checks.length === 0) throw new Error("Invalid plugin test mapping.");
            }
            report.sourceSHA256 = await fingerprint(root);
            report.upstreamCommit = catalog.upstreamCommit;
            report.version = (await readJSON(join(root, "package.json"))).version;
        });
        await step("node-runtime", async () => {
            if (Number(environment.nodeVersion.replace(/^v/, "").split(".")[0]) !== 24) throw new Error("Use Node.js 24 (ARM64 on macOS).");
        });
        await step("dependencies", async () => {
            const require = createRequire(join(root, "package.json"));
            const expected = (await readJSON(join(root, "package.json"))).devDependencies;
            const ready = async () => {
                try {
                    for (const name of ["typescript", "@types/node"]) if ((await readJSON(require.resolve(name + "/package.json"))).version !== expected[name]) return false;
                    return true;
                } catch { return false; }
            };
            if (await ready()) return { reason: "Pinned development tools are already available." };
            await command("dependencies", "pnpm", ["install", "--frozen-lockfile", "--ignore-scripts"], { timeoutMs: 300_000 });
            if (!await ready()) throw new Error("Pinned TypeScript or Node type declarations are missing.");
        }, !passed("node-runtime") ? "Node.js 24 is required." : null);
        await step("build", () => command("build", process.execPath, ["scripts/build.mjs", "--dev"]).then(() => ({})), !passed("dependencies") ? "Development dependencies are unavailable." : null);
        await step("test-typecheck", () => command("test-typecheck", process.execPath, ["scripts/check-tests.mjs"]).then(() => ({})), !passed("build") ? "Build failed." : null);
        await step("node-tests", async () => {
            const files = (await readdir(join(root, "tests"))).filter(p => /\.test\.(?:ts|mjs)$/.test(p)).sort().map(p => "tests/" + p);
            // Parse test events even when a child test fails; do not stop the remaining suites.
            const result = await execute({ command: process.execPath, args: ["--test", "--test-concurrency=1", "--test-timeout=30000", "--test-reporter=./scripts/test-reporter.mjs", ...files], cwd: root, timeoutMs: 180_000, signal });
            let events;
            try { events = result.output.trim().split("\n").filter(Boolean).map(line => JSON.parse(line)); }
            catch { throw new Error("Automated test process returned invalid evidence (" + (result.errorCode ?? result.signal ?? result.code) + ")."); }
            const summary = events.findLast(e => e.type === "summary");
            report.tests = events.filter(e => e.type === "test");
            report.testSummary = summary ?? null;
            await writeFile(join(output, "node-tests.json"), JSON.stringify(events, null, 2) + "\n", { mode: 0o600 });
            if (result.code !== 0 || result.timedOut || !summary?.success || !summary.counts.tests || report.tests.some(t => t.status === "failed")) throw new Error("Automated test suite failed or returned incomplete evidence. See node-tests.json.");
            return { counts: summary.counts };
        }, !passed("build") ? "Build failed." : null);
        await step("python-tests", async () => {
            const result = await command("python-tests", "python3", ["-m", "unittest", "discover", "-s", "tests", "-p", "*_test.py", "-v"]);
            const count = Number(result.output.match(/Ran (\d+) tests?/)?.[1]);
            if (!count) throw new Error("No Python tests were recorded.");
            return { testsPassed: count };
        });
        await step("companion-worker-smoke", () => command("companion-worker-smoke", process.execPath, ["dist/package-smoke.js"]).then(() => ({})), !passed("build") ? "Build failed." : null);
        await step("coverage-catalog", async () => {
            const result = await command("coverage-catalog", process.execPath, ["dist/catalog.js", "--json"], { log: false });
            const coverage = JSON.parse(result.output);
            if (coverage.verified !== 0 || coverage.nativeHooksVerified !== false || coverage.target !== 92 || coverage.denominator !== 167) throw new Error("Coverage claims do not match available native integration.");
            return { logicPorts: coverage.logicPorts, verifiedPhoenixPlugins: 0 };
        }, !passed("build") ? "Build failed." : null);
        const macReason = portable ? "Portable run requested; Mac checks were not executed."
            : environment.platform !== "darwin" || environment.arch !== "arm64" ? "Requires Apple silicon macOS with an ARM64 Node.js process outside Rosetta." : null;
        await step("mac-toolchain", async () => {
            await command("swift-toolchain", "/usr/bin/xcrun", ["--find", "swift"]);
            await command("clang-toolchain", "/usr/bin/xcrun", ["--find", "clang++"]);
            await command("codesign-toolchain", "/usr/bin/codesign", ["--display", "/usr/bin/codesign"]);
        }, macReason, portable ? "skipped" : "blocked");
        await step("phoenix-fixture", async () => {
            const probePath = join(scratch, "fixture.json");
            const result = await execute({ command: "/bin/bash", args: ["scripts/probe-mac.sh", resolve(app), probePath], cwd: root, timeoutMs: 300_000, signal });
            await writeFile(join(output, "phoenix-fixture.log"), redact(result.output, paths), { mode: 0o600 });
            let probe;
            try { probe = await readJSON(probePath); } catch {}
            const required = ["pinnedExecutable", "bundleIdentifier", "version", "signatureValid", "hardenedRuntime", "arm64"];
            const provenance = await readJSON(join(root, "provenance.json"));
            if (probe) await writeFile(join(output, "fixture.json"), JSON.stringify({ sha256: probe.sha256, expectedSHA256: provenance.phoenix.executableSHA256, checks: probe.checks, nativeHooksVerified: false }, null, 2) + "\n", { mode: 0o600 });
            if (result.timedOut || result.errorCode || ![0, 1].includes(result.code) || !probe
                || !/^[a-f0-9]{64}$/.test(probe.sha256 ?? "") || !required.every(name => typeof probe.checks?.[name] === "boolean"))
                throw new Error("Phoenix inspection failed; check the app path and Xcode Command Line Tools.");
            if (["bundleIdentifier", "version", "signatureValid", "arm64"].some(name => probe.checks[name] !== true)) {
                const failures = required.filter(name => probe.checks[name] !== true);
                throw new Error("Phoenix app checks failed: " + failures.join(", ") + ".");
            }
            const pinnedExecutable = probe.sha256 === provenance.phoenix.executableSHA256;
            if (!pinnedExecutable || !probe.checks.hardenedRuntime)
                return { status: "blocked", checks: { ...probe.checks, pinnedExecutable }, reason: "The app signature verifies, but this copy differs from the original pinned Phoenix fixture ("
                    + [!pinnedExecutable ? "executable hash" : null, !probe.checks.hardenedRuntime ? "hardened runtime" : null].filter(Boolean).join(", ")
                    + "). Use the original Phoenix 2.0.102043 app for fixture acceptance. The standalone bridge test runs independently." };
            if (result.code !== 0 || !probe.checks.pinnedExecutable) throw new Error("The Phoenix probe returned inconsistent fixture evidence.");
            return { checks: probe.checks };
        }, !passed("mac-toolchain") ? macReason ?? "Mac toolchain failed." : null, portable ? "skipped" : "blocked");
        await step("signed-native-harness", async () => {
            const gatePath = join(scratch, "gate.json");
            await command("signed-native-harness", "/bin/bash", ["scripts/native-gate.sh", process.execPath, identity, gatePath], { timeoutMs: 300_000 });
            const gate = await readJSON(gatePath);
            if (gate.signedDylibLoadedInOwnHarness !== true || gate.nativeHooksVerified !== false || gate.phoenixLoaderVerified !== false
                || !["harness", "unverified-native"].every(mode => gate.evidence?.some(e => e.mode === mode && e.passed === true))) throw new Error("Native harness evidence is incomplete.");
            const suppliedIdentity = identity !== "-";
            if (gate.signaturesVerified !== true || gate.signing !== (suppliedIdentity ? "supplied-identity" : "ad-hoc-local-development")
                || gate.hardenedRuntime !== suppliedIdentity || gate.sameTeamVerified !== suppliedIdentity
                || (suppliedIdentity ? !/^[A-Z0-9]{10}$/.test(gate.teamIdentifier ?? "") : gate.teamIdentifier !== null))
                throw new Error("Native harness signing evidence does not match the requested signing mode.");
            return { signedDylibLoadedInOwnHarness: true, signing: gate.signing, hardenedRuntime: gate.hardenedRuntime, sameTeamVerified: gate.sameTeamVerified, phoenixLoaderVerified: false };
        }, !passed("mac-toolchain") || !passed("build") ? macReason ?? "Build or Mac toolchain failed." : null, portable ? "skipped" : "blocked");
        await step("live-phoenix-plugins", null, LIVE_BLOCKER);
    } catch (error) {
        report.steps.push({ id: "runner", status: "failed", reason: redact(error.message, paths) });
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
    report.interrupted ||= Boolean(signal?.aborted);
    report.plugins = catalog && plan ? pluginMatrix(catalog, plan, report.tests, passed("source-inventory") && passed("build") && passed("test-typecheck") && passed("coverage-catalog")) : [];
    report.completedAt = new Date().toISOString();
    report.exitCode = exitStatus(report);
    report.status = report.exitCode === 1 ? "failed" : report.exitCode === 2 ? "blocked" : "passed";
    report.automatedLogicPassed = report.plugins.filter(p => p.automatedLogic.status === "passed").length;
    await checkpoint();
    const csv = [["Plugin", "Group", "Implementation", "Automated logic", "Phoenix integration", "Exact native UI"],
        ...report.plugins.map(p => [p.id, p.group, p.implementation, p.automatedLogic.status, p.phoenix.status, p.visual.status])]
        .map(row => row.map(value => JSON.stringify(value)).join(",")).join("\n") + "\n";
    await writeFile(join(output, "plugins.csv"), csv, { mode: 0o600 });
    const summary = ["# Vencord Phoenix automated test report", "", "Result: **" + report.status.toUpperCase() + "** (exit " + report.exitCode + ").",
        "", "Automated logic fixtures passed for " + report.automatedLogicPassed + " partial ports. Verified inside Phoenix: **0/92** (167 pinned upstream plugins).",
        "", LIVE_BLOCKER, "", "| Check | Result | Detail |", "| --- | --- | --- |",
        ...report.steps.map(s => "| " + s.id + " | " + s.status + " | " + (s.reason ?? "").replace(/[|\r\n]/g, " ") + " |"),
        "", "See plugins.csv for every target plugin, node-tests.json for individual automated tests, and report.json for all results.",
        "", "PASS means only the named automated check passed. Synthetic SDK fixtures and a standalone signed bridge do not establish Phoenix or visual compatibility.",
        "", "Tests use temporary settings and synthetic drafts. Phoenix is read only; the suite does not log in or send Discord messages. Reports omit test payloads and authentication descriptors.",
        "", "Exit codes: 0 = complete pass; 1 = failed or interrupted; 2 = no failed checks, with required checks blocked.", ""].join("\n");
    await writeFile(join(output, "SUMMARY.md"), summary, { mode: 0o600 });
    progress("Report: " + output);
    progress("Logic fixtures passed: " + report.automatedLogicPassed + "; verified in Phoenix: 0/92. Result: " + report.status.toUpperCase() + ".");
    return { report, output };
}

async function main() {
    const options = {};
    const args = process.argv.slice(2);
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === "--portable") options.portable = true;
        else if (["--out", "--signing-identity"].includes(arg)) {
            const value = args[++i];
            if (!value || value.startsWith("--")) throw new Error("Missing value for " + arg);
            options[arg === "--out" ? "output" : "identity"] = value;
        } else if (arg === "--help") {
            console.log('Usage: bash scripts/test-all-mac.sh ["/Applications/Discord Development.app"] [--out NEW_DIRECTORY] [--signing-identity NAME] [--portable]');
            return;
        } else if (arg.startsWith("-") || options.app) throw new Error("Unknown or duplicate argument: " + arg);
        else options.app = arg;
    }
    const controller = new AbortController();
    const interrupt = () => controller.abort();
    process.on("SIGINT", interrupt); process.on("SIGTERM", interrupt);
    try {
        const { report, output } = await runAll({ ...options, signal: controller.signal, progress: console.log });
        const archive = output + ".zip";
        let exists = true;
        try { await access(archive); } catch { exists = false; }
        if (exists) console.log("Report archive already exists; directory retained without overwriting it.");
        else {
            const result = await runCommand({ command: "python3", args: [join(ROOT, "scripts/zip-directory.py"), output, archive], timeoutMs: 30_000 });
            if (result.code === 0) await chmod(archive, 0o600);
            console.log(result.code === 0 ? "Send back: " + archive : "Could not zip the report; send the report directory.");
        }
        process.exitCode = report.exitCode;
    } finally { process.off("SIGINT", interrupt); process.off("SIGTERM", interrupt); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
