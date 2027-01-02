/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2022 Vendicated and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

// Phoenix adaptation: outgoing send/edit hooks only; native codeblock rendering is unsupported.
import type { Plugin } from "../types.js";
export function unindent(): Plugin {
    const cleaner = {
        unindent(str: string) {
            // Users cannot send tabs, they get converted to spaces. However, a bot may send tabs, so convert them to 4 spaces first
            str = str.replace(/\t/g, "    ");
            const minIndent =
                str.match(/^ *(?=\S)/gm)?.reduce((prev, curr) => Math.min(prev, curr.length), Infinity) ?? 0;

            if (!minIndent) return str;
            return str.replace(new RegExp(`^ {${minIndent}}`, "gm"), "");
        },

        unindentMsg(msg: { content: string }) {
            msg.content = msg.content.replace(/```(.|\n)*?```/g, m => {
                const lines = m.split("\n");
                if (lines.length < 2) return m; // Do not affect inline codeblocks
                let suffix = "";
                if (lines[lines.length - 1] === "```") suffix = lines.pop()!;
                return `${lines[0]}\n${this.unindent(lines.slice(1).join("\n"))}\n${suffix}`;
            });
        }
    };
    return {
        name: "Unindent",
        capabilities: ["preSend", "preEdit"],
        transform(event) {
            if (event.kind === "replyInit") return {};
            const message = { content: event.content };
            cleaner.unindentMsg(message);
            return message;
        }
    };
}
