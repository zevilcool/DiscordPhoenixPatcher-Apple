// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import type { RuleSet } from "./plugins/clearURLs.js";
import { record } from "./types.js";

export function compileRules(input: unknown): RuleSet[] {
    if (!record(input) || !record(input.providers)) throw new Error("Rules require providers");
    const entries = Object.entries(input.providers);
    if (!entries.length || entries.length > 2000) throw new Error("Invalid provider count");
    return entries.map(([name, p]) => {
        if (!record(p) || typeof p.urlPattern !== "string" || p.urlPattern.length > 8192)
            throw new Error("Invalid provider pattern");
        const list = (key: string, anchored = false) => {
            if (p[key] === undefined) return undefined;
            if (!Array.isArray(p[key]) || p[key].length > 2000) throw new Error("Invalid rule list");
            return p[key].map((s: unknown) => {
                if (typeof s !== "string" || s.length > 8192) throw new Error("Invalid rule");
                return new RegExp(anchored ? "^(?:" + s + ")$" : s, "i");
            });
        };
        return {
            name,
            urlPattern: new RegExp(p.urlPattern, "i"),
            rules: list("rules", true),
            rawRules: list("rawRules"),
            exceptions: list("exceptions")
        };
    });
}

export async function loadRules(path: string, sha256: string): Promise<RuleSet[]> {
    const data = await readFile(path);
    if (
        data.length > 4 * 1024 * 1024 ||
        !/^[a-f0-9]{64}$/.test(sha256) ||
        createHash("sha256").update(data).digest("hex") !== sha256
    )
        throw new Error("Rules checksum mismatch");
    return compileRules(JSON.parse(data.toString("utf8")));
}
