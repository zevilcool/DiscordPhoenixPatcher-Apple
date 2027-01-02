/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2023 Vendicated and contributors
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

// Phoenix adaptation: upstream matching and send behavior; companion edits rule data.
import type { Plugin, Settings } from "../types.js";
function stringToRegex(str: string) {
    const match = str.match(/^(\/)?(.+?)(?:\/([gimsuyv]*))?$/); // Regex to match regex
    return match
        ? new RegExp(
              match[2], // Pattern
              match[3]
                  ?.split("") // Remove duplicate flags
                  .filter((char, pos, flagArr) => flagArr.indexOf(char) === pos)
                  .join("") ?? "g"
          )
        : new RegExp(str); // Not a regex, return string
}

export function textReplace(
    settings: Settings["textReplace"],
    reportError: (message: string) => void = () => {}
): Plugin {
    function applyRules(content: string): string {
        if (content.length === 0) {
            return content;
        }

        for (const rule of settings.stringRules) {
            if (!rule.find) continue;
            if (rule.onlyIfIncludes && !content.includes(rule.onlyIfIncludes)) continue;

            content = ` ${content} `
                .replaceAll(rule.find, rule.replace.replaceAll("\\n", "\n"))
                .replace(/^\s|\s$/g, "");
        }

        for (const rule of settings.regexRules) {
            if (!rule.find) continue;
            if (rule.onlyIfIncludes && !content.includes(rule.onlyIfIncludes)) continue;

            try {
                const regex = stringToRegex(rule.find);
                content = content.replace(regex, rule.replace.replaceAll("\\n", "\n"));
            } catch (e) {
                reportError(`Invalid regex: ${rule.find}`);
            }
        }

        content = content.trim();
        return content;
    }

    return {
        name: "TextReplace",
        capabilities: ["preSend"],
        transform(event) {
            if (event.kind !== "preSend" || event.channelId === "1102784112584040479") return {};
            return { content: applyRules(event.content) };
        }
    };
}
