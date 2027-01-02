// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { exitStatus, pluginMatrix, runAll, runCommand } from "../scripts/test-all.mjs";
import reporter from "../scripts/test-reporter.mjs";

const catalog = JSON.parse(await readFile(new URL("../data/catalog.json", import.meta.url), "utf8"));
const plan = JSON.parse(await readFile(new URL("../data/test-plan.json", import.meta.url), "utf8"));
const provenance = JSON.parse(await readFile(new URL("../provenance.json", import.meta.url), "utf8"));
const results = () => [
    { type: "test", file: "plugins.test.ts", name: "vendored Vencord files match recorded upstream hashes", status: "passed" },
    ...Object.values(plan.plugins).flat().map(([file, name]) => ({ type: "test", file, name, status: "passed" }))
];
const environment = { platform: "darwin", arch: "arm64", nodeVersion: "v24.0.0", osRelease: "test-double" };
function simulator(calls, { failNode = false, failFixture = false, changedFixture = false, failBuild = false, failCodesign = false, invalidGate = false } = {}) {
    return async spec => {
        calls.push(spec);
        const result = { code: 0, output: "", timedOut: false, errorCode: null };
        if (spec.command === "/usr/bin/codesign") {
            if (failCodesign) { result.code = null; result.errorCode = "ENOENT"; }
            else if (JSON.stringify(spec.args) !== JSON.stringify(["--display", "/usr/bin/codesign"])) {
                result.code = 2;
                result.output = "codesign: unsupported invocation\n";
            } else result.output = "Executable=/usr/bin/codesign\nIdentifier=com.apple.security.codesign\n";
        }
        if (spec.args.includes("scripts/build.mjs") && failBuild) result.code = 1;
        if (spec.args.includes("--test")) {
            const tests = results();
            if (failNode) tests[1].status = "failed";
            result.code = failNode ? 1 : 0;
            result.output = [...tests, { type: "summary", success: !failNode, counts: { tests: tests.length, passed: tests.length - Number(failNode), failed: Number(failNode) } }].map(e => JSON.stringify(e)).join("\n");
        }
        if (spec.args.includes("unittest")) result.output = "synthetic Bearer PRIVATE_TEST_SECRET\nRan 10 tests\nOK\n";
        if (spec.args.includes("dist/catalog.js")) result.output = JSON.stringify({ verified: 0, nativeHooksVerified: false, target: 92, denominator: 167, logicPorts: 9 });
        if (spec.args[0] === "scripts/probe-mac.sh") {
            await writeFile(spec.args[2], JSON.stringify({ appPath: "/Users/private/app", sha256: changedFixture ? "c9319a604ce6bf860b1b5738ddbac38381957613570ef45ef8e221c40060aac2" : provenance.phoenix.executableSHA256,
                checks: Object.fromEntries(["pinnedExecutable", "bundleIdentifier", "version", "signatureValid", "hardenedRuntime", "arm64"].map(k => [k, !((failFixture && k === "signatureValid") || (changedFixture && ["pinnedExecutable", "hardenedRuntime"].includes(k)))])) }));
            result.code = failFixture || changedFixture ? 1 : 0;
        }
        if (spec.args[0] === "scripts/native-gate.sh") {
            const suppliedIdentity = spec.args[2] !== "-";
            await writeFile(spec.args[3], JSON.stringify({ signedDylibLoadedInOwnHarness: true, nativeHooksVerified: false, phoenixLoaderVerified: false,
                signing: suppliedIdentity ? "supplied-identity" : "ad-hoc-local-development", signaturesVerified: true,
                hardenedRuntime: invalidGate ? !suppliedIdentity : suppliedIdentity, sameTeamVerified: suppliedIdentity, teamIdentifier: suppliedIdentity ? "EXAMPLE123" : null,
                evidence: ["harness", "unverified-native"].map(mode => ({ mode, passed: true, response: { content: "PRIVATE_SYNTHETIC_PAYLOAD", token: "PRIVATE_TEST_SECRET" } })) }));
            result.output = JSON.stringify({ signedDylibLoadedInOwnHarness: true, nativeHooksVerified: false, reportWritten: true });
        }
        return result;
    };
}

test("batch matrix requires every mapped fixture and keeps all 92 native results blocked", () => {
    const evidence = results();
    const matrix = pluginMatrix(catalog, plan, evidence, true);
    assert.equal(matrix.length, 92);
    assert.equal(matrix.filter(p => p.automatedLogic.status === "passed").length, 9);
    assert.ok(matrix.every(p => p.phoenix.status === "blocked" && p.visual.status === "blocked"));
    evidence[1].status = "skipped";
    assert.equal(pluginMatrix(catalog, plan, evidence, true).find(p => p.id === "ClearURLs").automatedLogic.status, "blocked");
    evidence[1].status = "failed";
    assert.equal(pluginMatrix(catalog, plan, evidence, true).find(p => p.id === "ClearURLs").automatedLogic.status, "failed");
    assert.equal(pluginMatrix(catalog, plan, [], true).filter(p => p.automatedLogic.status === "passed").length, 0);
    assert.equal(pluginMatrix(catalog, plan, results(), false).filter(p => p.automatedLogic.status === "passed").length, 0);
});

test("batch runner continues after failures and exports private reports with honest native status", async () => {
    const directory = await mkdtemp(join(tmpdir(), "vp-runner-"));
    const calls = [];
    try {
        const { report, output } = await runAll({ output: join(directory, "report with spaces"), app: '/Applications/Phoenix $(no-shell).app', environment, execute: simulator(calls, { failNode: true, failFixture: true }) });
        assert.equal(report.status, "failed");
        assert.equal(report.exitCode, 1);
        assert.equal(report.automatedLogicPassed, 8);
        assert.equal(report.steps.find(s => s.id === "phoenix-fixture").status, "failed");
        assert.equal(report.steps.find(s => s.id === "signed-native-harness").status, "passed");
        assert.equal(report.steps.at(-1).id, "live-phoenix-plugins");
        assert.equal(calls.find(c => c.args[0] === "scripts/probe-mac.sh").args[1], '/Applications/Phoenix $(no-shell).app');
        for (const file of await readdir(output)) {
            assert.doesNotMatch(await readFile(join(output, file), "utf8"), new RegExp("PRIVATE_TEST_SECRET|PRIVATE_SYNTHETIC_PAYLOAD|/Users/private"));
        }
        const csv = await readFile(join(output, "plugins.csv"), "utf8");
        assert.equal(csv.trim().split("\n").length, 93);
        await assert.rejects(runAll({ output, environment, execute: simulator([]) }), /EEXIST/);
    } finally { await rm(directory, { recursive: true, force: true }); }
});

test("portable batch runs skip Mac tools and return blocked after all available checks pass", async () => {
    const directory = await mkdtemp(join(tmpdir(), "vp-portable-"));
    const calls = [];
    try {
        const { report } = await runAll({ output: join(directory, "report"), portable: true, environment, execute: simulator(calls) });
        assert.equal(report.exitCode, 2);
        assert.equal(report.automatedLogicPassed, 9);
        assert.equal(report.steps.find(s => s.id === "mac-toolchain").status, "skipped");
        assert.equal(report.steps.find(s => s.id === "signed-native-harness").status, "skipped");
        assert.ok(!calls.some(c => c.command === "/usr/bin/xcrun" || c.args[0] === "scripts/probe-mac.sh"));
    } finally { await rm(directory, { recursive: true, force: true }); }
});

test("Mac toolchain uses signature display and reaches both native checks", async () => {
    const directory = await mkdtemp(join(tmpdir(), "vp-codesign-"));
    const calls = [];
    try {
        const { report, output } = await runAll({ output: join(directory, "report"), environment, execute: simulator(calls) });
        for (const id of ["mac-toolchain", "phoenix-fixture", "signed-native-harness"])
            assert.equal(report.steps.find(s => s.id === id).status, "passed");
        assert.equal(report.exitCode, 2);
        assert.equal(report.phoenixPluginsVerified, 0);
        assert.match(await readFile(join(output, "codesign-toolchain.log"), "utf8"), /Identifier=com.apple.security.codesign/);
        assert.ok(!calls.some(c => c.command === "/usr/bin/codesign" && c.args.includes("--version")));
    } finally { await rm(directory, { recursive: true, force: true }); }
});

test("the tester's changed app blocks fixture acceptance while its standalone bridge runs independently", async () => {
    const directory = await mkdtemp(join(tmpdir(), "vp-changed-fixture-"));
    const calls = [];
    try {
        const { report, output } = await runAll({ output: join(directory, "report"), environment, execute: simulator(calls, { changedFixture: true }) });
        const fixture = report.steps.find(step => step.id === "phoenix-fixture");
        assert.equal(fixture.status, "blocked");
        assert.match(fixture.reason, /executable hash, hardened runtime/);
        assert.equal(fixture.checks.pinnedExecutable, false);
        assert.equal(report.steps.find(step => step.id === "signed-native-harness").status, "passed");
        assert.equal(report.exitCode, 2);
        assert.equal(report.automatedLogicPassed, 9);
        assert.equal(report.phoenixPluginsVerified, 0);
        const evidence = JSON.parse(await readFile(join(output, "fixture.json"), "utf8"));
        assert.equal(evidence.expectedSHA256, provenance.phoenix.executableSHA256);
        assert.notEqual(evidence.sha256, evidence.expectedSHA256);
        assert.ok(calls.some(spec => spec.args[0] === "scripts/native-gate.sh"));
    } finally { await rm(directory, { recursive: true, force: true }); }
});

test("native reports retain and validate the requested identity's runtime and Team ID evidence", async () => {
    const directory = await mkdtemp(join(tmpdir(), "vp-gate-evidence-"));
    try {
        for (const supplied of [false, true]) {
            const { report } = await runAll({ output: join(directory, "report-" + supplied), identity: supplied ? "Apple Development: Tester" : "-", environment, execute: simulator([]) });
            const gate = report.steps.find(step => step.id === "signed-native-harness");
            assert.equal(gate.status, "passed");
            assert.equal(gate.hardenedRuntime, supplied);
            assert.equal(gate.sameTeamVerified, supplied);
        }
        const { report } = await runAll({ output: join(directory, "invalid"), environment, execute: simulator([], { invalidGate: true }) });
        assert.equal(report.steps.find(step => step.id === "signed-native-harness").status, "failed");
        assert.equal(report.exitCode, 1);
    } finally { await rm(directory, { recursive: true, force: true }); }
});

test("unavailable codesign blocks native checks and retains passing logic evidence", async () => {
    const directory = await mkdtemp(join(tmpdir(), "vp-missing-codesign-"));
    const calls = [];
    try {
        const { report } = await runAll({ output: join(directory, "report"), environment, execute: simulator(calls, { failCodesign: true }) });
        assert.equal(report.steps.find(s => s.id === "mac-toolchain").status, "failed");
        for (const id of ["phoenix-fixture", "signed-native-harness"])
            assert.equal(report.steps.find(s => s.id === id).status, "blocked");
        assert.equal(report.automatedLogicPassed, 9);
        assert.equal(report.exitCode, 1);
        assert.ok(!calls.some(c => ["scripts/probe-mac.sh", "scripts/native-gate.sh"].includes(c.args[0])));
    } finally { await rm(directory, { recursive: true, force: true }); }
});

test("build failure blocks dependent suites while independent checks continue", async () => {
    const directory = await mkdtemp(join(tmpdir(), "vp-build-fail-"));
    const calls = [];
    try {
        const { report } = await runAll({ output: join(directory, "report"), portable: true, environment, execute: simulator(calls, { failBuild: true }) });
        assert.equal(report.exitCode, 1);
        assert.equal(report.automatedLogicPassed, 0);
        assert.equal(report.steps.find(s => s.id === "node-tests").status, "blocked");
        assert.ok(calls.some(c => c.args.includes("unittest")));
        assert.equal(exitStatus({ steps: [], plugins: [], interrupted: true }), 1);
    } finally { await rm(directory, { recursive: true, force: true }); }
});

test("command runner bounds stalled children and reports missing executables", async () => {
    const stalled = await runCommand({ command: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"], timeoutMs: 100 });
    assert.equal(stalled.timedOut, true);
    assert.notEqual(stalled.code, 0);
    const absent = await runCommand({ command: "/definitely-missing-vp-test-executable", timeoutMs: 100 });
    assert.equal(absent.errorCode, "ENOENT");
});

test("test reporter omits message bodies, secrets, error values and private paths", async () => {
    async function* events() {
        yield { type: "test:stdout", data: { message: "PRIVATE_SYNTHETIC_PAYLOAD" } };
        yield { type: "test:fail", data: { file: "/Users/private/tests/a.test.ts", name: "fixture check", details: { error: { code: "ERR_ASSERTION", message: "PRIVATE_TEST_SECRET", actual: "PRIVATE_SYNTHETIC_PAYLOAD" } } } };
    }
    let output = "";
    for await (const line of reporter(events())) output += line;
    assert.doesNotMatch(output, new RegExp("PRIVATE_|/Users/"));
    assert.equal(JSON.parse(output).file, "a.test.ts");
    assert.equal(JSON.parse(output).status, "failed");
});
