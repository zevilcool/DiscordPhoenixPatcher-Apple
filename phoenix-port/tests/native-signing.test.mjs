// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { test } from "node:test";
import { signNative } from "../scripts/sign-native.mjs";

const library = "/private/test with spaces/libVPBridge.dylib";
const probe = "/private/test with spaces/bridge-probe";

function signer(calls, { identity = "-", otherTeam = false, missingRuntime = false, failVerify = false } = {}) {
    return async (program, args) => {
        assert.equal(program, "/usr/bin/codesign");
        calls.push(args);
        const path = args.at(-1);
        if (args.includes("--verify") && failVerify) throw new Error("Invalid code signature");
        if (!args.includes("--display")) return { stdout: "", stderr: "" };
        const adhoc = identity === "-";
        return { stdout: "", stderr: "Executable=" + path + "\nCodeDirectory v=20400 flags=" + (adhoc ? "0x2(adhoc)" : missingRuntime ? "0x0(none)" : "0x10000(runtime)")
            + " hashes=1+0 location=embedded\n" + (adhoc ? "Signature=adhoc\nTeamIdentifier=not set\n" : "TeamIdentifier=" + (otherTeam && path === probe ? "OTHERTEAM1" : "EXAMPLE123") + "\n") };
    };
}

test("ad hoc local bridge tests use verified development signatures and report their actual scope", async () => {
    const calls = [];
    const result = await signNative({ library, probe, run: signer(calls) });
    assert.deepEqual(result, { signing: "ad-hoc-local-development", signaturesVerified: true, hardenedRuntime: false, sameTeamVerified: false, teamIdentifier: null });
    assert.deepEqual(calls.filter(args => args.includes("--sign")), [library, probe].map(path => ["--force", "--sign", "-", path]));
    for (const path of [library, probe]) assert.ok(calls.some(args => args[0] === "--verify" && args.includes("--strict") && args.at(-1) === path));
});

test("an Apple identity signs both native files with runtime and verifies their matching team", async () => {
    const calls = [];
    const identity = "Apple Development: Tester";
    const result = await signNative({ library, probe, identity, run: signer(calls, { identity }) });
    assert.equal(result.hardenedRuntime, true);
    assert.equal(result.sameTeamVerified, true);
    assert.equal(result.teamIdentifier, "EXAMPLE123");
    assert.deepEqual(calls.filter(args => args.includes("--sign")), [library, probe].map(path => ["--force", "--sign", identity, "--options", "runtime", path]));
});

test("invalid signatures, missing runtime and mismatched teams fail native signing", async () => {
    const identity = "Apple Development: Tester";
    for (const failure of [{ otherTeam: true }, { missingRuntime: true }]) {
        await assert.rejects(signNative({ library, probe, identity, run: signer([], { identity, ...failure }) }), /same Apple Team ID/);
    }
    await assert.rejects(signNative({ library, probe, run: signer([], { failVerify: true }) }), /Invalid code signature/);
    await assert.rejects(signNative({ library, probe, run: async () => ({ stdout: "", stderr: "" }) }), /Missing code signature flags/);
});
