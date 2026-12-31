<script lang="ts">
    import { onDestroy, onMount } from "svelte";

    import { architectures, platforms } from "../../desktop/download.ts";
    import { detectMacArchitecture, detectPlatform } from "../browser/architecture.ts";
    import { saveDownload } from "../browser/saveDownload.ts";
    import type { DesktopRequest, DesktopMessage } from "../workers/desktop.worker.ts";

    const { mac = false }: { mac?: boolean } = $props();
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
        if (worker) return;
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
                Removes Phoenix’s account restriction. Patching invalidates Discord’s signature; macOS may block the app
                or close it after launch.
            </p>
        {/if}
    {:else}
        <div>
            <p>
                Once you downloaded the zip, extract it to a place you can easily access. Make sure to keep all files
                together!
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
    <button type="submit" disabled={!!status}
        >{mac
            ? original
                ? "Download original macOS ZIP"
                : "Build patched macOS ZIP"
            : "Build patched desktop ZIP"}</button
    >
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
</form>

<style>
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
