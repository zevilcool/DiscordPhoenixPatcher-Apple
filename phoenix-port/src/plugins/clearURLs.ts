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

// Phoenix adaptation: explicit rules input; upstream cleaner retained below.
import type { Plugin } from "../types.js";
export interface RuleSet {
    name: string;
    urlPattern: RegExp;
    rules?: RegExp[];
    rawRules?: RegExp[];
    exceptions?: RegExp[];
}
export function clearURLs(rules: RuleSet[]): Plugin {
    const cleaner = {
        rules,
        replacer(match: string) {
            // Parse URL without throwing errors
            try {
                var url = new URL(match);
            } catch (error) {
                // Don't modify anything if we can't parse the URL
                return match;
            }

            // Cheap way to check if there are any search params
            if (url.searchParams.entries().next().done) return match;

            // Check rules for each provider that matches
            this.rules.forEach(({ urlPattern, exceptions, rawRules, rules }) => {
                if (!urlPattern.test(url.href) || exceptions?.some(ex => ex.test(url.href))) return;

                const toDelete: string[] = [];

                if (rules) {
                    // Add matched params to delete list
                    url.searchParams.forEach((_, param) => {
                        if (rules.some(rule => rule.test(param))) {
                            toDelete.push(param);
                        }
                    });
                }

                // Delete matched params from list
                toDelete.forEach(param => url.searchParams.delete(param));

                // Match and remove any raw rules
                let cleanedUrl = url.href;
                rawRules?.forEach(rawRule => {
                    cleanedUrl = cleanedUrl.replace(rawRule, "");
                });
                url = new URL(cleanedUrl);
            });

            return url.toString();
        },

        cleanMessage(msg: { content: string }) {
            // Only run on messages that contain URLs
            if (/http(s)?:\/\//.test(msg.content)) {
                msg.content = msg.content.replace(/(https?:\/\/[^\s<]+[^<.,:;"'>)|\]\s])/g, match =>
                    this.replacer(match)
                );
            }
        }
    };
    return {
        name: "ClearURLs",
        capabilities: ["preSend", "preEdit"],
        transform(event) {
            if (event.kind === "replyInit") return {};
            const message = { content: event.content };
            cleaner.cleanMessage(message);
            return message;
        }
    };
}
