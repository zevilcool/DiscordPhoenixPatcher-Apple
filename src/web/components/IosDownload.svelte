<script lang="ts">
    import { onDestroy } from "svelte";

    import type { IpaReport } from "../../ios/archive.ts";
    import DetailsCard from "./DetailsCard.svelte";

    let files = $state<FileList>();
    let version = $state("");
    let report = $state<IpaReport>();
    let error = $state("");
    let task = $state<AbortController>();

    function reset() {
        task?.abort();
        task = undefined;
        report = undefined;
        error = "";
    }

    async function submit(event: SubmitEvent) {
        event.preventDefault();
        const file = files?.[0];
        if (!file || task) return;
        reset();
        if (!file.name.toLowerCase().endsWith(".ipa")) {
            error = "Choose an iOS app archive ending in .ipa.";
            return;
        }
        const controller = new AbortController();
        task = controller;
        try {
            const { inspectIpa } = await import("../../ios/archive.ts");
            const result = await inspectIpa(file, version.trim(), controller.signal);
            if (!controller.signal.aborted) report = result;
        } catch (cause) {
            if (!controller.signal.aborted) error = cause instanceof Error ? cause.message : "Could not read this IPA.";
        } finally {
            if (task === controller) task = undefined;
        }
    }

    onDestroy(reset);
</script>

<form onsubmit={submit}>
    <label>
        Development IPA
        <input type="file" accept=".ipa" bind:files onchange={reset} required />
    </label>
    <label>
        iOS version (optional)
        <input type="text" placeholder="For example, 18.2" bind:value={version} oninput={reset} maxlength="16" />
    </label>
    {#if task}
        <button type="button" onclick={reset}>Cancel inspection</button>
        <small role="status">Reading the app on this device…</small>
    {:else}
        <button type="submit" disabled={!files?.length}>Check compatibility</button>
    {/if}
    <small>Your file stays on this device. This check reads the archive without changing it.</small>
    {#if error}
        <p role="alert">{error}</p>
    {:else if report}
        <section role="status" class="report">
            <strong class:warning={report.warnings.length}
                >{report.warnings.length ? "Review these compatibility issues" : "Archive structure passed"}</strong
            >
            {#each report.warnings as warning}
                <p class="warning">{warning}</p>
            {/each}
            <dl>
                <dt>Bundle ID</dt>
                <dd>{report.id}</dd>
                <dt>Version</dt>
                <dd>{report.version} ({report.build})</dd>
                <dt>Processor</dt>
                <dd>{report.architecture.toUpperCase()}</dd>
                <dt>Minimum iOS</dt>
                <dd>{report.minimumOS ?? "Unknown"}</dd>
                <dt>Frameworks</dt>
                <dd>{report.frameworks}</dd>
                <dt>Extensions</dt>
                <dd>{report.extensions}</dd>
            </dl>
            <small>Signature validity and device registration require verification on a Mac.</small>
        </section>
    {/if}
    <DetailsCard title="Verify and install on a test device">
        <p>On a Mac with this project’s dependencies installed, check the signed IPA and its provisioning profiles.</p>
        <code>pnpm inspect-ios App.ipa --verify</code>
        <p>
            Use Xcode’s Device Hub or Apple Configurator to install on a registered device with Developer Mode enabled.
        </p>
        <a href="https://developer.apple.com/documentation/xcode/distributing-apps-to-your-development-devices"
            >Apple’s device testing guide</a
        >
    </DetailsCard>
</form>

<style>
    form,
    label,
    input {
        min-width: 0;
    }

    input[type="file"] {
        padding: 0.5rem;
        line-height: 2rem;
    }

    input::file-selector-button {
        font: inherit;
        cursor: pointer;
        border: none;
        border-radius: 0.25rem;
        margin-right: 0.75rem;
        background: var(--subtle);
        color: inherit;
        padding: 0.375rem 0.65rem;
    }

    .report {
        padding: 1rem;
        background: var(--subtle);
        border-radius: 0.5rem;
        overflow-wrap: anywhere;
    }

    dl {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr);
        gap: 0.5rem 1rem;
        font-size: 0.9rem;
    }

    dd,
    p {
        margin: 0;
    }
    dd {
        text-align: right;
    }
    small,
    dt {
        color: var(--muted);
    }
    small,
    p {
        line-height: 1.5;
    }
    p.warning {
        margin-top: 0.5rem;
    }
    [role="alert"],
    .warning {
        color: var(--warning);
    }
</style>
