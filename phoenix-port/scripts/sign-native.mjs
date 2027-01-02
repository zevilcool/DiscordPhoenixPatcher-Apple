// SPDX-License-Identifier: GPL-3.0-or-later
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);

function signatureDetails(text) {
    const flags = text.match(/^CodeDirectory .*\bflags=0x([a-f0-9]+)/im)?.[1];
    const team = text.match(/^TeamIdentifier=(.+)$/m)?.[1]?.trim();
    if (!flags) throw new Error("Missing code signature flags in the native harness.");
    return {
        hardenedRuntime: Boolean(Number.parseInt(flags, 16) & 0x10000),
        adHoc: /^Signature=adhoc$/m.test(text),
        teamIdentifier: team === "not set" ? undefined : team
    };
}

export async function signNative({ library, probe, identity = "-", run = execute }) {
    if (!identity.trim()) throw new Error("Choose a signing identity or '-' for a local development test.");
    const adHoc = identity === "-";
    const signatures = [];
    for (const path of [library, probe]) {
        const options = adHoc ? [] : ["--options", "runtime"];
        await run("/usr/bin/codesign", ["--force", "--sign", identity, ...options, path]);
        await run("/usr/bin/codesign", ["--verify", "--strict", path]);
        const result = await run("/usr/bin/codesign", ["--display", "--verbose=4", path]);
        signatures.push(signatureDetails(result.stdout + "\n" + result.stderr));
    }
    const teamIdentifier = signatures[0].teamIdentifier;
    if (adHoc) {
        if (signatures.some(signature => !signature.adHoc || signature.hardenedRuntime || signature.teamIdentifier))
            throw new Error("The local native harness must use ordinary ad hoc development signatures.");
    } else if (
        !/^[A-Z0-9]{10}$/.test(teamIdentifier ?? "") ||
        signatures.some(signature => !signature.hardenedRuntime || signature.adHoc || signature.teamIdentifier !== teamIdentifier)
    ) {
        throw new Error("The hardened native harness and its library must have the same Apple Team ID.");
    }
    return {
        signing: adHoc ? "ad-hoc-local-development" : "supplied-identity",
        signaturesVerified: true,
        hardenedRuntime: !adHoc,
        sameTeamVerified: !adHoc,
        teamIdentifier: teamIdentifier ?? null
    };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [library, probe, identity, reportPath] = process.argv.slice(2);
    if (process.platform !== "darwin" || process.arch !== "arm64" || !library || !probe || !identity || !reportPath || process.argv.length !== 6)
        throw new Error("Usage on an Apple silicon Mac: node scripts/sign-native.mjs LIBRARY PROBE IDENTITY REPORT_PATH");
    const report = await signNative({ library, probe, identity });
    await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
}
