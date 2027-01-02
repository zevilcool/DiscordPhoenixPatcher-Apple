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

// Phoenix supplies copied channel/member fields at reply initialization only.
import type { Plugin, Settings, ReplyEvent } from "../types.js";
export function noReplyMention(settings: Settings["noReplyMention"]): Plugin {
    return {
        name: "NoReplyMention",
        capabilities: ["replyInit", "memberSnapshot"],
        transform(event) {
            if (event.kind !== "replyInit" || event.manualOverride) return {};
            return { shouldMention: shouldMention(event) };
        }
    };
    function shouldMention(event: ReplyEvent) {
        let isListed = settings.userList.includes(event.authorId);

        const channel = { guild_id: event.guildId };
        if (channel?.guild_id && !isListed) {
            const roles = event.roles;
            isListed = !!roles && roles.some(role => settings.roleList.includes(role));
        }

        const isExempt = settings.shouldPingListed ? isListed : !isListed;
        return settings.inverseShiftReply ? event.shift !== isExempt : !event.shift && isExempt;
    }
}
