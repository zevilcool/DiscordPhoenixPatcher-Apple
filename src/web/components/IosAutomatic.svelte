<script lang="ts">
    import { onDestroy } from "svelte";

    import { iosSource } from "../../ios/provider.ts";
    import type { ProviderMessage } from "../workers/ios-provider.worker.ts";
    import DetailsCard from "./DetailsCard.svelte";
    import IosInstallSteps from "./IosInstallSteps.svelte";

    let status = $state("");
    let error = $state("");
    let download = $state<{ url: string; file: File; share: boolean }>();
    let worker: Worker | undefined;

    function stop() {
        worker?.terminate();
        worker = undefined;
        status = "";
    }
    function clear() {
        stop();
        if (download) URL.revokeObjectURL(download.url);
        download = undefined;
    }
    function build() {
        if (worker) return;
        clear();
        error = "";
        status = "Starting the iPhone download…";
        try {
            const task = new Worker(new URL("../workers/ios-provider.worker.ts", import.meta.url), { type: "module" });
            worker = task;
            task.onmessage = ({ data }: MessageEvent<ProviderMessage>) => {
                if (task !== worker) return;
                if ("status" in data) {
                    status = data.status;
                    return;
                }
                stop();
                if ("error" in data) {
                    error = data.error;
                    return;
                }
                const file = new File([data.blob], data.filename, { type: "application/octet-stream" });
                let share = false;
                try {
                    share = !!navigator.canShare?.({ files: [file] });
                } catch {}
                download = { url: URL.createObjectURL(file), file, share };
            };
            task.onerror = () => {
                stop();
                error = "The iPhone patch worker stopped. Try again or use the website on a computer.";
            };
            task.postMessage({});
        } catch (cause) {
            stop();
            error = cause instanceof Error ? cause.message : "Could not start the iPhone download.";
        }
    }
    async function share() {
        if (!download) return;
        try {
            await navigator.share({ files: [download.file] });
        } catch (cause) {
            if (!(cause instanceof DOMException && cause.name === "AbortError"))
                error = "Sharing is unavailable. Save the IPA to Files instead.";
        }
    }
    onDestroy(clear);
</script>

<svelte:window onpagehide={clear} />

<section class="automatic" aria-label="Automatic iPhone download">
    <h2>Get Phoenix for iPhone</h2>
    <p>
        Tap once to fetch the source app, check its checksum and patch it in your browser. You don’t need to find or
        upload an IPA.
    </p>
    <p>
        <strong>iOS {iosSource.minimumOS} or later.</strong> Discord {iosSource.version}, about {Math.ceil(
            iosSource.size / 1_000_000
        )} MB before patching. Keep this tab open.
    </p>
    <p class="requirement">
        Already using ESign? Download the patched IPA here, then follow the <a href="#ios-esign-guide"
            >pinned ESign tutorial</a
        > below to sign and install it. The Safari signer also accepts your valid .p12 and development, ad hoc or enterprise
        profiles. Both methods are explained in the pinned guide.
    </p>
    <p class="requirement">
        <strong>iPhone test build.</strong> The provider supplies a thinned iPad IPA. This download corrects its device list
        before signing; it does not restore assets removed by thinning. iPhone installation and launch are still unverified.
    </p>
    <button type="button" onclick={build} disabled={!!status}
        >{download ? "Prepare another IPA" : "Download and patch IPA"}</button
    >
    {#if status}
        <p role="status">{status}</p>
        <progress aria-label="Preparing the iPhone app"></progress>
        <button class="secondary" type="button" onclick={stop}>Cancel</button>
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
    {#if download}
        <section class="result" aria-label="Your patched iPhone app">
            <strong>Your iPhone test IPA is ready</strong>
            <a class="primary" href={download.url} download={download.file.name}>Save Phoenix IPA</a>
            {#if download.share}<button class="secondary" type="button" onclick={share}>Share IPA</button>{/if}
            <small>{download.file.name} · {(download.file.size / 1_000_000).toFixed(1)} MB</small>
            <p>
                Save the file, then import it into ESign using the pinned guide below, or choose another signing method.
                This download is not signed for your device yet.
            </p>
            <p>
                Push notifications after re-signing are unverified. See <a href="#ios-notifications"
                    >notification help</a
                > before installing.
            </p>
        </section>
    {/if}
    <IosInstallSteps />
    <DetailsCard title="Source and verification">
        <p>
            The source IPA comes from dl.redeem.saarland, a third-party mirror. The download service and this browser
            both check the checksum published by <a href={iosSource.reference} target="_blank" rel="noopener noreferrer"
                >Sunbird</a
            > before patching.
        </p>
        <p>
            The patch changes the Phoenix access gate, sideload startup and the supported-device list of this exact
            checksum-verified source. It preserves the existing device families, required capabilities and minimum iOS
            version. It does not decrypt apps or include the experimental Vencord port.
        </p>
        <code>{iosSource.sha256}</code>
    </DetailsCard>
</section>

<style>
    .automatic,
    .result {
        display: grid;
        gap: 1rem;
        min-width: 0;
    }
    h2,
    p {
        margin: 0;
    }
    h2 {
        font-size: 1.4rem;
    }
    p {
        color: var(--muted);
        line-height: 1.55;
    }
    .requirement,
    .result {
        padding: 1rem;
        background: var(--subtle);
        border: 1px solid var(--border);
        border-radius: 0.5rem;
    }
    .primary {
        display: grid;
        place-items: center;
        min-height: 3rem;
        border-radius: 0.5rem;
        background: var(--accent);
        color: var(--accent-text);
        text-decoration: none;
        font-weight: 600;
    }
    .secondary {
        background: transparent;
        color: var(--accent);
        border: 1px solid var(--accent);
    }
    a {
        color: var(--accent);
    }
    code {
        overflow-wrap: anywhere;
        user-select: all;
    }
    progress {
        width: 100%;
    }
    [role="alert"] {
        color: var(--warning);
    }
</style>
