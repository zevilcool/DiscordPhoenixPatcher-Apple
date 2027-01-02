/*
 * Derived from Vencord, a modification for Discord's desktop app.
 * Copyright (c) 2022-2024 Vendicated and contributors.
 * SPDX-License-Identifier: GPL-3.0-or-later
 * Original authors and unchanged sources are recorded in NOTICE and provenance.json.
 */
import type { ComposerSnapshot, UploadSnapshot } from "../platform.js";
import type { Settings } from "../types.js";

export function suppressTyping(settings: Settings, channelId: string) {
    return settings.plugins.SilentTyping && settings.silentTyping.isEnabled && !settings.silentTyping.showTypingIn.includes(channelId);
}
export function silentMessage(settings: Settings, enabled: boolean, content: string) {
    return settings.plugins.SilentMessageToggle && enabled && !content.startsWith("@silent ") ? "@silent " + content : content;
}
export function anonymiseUploads(settings: Settings, uploads: UploadSnapshot[], random = Math.random, now = Date.now): UploadSnapshot[] {
    return uploads.map(upload => {
        if (!settings.plugins.AnonymiseFileNames || !(upload.anonymise ?? settings.anonymiseFileNames.anonymiseByDefault)) return { ...upload };
        const original = upload.filename;
        const extIndex = /\.tar\.\w+$/.exec(original)?.index ?? original.lastIndexOf(".");
        const ext = extIndex !== -1 ? original.slice(extIndex) : "";
        const options = settings.anonymiseFileNames;
        let filename: string;
        switch (options.method) {
            case 0: {
                const chars = "0123456789bdfhjkmnpqrstvwxz";
                filename = Array.from({ length: options.randomisedLength }, () => chars[Math.floor(random() * chars.length)]).join("") + ext;
                break;
            }
            case 1: filename = options.consistent + ext; break;
            case 2: filename = now() + ext; break;
        }
        return { ...upload, filename };
    });
}
export function characterCounter(settings: Settings, snapshot: ComposerSnapshot) {
    if (!settings.plugins.CharacterCounter || !snapshot.content.length) return null;
    const percentage = snapshot.content.length / snapshot.maxLength * 100;
    const color = !settings.characterCounter.colorEffects ? "primary-330" : percentage < 50 ? "text-muted" : percentage < 75 ? "yellow-330" : percentage < 90 ? "orange-330" : "red-360";
    return { kind: "counter" as const, count: snapshot.content.length, max: snapshot.maxLength, color, ...(snapshot.focused && snapshot.selectedText.length ? { selected: snapshot.selectedText.length } : {}) };
}
