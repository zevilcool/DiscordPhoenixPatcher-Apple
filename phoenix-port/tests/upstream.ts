// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import ts from "typescript";

// Test-only shims let the unchanged upstream functions run without Discord UI.
export function upstream(name: string, settings: Record<string, unknown> = {}, roles: string[] = [], sandbox: Record<string, any> = {}) {
    const extension = name === "clearURLs" || name === "unindent" ? "ts" : "tsx";
    const source = readFileSync(
        new URL("../vendor/vencord/" + name + "." + extension + ".txt", import.meta.url),
        "utf8"
    );
    const output = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2023, jsx: ts.JsxEmit.React }
    }).outputText;
    const exports: { default?: any } = {};
    const React = { createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children }) };
    const require = (specifier: string) => {
        switch (specifier) {
            case "@utils/types":
                return {
                    __esModule: true,
                    default: (p: unknown) => p,
                    OptionType: { STRING: 1, SELECT: 2, BOOLEAN: 3 }
                };
            case "@utils/constants":
                return { Devs: {} };
            case "@api/Settings":
                return { definePluginSettings: () => ({ store: settings }) };
            case "@utils/css":
                return { classNameFactory: () => () => "" };
            case "@utils/Logger":
                return {
                    Logger: class {
                        error() {}
                    }
                };
            case "@components/margins":
                return { Margins: {} };
            case "@webpack/common":
                return {
                    ChannelStore: { getChannel: () => ({ guild_id: "guild" }) },
                    GuildMemberStore: { getMember: () => ({ roles }) },
                    React,
                    useState: () => [false, () => {}],
                    useEffect: () => {},
                    ...sandbox.common
                };
            case "@components/ErrorBoundary": return { __esModule: true, default: { wrap: (fn: unknown) => fn } };
            case "@webpack": return { findByCodeLazy: () => () => null };
            case "@api/Commands": return { ApplicationCommandInputType: { BUILT_IN: 1 }, ApplicationCommandOptionType: { BOOLEAN: 1 } };
            case "@api/MessageEvents": return sandbox.messageEvents ?? {};
            case "@api/ContextMenu": return {};
            case "./style.css": return {};
            case "./styles.css":
            case "@api/ChatButtons":
            case "@components/Button":
            case "@components/CodeBlock":
            case "@components/Grid":
            case "@components/Heading":
            case "@components/Paragraph":
            case "@components/ExpandableCard":
            case "@components/Flex":
            case "@components/Span":
            case "@components/TooltipContainer":
            case "@utils/discord":
                return {};
            default:
                throw new Error("Unreviewed test import: " + specifier);
        }
    };
    runInNewContext(output, { exports, require, URL, Date, RegExp, console, crypto, React, ...sandbox.globals });
    return exports.default!;
}
