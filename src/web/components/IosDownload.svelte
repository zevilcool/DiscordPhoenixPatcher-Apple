<script lang="ts">
    import { onDestroy, onMount } from "svelte";

    import type { IpaReport } from "../../ios/archive.ts";
    import type { SignatureReport } from "../../ios/sign.ts";
    import type { IosMessage, IosRequest } from "../workers/ios.worker.ts";
    import DetailsCard from "./DetailsCard.svelte";

    let files = $state<FileList>();
    let version = $state("");
    let patch = $state(true);
    let sign = $state(false);
    let secure = $state(false);
    let certificate = $state<FileList>();
    let profiles = $state<FileList>();
    let password = $state("");
    let device = $state("");
    let report = $state<IpaReport>();
    let signature = $state<SignatureReport>();
    let download = $state<{ url: string; file: File; share: boolean }>();
    let error = $state("");
    let status = $state("");
    let worker: Worker | undefined;

    const action = $derived(
        sign ? (patch ? "Patch and sign IPA" : "Sign IPA") : patch ? "Patch IPA" : "Check compatibility"
    );
    const ready = $derived(files?.length && (!sign || (secure && certificate?.length && profiles?.length)));

    function stop() {
        worker?.terminate();
        worker = undefined;
        status = "";
    }

    function clearCredentials() {
        password = "";
        device = "";
        if (certificate) certificate = new DataTransfer().files;
        if (profiles) profiles = new DataTransfer().files;
    }

    function reset() {
        stop();
        report = undefined;
        signature = undefined;
        if (download) URL.revokeObjectURL(download.url);
        download = undefined;
        error = "";
    }

    function cancel() {
        reset();
        clearCredentials();
    }

    function workerFailed(message: string) {
        const step = status;
        stop();
        if (sign) clearCredentials();
        error = message || "The browser stopped the iOS task.";
        if (step) error += " Last step: " + step;
    }

    function offerDownload(blob: Blob, name: string) {
        const file = new File([blob], name, { type: blob.type });
        let share = false;
        try {
            share = !!navigator.share && !!navigator.canShare?.({ files: [file] });
        } catch {
            // Some browsers disallow file sharing even when Web Share is present.
        }
        download = { url: URL.createObjectURL(file), file, share };
    }

    async function shareFile() {
        const current = download;
        if (!current) return;
        error = "";
        try {
            await navigator.share({ files: [current.file] });
        } catch (cause) {
            if (current === download && !(cause instanceof DOMException && cause.name === "AbortError")) {
                error = "Couldn’t open the share sheet. Save the IPA to Files instead.";
            }
        }
    }

    function submit(event: SubmitEvent) {
        event.preventDefault();
        const ipa = files?.[0];
        if (!ipa || !ready || worker) return;
        reset();
        if (!/\.ipa$/i.test(ipa.name)) {
            error = "Choose an iOS app archive ending in .ipa.";
            return;
        }
        status = sign ? "Starting the signer…" : patch ? "Patching the app on this device…" : "Reading the app…";
        try {
            const task = new Worker(new URL("../workers/ios.worker.ts", import.meta.url), { type: "module" });
            worker = task;
            task.onmessage = ({ data }: MessageEvent<IosMessage>) => {
                if (task !== worker) return;
                if ("status" in data) {
                    status = data.status;
                    return;
                }
                stop();
                if ("error" in data) {
                    if (sign) clearCredentials();
                    error = data.error;
                    return;
                }
                report = data.report;
                signature = data.signature;
                if (signature) clearCredentials();
                if (data.blob) {
                    const suffix = `${patch ? "-patched" : ""}${signature ? "-signed" : ""}.ipa`;
                    offerDownload(data.blob, ipa.name.replace(/\.ipa$/i, suffix));
                }
            };
            task.onerror = event => {
                if (worker !== task) return;
                workerFailed(event.message);
            };
            task.onmessageerror = () => {
                if (worker !== task) return;
                workerFailed("The browser could not read the iOS task’s result.");
            };
            task.postMessage({
                ipa,
                version: version.trim(),
                patch,
                signing: sign
                    ? { certificate: certificate![0], password, profiles: Array.from(profiles!), device: device.trim() }
                    : undefined
            } satisfies IosRequest);
        } catch (cause) {
            stop();
            if (sign) clearCredentials();
            error = cause instanceof Error ? cause.message : "Could not start the iOS worker.";
        } finally {
            password = "";
        }
    }

    onMount(() => {
        secure = window.isSecureContext;
    });
    onDestroy(cancel);
</script>

<svelte:window onpagehide={cancel} />

<form onsubmit={submit} autocomplete="off">
    <label>
        App archive (.ipa)
        <input type="file" bind:files onchange={reset} disabled={!!status} required />
    </label>
    <label>
        iOS version (optional)
        <input
            type="text"
            placeholder="For example, 18.2"
            bind:value={version}
            oninput={reset}
            maxlength="16"
            disabled={!!status}
        />
    </label>
    <label class="option">
        <input type="checkbox" bind:checked={patch} onchange={reset} disabled={!!status} />
        Remove account restriction
    </label>
    <section class="signing">
        <label class="option">
            <input type="checkbox" bind:checked={sign} onchange={cancel} disabled={!!status} />
            Sign on this device
        </label>
        {#if sign && secure}
            <small
                >Use your own Apple Development or Apple Distribution identity. Your files and password stay on this
                device.</small
            >
            <label>
                Signing identity (.p12 or .pfx)
                <input type="file" bind:files={certificate} onchange={reset} disabled={!!status} required />
            </label>
            <label>
                Certificate password
                <input
                    type="password"
                    bind:value={password}
                    oninput={reset}
                    placeholder="Leave blank if none"
                    autocomplete="off"
                    disabled={!!status}
                />
            </label>
            <label>
                Provisioning profiles (.mobileprovision)
                <input type="file" multiple bind:files={profiles} onchange={reset} disabled={!!status} required />
            </label>
            <small>
                Select profiles for the app and all its extensions together. Development and ad hoc profiles must
                include your iPhone; enterprise profiles can cover all devices.
            </small>
            <label>
                Device UDID (optional)
                <input
                    type="text"
                    bind:value={device}
                    oninput={reset}
                    placeholder="Check a registered device"
                    autocapitalize="none"
                    spellcheck="false"
                    maxlength="64"
                    disabled={!!status}
                />
            </label>
            <small>
                Safari can’t read your UDID. Leave it blank to skip this check. Enterprise profiles do not need a
                registered-device UDID.
            </small>
        {:else if sign}
            <small role="alert">Open this page over HTTPS before choosing your signing files.</small>
        {:else}
            <small>
                Sign locally in Safari with your own .p12 and development, ad hoc or enterprise profiles. ESign users
                can use the same valid signing files here, or follow the pinned ESign installation guide.
            </small>
        {/if}
    </section>
    {#if status}
        <button type="button" onclick={cancel}>Cancel</button>
        <small role="status">{status} Keep this tab open.</small>
    {:else if !download}
        <button type="submit" disabled={!ready}>{action}</button>
    {/if}
    {#if !sign}
        <small>
            {patch
                ? "Patching invalidates the original signature. Sign the IPA before installing it."
                : "This check reads the archive without changing it."}
        </small>
    {/if}
    {#if error}
        <p role="alert">{error}</p>
        <small>For signing in ESign, use the <a href="#ios-esign-guide">pinned ESign guide</a>.</small>
    {/if}
    {#if download}
        <div class="actions">
            <a href={download.url} download={download.file.name}>Save IPA to Files</a>
            {#if download.share}
                <button type="button" onclick={shareFile}>Share IPA</button>
            {/if}
        </div>
        <small>{download.file.name} · {(download.file.size / 1_000_000).toFixed(1)} MB</small>
    {/if}
    {#if report}
        <section role="status" class="report">
            <strong class:warning={report.warnings.length}>
                {#if signature}
                    {patch ? "IPA patched and signed" : "IPA signed"}
                {:else if patch}
                    Account restriction removed
                {:else}
                    {report.warnings.length ? "Review these compatibility issues" : "Archive structure passed"}
                {/if}
            </strong>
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
                {#if signature}
                    <dt>Signing</dt>
                    <dd>
                        {signature.development
                            ? "Development"
                            : signature.enterprise
                              ? "Enterprise (in-house)"
                              : "Ad hoc"}
                    </dd>
                    <dt>Earliest expiry</dt>
                    <dd>{new Date(signature.expires).toLocaleDateString()}</dd>
                    <dt>Device UDID</dt>
                    <dd>
                        {signature.enterprise
                            ? "Not required for enterprise profiles"
                            : signature.deviceChecked
                              ? "In every device-restricted profile"
                              : "Not checked"}
                    </dd>
                    <dt>Push entitlement</dt>
                    <dd>{signature.notifications.environment ?? "Not present"}</dd>
                    <dt>Push delivery</dt>
                    <dd>Unverified</dd>
                {/if}
            </dl>
            {#if signature}
                <p>
                    Code signatures checked locally. Use your team’s installation method to put the app on your iPhone.
                </p>
                {#if !signature.notifications.environment}
                    <p class="warning">
                        The app has no push entitlement and cannot register for Apple push notifications. This signer
                        does not add capabilities missing from the source app.
                    </p>
                {:else if signature.notifications.identityChanged}
                    <p class="warning">
                        Signing changed the app’s Apple identity. Its original provider’s push service may no longer
                        deliver notifications. A push entitlement or paid certificate alone does not restore that
                        service.
                    </p>
                {/if}
                {#if signature.notifications.environmentChanged}
                    <p class="warning">
                        The profile changed the push environment. The app provider’s server must use that same
                        environment.
                    </p>
                {/if}
                <small
                    >Push delivery needs a test on the installed app. See <a href="#ios-notifications"
                        >notification help</a
                    >.</small
                >
            {:else if patch}
                <p class="warning">
                    Sign this IPA before installing it. To do that here, turn on “Sign on this device” above.
                </p>
            {:else}
                <small>This check doesn’t verify signing or device registration.</small>
            {/if}
        </section>
    {/if}
    <DetailsCard title="Signing and installation">
        <p>
            Sign only an unencrypted ARM64 build you’re authorized to test. Your team’s development, ad hoc or
            enterprise profiles must cover the original bundle IDs and app capabilities. Enterprise profiles require an
            Apple Distribution identity and ProvisionsAllDevices enabled.
        </p>
        <p>
            Saving an IPA in Safari doesn’t install it. To install without a computer, use your team’s supported
            distribution service or managed device installer. Share only with trusted recipients. Development and ad hoc
            profiles can contain registered device IDs.
        </p>
        <p>On a Mac, you can also use Xcode or Apple Configurator. Enable Developer Mode if iOS asks for it.</p>
        <a href="https://developer.apple.com/documentation/xcode/distributing-apps-to-your-development-devices"
            >Apple’s device testing guide</a
        >
    </DetailsCard>
</form>

<style>
    form,
    label,
    input,
    section {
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
    .option {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        min-height: 2.5rem;
        cursor: pointer;
    }
    .option input {
        margin: 0;
        width: 1.15rem;
        height: 1.15rem;
        accent-color: var(--accent);
    }
    .signing,
    .report {
        padding: 1rem;
        background: var(--subtle);
        border-radius: 0.5rem;
        overflow-wrap: anywhere;
    }
    .signing {
        display: grid;
        padding-top: 0.5rem;
        gap: 0.75rem;
        border: 1px solid var(--border);
    }
    .signing small {
        margin-top: -0.4rem;
    }
    .actions {
        display: flex;
        gap: 0.75rem;
        flex-wrap: wrap;
    }
    .actions > * {
        flex: 1 1 auto;
    }
    a {
        color: var(--accent);
    }
    .actions a {
        display: grid;
        place-items: center;
        padding-inline: 0.75rem;
        min-height: 3rem;
        color: var(--accent-text);
        background: var(--accent);
        text-decoration: none;
        border-radius: 0.5rem;
        font-weight: 600;
    }
    .actions button {
        color: var(--accent);
        border: 1px solid var(--accent);
        background: transparent;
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
