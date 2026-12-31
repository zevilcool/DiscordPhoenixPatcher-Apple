<script lang="ts">
    import { onDestroy, onMount } from "svelte";

    import { architectures, platforms } from "../../desktop/download.ts";
    import { detectMacArchitecture, detectPlatform } from "../browser/architecture.ts";
    import { saveDownload } from "../browser/saveDownload.ts";
    import type { DesktopRequest, DesktopMessage } from "../workers/desktop.worker.ts";
    import DetailsCard from "./DetailsCard.svelte";
    import VesktopDownload from "./VesktopDownload.svelte";

    const { mac = false, staticSite = false }: { mac?: boolean; staticSite?: boolean } = $props();
    let client = $state("phoenix");
    let platform = $state<DesktopRequest["platform"]>("linux");
    let arch = $state<DesktopRequest["arch"]>("x64");
    let original = $state(false);
    let edited = false;
    let experiments = $state(true);
    let status = $state("");
    let error = $state("");
    let warnings = $state<string[]>([]);
    let download = $state<{ url: string; filename: string }>();
    let worker: Worker | undefined;

    onMount(async () => {
        if (!mac) {
            if (/Win/.test(navigator.platform)) platform = "win";
            return;
        }
        arch = "arm64";
        if (detectPlatform(navigator) === "macos") {
            const detected = await detectMacArchitecture(navigator);
            if (detected && !edited && !worker) arch = detected;
        }
    });

    function finish() {
        worker?.terminate();
        worker = undefined;
        status = "";
    }

    function reset() {
        edited = true;
        if (download) {
            URL.revokeObjectURL(download.url);
            download = undefined;
        }
        error = "";
        warnings = [];
    }

    function submit(event: SubmitEvent) {
        event.preventDefault();
        if (worker || client !== "phoenix" || staticSite) return;
        reset();
        status = "Downloading the desktop app…";
        try {
            worker = new Worker(new URL("../workers/desktop.worker.ts", import.meta.url), { type: "module" });
            worker.onmessage = ({ data }: MessageEvent<DesktopMessage>) => {
                if ("status" in data) {
                    status = data.status;
                    return;
                }
                if ("warning" in data) {
                    warnings.push(data.warning);
                    return;
                }
                finish();
                if ("error" in data) {
                    error = data.error;
                    return;
                }
                download = saveDownload(data.zip, data.filename);
            };
            worker.onerror = event => {
                error = event.message || "The desktop download worker stopped.";
                finish();
            };
            worker.postMessage({
                platform: mac ? "osx" : platform,
                arch,
                experiments,
                original: mac && original
            } satisfies DesktopRequest);
        } catch (cause) {
            error = cause instanceof Error ? cause.message : "Could not start the desktop download.";
            finish();
        }
    }

    onDestroy(() => {
        worker?.terminate();
        if (download) {
            URL.revokeObjectURL(download.url);
        }
    });
</script>

<form onsubmit={submit}>
    <fieldset class="client-picker" disabled={!!status}>
        <legend>Desktop app</legend>
        <label>
            <input type="radio" name="client" bind:group={client} value="phoenix" onchange={reset} />
            Discord Phoenix
        </label>
        <label>
            <input type="radio" name="client" bind:group={client} value="vencord" onchange={reset} />
            Vencord desktop
        </label>
    </fieldset>

    {#if client === "vencord"}
        <p>
            <strong>Vesktop</strong> runs Discord with Vencord plugins and themes in a separate app. Phoenix and its account
            restrictions stay unchanged.
        </p>
    {:else if mac}
        <p>Check About This Mac for your chip or processor.</p>
    {:else}
        <p>Download and patch Phoenix from Discord’s server.</p>
    {/if}

    {#if !mac || client === "phoenix"}
        <div class="form-fields">
            {#if mac}
                <label>
                    Mac processor
                    <select bind:value={arch} disabled={!!status} onchange={reset}>
                        <option value="arm64">Apple silicon (ARM64)</option>
                        <option value="x64">Intel (x64)</option>
                    </select>
                </label>
                <label>
                    Build type
                    <select bind:value={original} disabled={!!status} onchange={reset}>
                        <option value={false}>Patched executable (removes account restriction)</option>
                        <option value={true}>Original executable (signed)</option>
                    </select>
                </label>
            {:else}
                <label>
                    Operating system
                    <select bind:value={platform} disabled={!!status} onchange={reset}>
                        {#each Object.entries(platforms) as [value, label]}
                            {#if value !== "osx"}<option {value}>{label}</option>{/if}
                        {/each}
                    </select>
                </label>
                <label>
                    Architecture
                    <select bind:value={arch} disabled={!!status} onchange={reset}>
                        {#each Object.entries(architectures) as [value, label]}
                            <option {value}>{label}</option>
                        {/each}
                    </select>
                </label>
            {/if}
        </div>
    {/if}

    {#if client === "vencord"}
        <VesktopDownload platform={mac ? "osx" : platform} {arch} />
    {:else}
        {#if !mac || !original}
            <label class="experiments-option">
                <input type="checkbox" bind:checked={experiments} disabled={!!status} onchange={reset} />
                Enable Discord Experiments
            </label>
        {/if}

        {#if mac}
            {#if original}
                <p>
                    Preserves Discord’s executable and signature files. Phoenix access still depends on your Discord
                    account. Verify the extracted app on a Mac before opening it.
                </p>
            {:else}
                <p class="warning">
                    Removes Phoenix’s account restriction. Patching invalidates Discord’s signature; macOS may block the
                    app or close it after launch.
                </p>
            {/if}
        {:else}
            <div>
                <p>
                    Once you downloaded the zip, extract it to a place you can easily access. Make sure to keep all
                    files together!
                </p>
                <p>
                    Run the app by opening
                    <strong>
                        {#if platform === "win"}
                            DiscordDevelopment.exe
                        {:else}
                            DiscordDevelopment
                        {/if}
                    </strong>
                </p>
            </div>
        {/if}
        {#if staticSite}
            <p>Build Phoenix on your computer. Download the source and install dependencies using Run locally above.</p>
            <code
                >node scripts/patchDesktop.ts --platform {mac ? "osx" : platform} --architecture {arch}{mac && original
                    ? " --original"
                    : ""}{!experiments ? " --no-experiments" : ""}</code
            >
        {:else}
            <button type="submit" disabled={!!status}
                >{mac
                    ? original
                        ? "Download original macOS ZIP"
                        : "Build patched macOS ZIP"
                    : "Build patched desktop ZIP"}</button
            >
        {/if}
        {#if status}
            <small role="status">{status}</small>
        {/if}
        {#if error}
            <small role="alert">{error}</small>
        {/if}
        {#each warnings as warning}
            <small role="status">{warning}</small>
        {/each}
        {#if download}
            <a href={download.url} download={download.filename}>Save {download.filename}</a>
        {/if}
        {#if mac}
            <DetailsCard title="Verify the extracted app">
                <p>Run this from the project folder on a Mac, replacing the path with the extracted app’s location.</p>
                <code>pnpm inspect-mac "/path/to/Discord Development.app"</code>
                <p>If macOS blocks the patched app, keep Gatekeeper enabled and use the signed original build.</p>
            </DetailsCard>
        {/if}
    {/if}
</form>

<style>
    .client-picker {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
        gap: 0.5rem;
        min-width: 0;
        margin: 0;
        padding: 0;
        border: 0;
    }

    .client-picker legend {
        font-weight: 600;
        margin-bottom: 0.45rem;
        padding: 0;
    }

    .client-picker label {
        display: flex;
        align-items: center;
        min-height: 2.8rem;
        padding-inline: 0.75rem;
        border: 1px solid var(--border);
        border-radius: 0.5rem;
        cursor: pointer;
    }

    .client-picker label:has(:checked) {
        background: color-mix(in srgb, var(--accent) 9%, var(--surface));
        color: var(--accent);
        border-color: var(--accent);
    }

    .client-picker input {
        accent-color: var(--accent);
        margin: 0;
        width: 1rem;
        height: 1rem;
    }

    code {
        user-select: all;
    }

    .experiments-option {
        display: flex;
        align-items: center;
    }

    small {
        overflow-wrap: anywhere;
    }

    p {
        margin: 0;
        line-height: 1.5;
        color: var(--muted);
    }

    .warning {
        color: var(--warning);
    }
</style>
