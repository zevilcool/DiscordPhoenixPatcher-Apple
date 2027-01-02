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

// Phoenix adaptation: upstream shortcut conversion; no native chat-bar UI.
import type { Plugin, Settings } from "../types.js";
function parseTime(time: string) {
    const cleanTime = time.slice(1, -1).replace(/(\d)(AM|PM)$/i, "$1 $2");

    const date = new Date(`${new Date().toDateString()} ${cleanTime}`);
    if (Number.isNaN(date.getTime())) return time;

    // tomorrow can be 23 or 25 hours away across dst changes
    if (Date.now() > date.getTime()) date.setDate(date.getDate() + 1);

    return `<t:${Math.round(date.getTime() / 1000)}:t>`;
}

export function sendTimestamps(settings: Settings["sendTimestamps"]): Plugin {
    return {
        name: "SendTimestamps",
        capabilities: ["preSend"],
        transform(event) {
            if (event.kind !== "preSend" || !settings.replaceMessageContents) return {};
            return { content: event.content.replace(/`\d{1,2}:\d{2} ?(?:AM|PM)?`/gi, parseTime) };
        }
    };
}
