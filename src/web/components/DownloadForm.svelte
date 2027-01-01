<script lang="ts">
    import { onDestroy, onMount } from "svelte";

    import { defaultPackage, validatePackage } from "../../android/manifest.ts";
    import { generateKey } from "../../android/sign.ts";
    import { architectures, densities, languages, selectedSplits } from "../../android/splits.ts";
    import type { Progress } from "../../shared/progress.ts";
    import { detectAndroidArchitecture } from "../browser/architecture.ts";
    import { saveDownload } from "../browser/saveDownload.ts";
    import type { BuildMessage, BuildRequest, SplitProgress } from "../workers/android.worker.ts";
    import DetailsCard from "./DetailsCard.svelte";

    const localKeyStorage = "discord-phoenix-patcher-local-signing-key";
    let manual = $state(false);
    const splitLabels = ["Base APK", "Architecture APK", "Screen density APK", "Language APK"];

    let architecture = $state("arm64_v8a");
    let architectureEdited = false;
    let density = $state("xxhdpi");
    let language = $state("en");
    let packageName = $state(defaultPackage);
    let downloads = $state<SplitProgress[]>([]);
    let progress = $state<Progress>();
    let error = $state("");
    let busy = $state(false);
    let usingLocalKey = $state(false);
    let generatingKey = $state(false);
    let download = $state<{ url: string; filename: string }>();
    let localFiles = $state<Array<FileList | undefined>>([undefined, undefined, undefined, undefined]);
    const splits = $derived(selectedSplits(architecture, density, language));
    const localReady = $derived(localFiles.every(files => files?.length === 1));
    let worker: Worker | undefined;

    function readLocalKey(): string | null {
        try {
            return localStorage.getItem(localKeyStorage);
        } catch {
            return null;
        }
    }

    function updateSigningStatus(event: StorageEvent) {
        if (event.key === localKeyStorage || event.key === null) {
            usingLocalKey = readLocalKey() !== null;
        }
    }

    function clearDownload() {
        if (download) {
            URL.revokeObjectURL(download.url);
            download = undefined;
        }
    }

    async function generateLocalKey() {
        if (busy || generatingKey) {
            return;
        }
        generatingKey = true;
        error = "";
        try {
            await navigator.locks.request(localKeyStorage, async () => {
                if (localStorage.getItem(localKeyStorage) === null) {
                    const key = await generateKey();
                    localStorage.setItem(localKeyStorage, JSON.stringify(key));
                }
            });
            usingLocalKey = true;
            clearDownload();
        } catch {
            error = "Could not generate and save a local signing key in this browser.";
        } finally {
            generatingKey = false;
        }
    }

    function finish() {
        worker?.terminate();
        worker = undefined;
        busy = false;
        downloads = [];
        progress = undefined;
    }

    function submit(event: SubmitEvent) {
        event.preventDefault();
        if (busy || generatingKey || (manual && !localReady)) {
            return;
        }
        busy = true;
        error = "";
        clearDownload();
        try {
            validatePackage(packageName);
            const savedKey = readLocalKey();
            usingLocalKey = savedKey !== null;
            const key: JsonWebKey | undefined = savedKey === null ? undefined : JSON.parse(savedKey);
            worker = new Worker(new URL("../workers/android.worker.ts", import.meta.url), { type: "module" });
            const task = worker;
            worker.onmessage = ({ data }: MessageEvent<BuildMessage>) => {
                if (task !== worker) return;
                if ("downloads" in data) {
                    downloads = data.downloads;
                    return;
                }
                if ("download" in data) {
                    downloads = downloads.map(file => (file.split === data.download.split ? data.download : file));
                    return;
                }
                if ("status" in data) {
                    downloads = [];
                    progress = data;
                    return;
                }
                if ("error" in data) {
                    error = data.error;
                } else {
                    download = saveDownload(data.apk, data.filename);
                }
                finish();
            };
            worker.onerror = event => {
                if (task !== worker) return;
                error = event.message || "The build worker stopped.";
                finish();
            };
            worker.postMessage({
                architecture,
                density,
                language,
                packageName,
                key,
                files: manual ? localFiles.map(files => files![0]) : undefined
            } satisfies BuildRequest);
        } catch (cause) {
            error = cause instanceof Error ? cause.message : "Could not start the build.";
            finish();
        }
    }

    function formatSize(bytes: number) {
        if (bytes < 1024 * 1024) {
            return `${Math.round(bytes / 1024)} KiB`;
        }
        return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
    }

    onDestroy(() => {
        worker?.terminate();
        clearDownload();
    });

    onMount(async () => {
        usingLocalKey = readLocalKey() !== null;
        for (const locale of navigator.languages) {
            const code = locale.split("-")[0].toLowerCase();
            if (Object.hasOwn(languages, code)) {
                language = code;
                break;
            }
        }

        density = window.devicePixelRatio * 160 < 360 ? "hdpi" : "xxhdpi";

        const detected = await detectAndroidArchitecture(navigator);
        if (detected && !architectureEdited && !busy) {
            architecture = detected;
        }
    });
</script>

<svelte:window onstorage={updateSigningStatus} />

<form onsubmit={submit}>
    <button type="submit" disabled={busy || generatingKey || (manual && !localReady)}>Download and patch APK</button>
    {#if busy}<button type="button" onclick={finish}>Cancel</button>{/if}
    <DetailsCard title="Device and app settings" description="Automatic defaults · change if needed">
        <div class="form-fields">
            <label>
                Architecture
                <select
                    name="architecture"
                    bind:value={architecture}
                    onchange={() => (architectureEdited = true)}
                    disabled={busy}
                >
                    {#each Object.entries(architectures) as [value, label]}
                        <option {value}>{label}</option>
                    {/each}
                </select>
            </label>
            <label>
                Screen density
                <select name="density" bind:value={density} disabled={busy}>
                    {#each Object.entries(densities) as [value, label]}
                        <option {value}>{label}</option>
                    {/each}
                </select>
            </label>
            <label>
                Language
                <select name="language" bind:value={language} disabled={busy}>
                    {#each Object.entries(languages) as [value, label]}
                        <option {value}>{label}</option>
                    {/each}
                </select>
            </label>
            <label>
                Package name
                <input
                    bind:value={packageName}
                    required
                    maxlength="127"
                    spellcheck="false"
                    autocapitalize="none"
                    disabled={busy}
                />
            </label>
        </div>
        <label class="manual-option"
            ><input type="checkbox" bind:checked={manual} disabled={busy} /> Use local APK files instead (advanced)</label
        >
        {#if manual}
            <p>Select four matching APK parts. Automatic downloading is the default when this option is off.</p>
            <div class="form-fields">
                {#each splitLabels as label, index}
                    <label>
                        {label} ({splits[index]}.apk)
                        <input type="file" bind:files={localFiles[index]} accept=".apk" required disabled={busy} />
                    </label>
                {/each}
            </div>
            <p>
                These files stay on your device. Keep this tab open while your browser merges, patches and signs the
                APK.
            </p>
        {/if}
        <DetailsCard title="APK signing" status={usingLocalKey ? "Local key" : "Shared key"}>
            <p>
                <strong>Shared key (default).</strong> Updates work across browsers, even after you clear site data. It's
                less secure because anyone can use the shared key to sign an APK that Android could accept as an update.
            </p>
            <p id="local-key-warning">
                <strong>Local key.</strong> Your browser creates and saves a key just for you. Android refuses updates signed
                with a different key. If you switch keys or lose your local key by clearing this site's data, you'll need
                to uninstall and reinstall the app.
            </p>
            {#if !usingLocalKey}
                <button
                    type="button"
                    onclick={generateLocalKey}
                    disabled={busy || generatingKey}
                    aria-describedby="local-key-warning"
                >
                    {generatingKey ? "Generating local signing key…" : "Generate local signing key"}
                </button>
            {/if}
        </DetailsCard>
    </DetailsCard>
    {#if downloads.length}
        <div class="downloads">
            {#each downloads as file (file.split)}
                <div>
                    <div class="download-label">
                        <small>{file.split}.apk</small>
                        <small>
                            {formatSize(file.loaded)}{file.total ? ` / ${formatSize(file.total)}` : ""}{file.done
                                ? " · Done"
                                : ""}
                        </small>
                    </div>
                    <progress
                        aria-label={`Downloading ${file.split}.apk`}
                        value={file.total ? file.loaded : undefined}
                        max={file.total}
                    ></progress>
                </div>
            {/each}
        </div>
    {:else if busy}
        <div>
            <small id="build-status" role="status">{progress?.status ?? "Preparing build…"}</small>
            <progress aria-labelledby="build-status" value={progress?.completed} max={progress?.total}></progress>
        </div>
    {/if}
    {#if error}
        <small role="alert">{error}</small>
    {/if}
    {#if download}
        <section class="install-steps" aria-label="Install your APK">
            <strong>Your APK is ready</strong>
            <a href={download.url} download={download.filename}>Download {download.filename}</a>
            <ol>
                <li>Wait for the download, then tap it or open Files → Downloads.</li>
                <li>If Android asks, allow this browser or Files app to install unknown apps.</li>
                <li>Return to the APK, tap Install, then Open.</li>
            </ol>
        </section>
    {/if}
</form>

<style>
    p {
        margin: 0;
    }

    button[type="button"] {
        justify-self: start;
        border: 1px solid var(--accent);
        background: transparent;
        color: var(--accent);
    }

    .manual-option {
        display: flex;
        align-items: center;
        min-height: 2.75rem;
    }

    .downloads {
        display: grid;
        gap: 0.75rem;
    }

    .download-label {
        display: flex;
        justify-content: space-between;
        gap: 0.5rem;
    }

    progress {
        display: block;
        width: 100%;
        accent-color: var(--accent);
    }

    .install-steps {
        display: grid;
        gap: 0.75rem;
        padding: 1rem;
        border: 1px solid var(--border);
        border-radius: 0.5rem;
        background: var(--subtle);
        overflow-wrap: anywhere;
    }

    .install-steps a {
        color: var(--accent);
    }

    .install-steps ol {
        margin: 0;
        padding-left: 1.25rem;
        line-height: 1.5;
    }

    .install-steps li + li {
        margin-top: 0.5rem;
    }
</style>
