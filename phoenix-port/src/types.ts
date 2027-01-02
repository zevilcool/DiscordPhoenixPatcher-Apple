// SPDX-License-Identifier: GPL-3.0-or-later
export const VERSION = 1;
export const DEADLINE_MS = 100;
export const MAX_FRAME = 64 * 1024;
export type Capability = "preSend" | "preEdit" | "replyInit" | "memberSnapshot";
export const PLUGIN_NAMES = ["ClearURLs", "NoReplyMention", "SendTimestamps", "Unindent", "TextReplace", "SilentTyping", "SilentMessageToggle", "AnonymiseFileNames", "CharacterCounter"] as const;
export type PluginName = typeof PLUGIN_NAMES[number];
export interface TextRule {
    name?: string;
    find: string;
    replace: string;
    onlyIfIncludes: string;
    id: string;
}
export interface Settings {
    schemaVersion: 2;
    revision: number;
    plugins: Record<PluginName, boolean>;
    noReplyMention: {
        userList: string;
        roleList: string;
        shouldPingListed: boolean;
        inverseShiftReply: boolean;
    };
    sendTimestamps: { replaceMessageContents: boolean };
    textReplace: { stringRules: TextRule[]; regexRules: TextRule[] };
    silentTyping: { showIcon: boolean; contextMenu: boolean; isEnabled: boolean; showTypingIn: string };
    silentMessageToggle: { persistState: boolean; autoDisable: boolean };
    anonymiseFileNames: { anonymiseByDefault: boolean; method: 0 | 1 | 2; randomisedLength: number; consistent: string };
    characterCounter: { colorEffects: boolean };
    retained: Record<string, unknown>;
}
export interface MessageEvent {
    kind: "preSend" | "preEdit";
    channelId: string;
    messageId?: string;
    content: string;
}
export interface ReplyEvent {
    kind: "replyInit";
    channelId: string;
    authorId: string;
    guildId?: string;
    roles?: string[];
    shift: boolean;
    manualOverride: boolean;
    shouldMention: boolean;
}
export type Event = MessageEvent | ReplyEvent;
export interface Result {
    content?: string;
    shouldMention?: boolean;
    cancel?: boolean;
}
export interface Plugin {
    name: PluginName;
    capabilities: Capability[];
    dependencies?: PluginName[];
    start?(): void | Promise<void>;
    stop?(): void | Promise<void>;
    transform(event: Event): Result | Promise<Result>;
}
export const defaults = (): Settings => ({
    schemaVersion: 2,
    revision: 0,
    plugins: { ClearURLs: true, NoReplyMention: true, SendTimestamps: true, Unindent: false, TextReplace: false, SilentTyping: false, SilentMessageToggle: false, AnonymiseFileNames: false, CharacterCounter: false },
    noReplyMention: {
        userList: "1234567890123445,1234567890123445",
        roleList: "1234567890123445,1234567890123445",
        shouldPingListed: true,
        inverseShiftReply: false
    },
    sendTimestamps: { replaceMessageContents: true },
    textReplace: { stringRules: [], regexRules: [] },
    silentTyping: { showIcon: false, contextMenu: true, isEnabled: true, showTypingIn: "" },
    silentMessageToggle: { persistState: false, autoDisable: true },
    anonymiseFileNames: { anonymiseByDefault: true, method: 0, randomisedLength: 7, consistent: "image" },
    characterCounter: { colorEffects: true },
    retained: {}
});
export function record(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function parseEvent(value: unknown): Event {
    if (!record(value) || typeof value.channelId !== "string" || !value.channelId || value.channelId.length > 128)
        throw new Error("Invalid event channel");
    if (value.kind === "preSend" || value.kind === "preEdit") {
        if (typeof value.content !== "string" || Buffer.byteLength(value.content) > 48 * 1024)
            throw new Error("Invalid message content");
        if (value.kind === "preEdit" && (typeof value.messageId !== "string" || !value.messageId))
            throw new Error("Edits require a message ID");
        return {
            kind: value.kind,
            channelId: value.channelId,
            content: value.content,
            ...(value.kind === "preEdit" ? { messageId: value.messageId as string } : {})
        };
    }
    if (
        value.kind !== "replyInit" ||
        typeof value.authorId !== "string" ||
        !value.authorId ||
        typeof value.shift !== "boolean" ||
        typeof value.manualOverride !== "boolean" ||
        typeof value.shouldMention !== "boolean" ||
        (value.guildId !== undefined && typeof value.guildId !== "string") ||
        (value.guildId !== undefined && value.roles === undefined) ||
        (value.roles !== undefined &&
            (!Array.isArray(value.roles) || value.roles.length > 512 || !value.roles.every(r => typeof r === "string")))
    )
        throw new Error("Invalid reply event");
    return {
        kind: value.kind,
        channelId: value.channelId,
        authorId: value.authorId,
        guildId: value.guildId as string | undefined,
        roles: value.roles as string[] | undefined,
        shift: value.shift,
        manualOverride: value.manualOverride,
        shouldMention: value.shouldMention
    };
}
