<script lang="ts">
    import type { architectures, platforms } from "../../desktop/download.ts";
    import { vesktopAsset, vesktopRelease, vesktopSource, vesktopVersion } from "../../desktop/vesktop.ts";
    import DetailsCard from "./DetailsCard.svelte";

    let { platform, arch }: { platform: keyof typeof platforms; arch: keyof typeof architectures } = $props();
    const asset = $derived(vesktopAsset(platform, arch));
    const format = $derived(platform === "osx" ? "Universal DMG" : platform === "win" ? "ZIP" : "AppImage");
    let files = $state<FileList>();
    const verification = $derived(files?.[0] && verify(files[0], asset));

    async function verify(file: File, expected: typeof asset) {
        if (file.size !== expected.size)
            return `The file size doesn’t match ${expected.filename}. Check the selected download.`;
        if (!crypto.subtle) return "Open this page over HTTPS or use the CLI to verify the download.";
        const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
        const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
        if (hex !== expected.sha256) return "The SHA-256 differs. Don’t open this file. Download a fresh copy.";
    }
</script>

<div aria-live="polite" class="release">
    <a class="download" href={asset.url}>
        Download Vesktop {vesktopVersion}
        <small>{format} · {(asset.size / 1_000_000).toFixed(1)} MB</small>
    </a>
    <p>
        {#if platform === "win"}
            Extract the ZIP, keep the files together and open <strong>vesktop.exe</strong>.
        {:else if platform === "linux"}
            In the file’s properties, allow the AppImage to run as a program, then open it.
        {:else}
            This download works on Apple silicon and Intel. Open the DMG and drag Vesktop to Applications.
        {/if}
        Stay online for the first launch so Vesktop can download Vencord.
    </p>
</div>

<DetailsCard title="Verify the download" description="SHA-256">
    <label>
        Select {asset.filename}
        <input type="file" bind:files />
    </label>
    <p>The file stays on this device. Your browser checks its size and SHA-256.</p>
    {#if verification}
        {#await verification}
            <strong role="status">Checking the download…</strong>
        {:then error}
            {#if error}
                <strong role="alert">{error}</strong>
            {:else}
                <strong role="status">Verified. The file matches {asset.filename}.</strong>
            {/if}
        {:catch}
            <strong role="alert">Couldn’t read this file. Select it again or use the CLI.</strong>
        {/await}
    {/if}
    <p>Expected SHA-256</p>
    <code>{asset.sha256}</code>
    <p>To download and verify in one step, run this in the project folder.</p>
    <code>pnpm vencord --platform {platform}{platform === "osx" ? "" : ` --architecture ${arch}`}</code>
</DetailsCard>

<footer>
    <div class="links">
        <a href={vesktopRelease}>Release notes</a>
        <a href={`${vesktopSource}/releases/latest`}>Latest release</a>
        <a href={vesktopSource}>Vesktop source</a>
    </div>
    <small>Downloads come directly from the Vencord project on GitHub. This patcher is independent.</small>
</footer>

<style>
    .release,
    footer {
        display: grid;
        gap: 0.75rem;
    }

    .download {
        display: flex;
        align-items: center;
        justify-content: center;
        flex-wrap: wrap;
        gap: 0.25rem 0.75rem;
        border-radius: 0.5rem;
        font-weight: 600;
        text-decoration: none;
        text-align: center;
        background: var(--accent);
        color: var(--accent-text);
        padding: 0.875rem;
    }

    .download:hover {
        text-decoration: underline;
    }

    .links {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem 1rem;
        font-size: 0.875rem;
        font-weight: 600;
    }

    a {
        color: var(--accent);
        text-underline-offset: 0.2em;
    }

    p,
    footer {
        margin: 0;
        color: var(--muted);
        line-height: 1.5;
    }

    code {
        user-select: all;
        overflow-wrap: anywhere;
        padding: 0.5rem;
        border-radius: 0.375rem;
        background: color-mix(in srgb, var(--accent) 9%, var(--surface));
    }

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
        border: 0;
        border-radius: 0.375rem;
        background: var(--accent);
        color: var(--accent-text);
        padding: 0.25rem 0.75rem;
        cursor: pointer;
    }

    [role="alert"] {
        color: var(--warning);
    }
</style>
