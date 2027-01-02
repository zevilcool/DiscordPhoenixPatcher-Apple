// SPDX-License-Identifier: GPL-3.0-or-later
import type { Capability, Event, Result } from "./types.js";

export interface NativeReadiness {
    state: "disconnected" | "unverified" | "ready";
    bundleId: "com.hnc.DiscordDevelopment";
    executableSHA256: string;
    capabilities: readonly Capability[];
    nativeHooksVerified: boolean;
}

export interface DraftSnapshot {
    draftId: string;
    revision: number;
    event: Event;
}

// Implementation must be provided by verified native hooks. No implementation
// is registered in this development build.
export interface PhoenixAdapter {
    readiness(): NativeReadiness;
    onComposition(callback: (snapshot: DraftSnapshot) => void): () => void;
    onBeforeSend(callback: (snapshot: DraftSnapshot) => Promise<Result>): () => void;
    onBeforeEdit(callback: (snapshot: DraftSnapshot) => Promise<Result>): () => void;
    onReplyInitialization(callback: (snapshot: DraftSnapshot) => Promise<Result>): () => void;
    retainDraft(snapshot: DraftSnapshot, retryableError: string): void;
    commitIfCurrent(snapshot: DraftSnapshot, result: Result): boolean;
    detach(): Promise<void>;
}
