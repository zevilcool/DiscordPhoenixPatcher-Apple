<script lang="ts">
    import { iosSource } from "../../ios/provider.ts";
</script>

<section id="ios-esign-guide" class="pinned-guide" aria-labelledby="esign-title">
    <p class="pinned-label">Pinned tutorial</p>
    <h3 id="esign-title">Sign and install with ESign</h3>
    <p>
        Use this guide if ESign is already installed on your iPhone. You need a valid signing identity (.p12), its
        password and a matching provisioning profile (.mobileprovision) you are authorized to use. ESign is free; it
        does not create signing credentials for you.
    </p>
    <p class="instruction">
        <strong>Patch here, sign in ESign.</strong> Use <strong>Download and patch IPA</strong> above. You do not need
        to open this website’s advanced signer for the ESign steps below. You can also use the same signing files with
        <strong>Sign on this device</strong>; that guide follows the ESign steps.
    </p>
    <ol>
        <li>
            Tap <strong>Download and patch IPA</strong>, wait, then tap <strong>Save Phoenix IPA</strong>. Save
            <strong>{iosSource.outputFilename}</strong> to Files → Downloads.
        </li>
        <li>
            In ESign, open <strong>File → ⋯ → Import</strong>. Select your .p12 and .mobileprovision files. If they are
            zipped, import the ZIP and unzip it first.
        </li>
        <li>
            Tap the .p12 → <strong>Import Certificate Management</strong>, then enter its password. Import the
            .mobileprovision into certificate management too. Menu names can vary by ESign version.
        </li>
        <li>
            Use <strong>File → ⋯ → Import</strong> again to select the Phoenix IPA. Tap the imported IPA →
            <strong>Import App Library</strong>.
        </li>
        <li>
            Open <strong>Apps → Unsigned</strong>, tap Phoenix → <strong>Signature</strong>. Choose your valid
            certificate and matching profile.
        </li>
        <li>
            Enable <strong>Install after signed</strong>, tap <strong>Signature</strong> and wait. Accept
            <strong>Install</strong> when iOS asks.
        </li>
        <li>
            Wait for the app to finish installing on the Home Screen. Follow iOS’s device setup prompts for your signing
            method, then open Discord Phoenix.
        </li>
    </ol>
    <aside id="ios-notifications" aria-labelledby="ios-notifications-title">
        <h4 id="ios-notifications-title">Not receiving notifications?</h4>
        <p>
            Re-signing Phoenix in ESign, Safari or another installer can interrupt Discord’s push service. Apple checks
            the signed app identity, push environment and the credentials used by the app provider’s server. A paid
            certificate or an unchanged Bundle ID alone does not restore delivery. Push on this re-signed build is
            unverified.
        </p>
        <ol>
            <li>
                In iPhone Settings → Notifications, select the installed app and enable <strong
                    >Allow Notifications</strong
                >. Check Focus and Scheduled Summary too.
            </li>
            <li>
                Check Discord’s in-app notification settings and whether the server, channel or conversation is muted.
            </li>
            <li>
                Put Phoenix in the background without swiping it closed, lock the phone, and test an incoming direct
                message while Discord on your computer is inactive.
            </li>
            <li>
                If your signing files authorize them, retain the original Bundle ID, push entitlement and
                NotificationService extension. Safari reports the final push environment and changes to the source
                identity after signing.
            </li>
        </ol>
        <p>
            The patcher retains the source IPA’s notification extension and push entitlement. If your profile does not
            authorize push, the Safari signer stops instead of removing that entitlement. Keeping it still needs the app
            provider’s matching APNs service; this website cannot supply Discord’s provider credentials.
        </p>
        <p>Use App Store Discord if you need reliable push notifications while this build is being tested.</p>
        <p>
            <a
                href="https://developer.apple.com/documentation/usernotifications/establishing-a-token-based-connection-to-apns"
                target="_blank"
                rel="noopener noreferrer">Apple’s APNs identity requirements</a
            >
            ·
            <a
                href="https://support.discord.com/hc/en-us/articles/218892547--Mobile-Notifications-Settings-101"
                target="_blank"
                rel="noopener noreferrer">Discord notification settings</a
            >
        </p>
    </aside>
    <aside aria-labelledby="ios-thinning-error-title">
        <h4 id="ios-thinning-error-title">SideInstaller says DeviceNotSupportedByThinning?</h4>
        <p>
            Older downloads kept an iPad-only supported-device list. Delete the old IPA from Files and your signer’s
            imported app library, download the new <strong>{iosSource.outputFilename}</strong> above, then sign and install
            that new file. An already signed copy must be signed again after its metadata changes.
        </p>
        <p>
            This corrects the known device-list rejection. It does not establish full iPhone compatibility or restore
            thinned assets. If installation or launch still fails, keep the exact error for testing; use an iPhone or
            universal source IPA when available.
        </p>
    </aside>
    <aside aria-labelledby="esign-profile-error-title">
        <h4 id="esign-profile-error-title">Previously saw the registered-devices profile error?</h4>
        <p class="error-example">Choose a development or ad hoc profile that lists registered devices.</p>
        <p>
            That message came from this website’s advanced signer. It now accepts valid enterprise profiles with
            <strong>ProvisionsAllDevices</strong> enabled, without requiring a registered-device list. Development and ad
            hoc profiles still need registered devices. App Store profiles cannot install an IPA directly.
        </p>
        <p>
            A filename such as <strong>The Saudi British Bank.mobileprovision</strong> does not establish the profile’s type,
            validity or permission to use it. A .mobileprovision alone is not a signing identity. Ask the issuer if your certificate
            or profile is expired, revoked or does not cover this installation.
        </p>
    </aside>
    <details>
        <summary>Use the same signing files in Safari</summary>
        <ol>
            <li>Save the patched Phoenix IPA using the download button above.</li>
            <li>
                Open <strong>Advanced: I already have an IPA</strong> below the guides. Select the saved IPA, turn off
                <strong>Remove account restriction</strong>
                because it is already patched, and turn on
                <strong>Sign on this device</strong>.
            </li>
            <li>
                Select your .p12 or .pfx, enter its password, and select the matching .mobileprovision files for the app
                and its extensions. A valid wildcard profile can cover multiple bundles when its permissions allow them.
            </li>
            <li>
                Leave the optional UDID blank for enterprise profiles. For development or ad hoc profiles, your iPhone
                must be registered; enter its UDID if you want that checked.
            </li>
            <li>
                Tap <strong>Sign IPA</strong>, keep Safari open, then choose <strong>Save IPA to Files</strong>. Your
                signing files and password are processed on this device.
            </li>
            <li>
                Install through your organization’s compatible installer. Saving the signed IPA does not install it. Use
                the ESign steps above if you want ESign to handle signing and installation together.
            </li>
        </ol>
    </details>
    <p>
        If installation fails inside ESign, check the certificate, matching profile, expiry and device coverage with
        their issuer. Successful signing does not guarantee installation or launch; this Phoenix build still needs a
        physical iPhone check with ESign.
    </p>
    <div class="help-links">
        <a href="https://esign.yyyue.xyz/" target="_blank" rel="noopener noreferrer">ESign developer’s website</a>
        <a href="https://support.apple.com/en-us/118254" target="_blank" rel="noopener noreferrer"
            >Apple’s guide for your organization’s enterprise apps</a
        >
    </div>
</section>

<style>
    .pinned-guide {
        display: grid;
        gap: 0.9rem;
        min-width: 0;
        padding: 1rem;
        border: 2px solid var(--accent);
        border-radius: 0.75rem;
        overflow-wrap: anywhere;
        scroll-margin-top: 1rem;
    }
    h3,
    h4,
    p,
    ol {
        margin: 0;
    }
    h3 {
        font-size: 1.25rem;
    }
    h4 {
        font-size: 1rem;
    }
    p,
    li {
        line-height: 1.55;
    }
    .pinned-label {
        color: var(--accent);
        font-size: 0.8rem;
        font-weight: 700;
    }
    ol {
        display: grid;
        gap: 0.8rem;
        padding-left: 1.25rem;
    }
    .instruction,
    aside {
        padding: 0.85rem;
        border-radius: 0.5rem;
        background: var(--subtle);
    }
    aside,
    .help-links {
        display: grid;
        gap: 0.75rem;
    }
    details {
        border: 1px solid var(--border);
        border-radius: 0.5rem;
        padding: 0.75rem;
    }
    summary {
        cursor: pointer;
        font-weight: 600;
    }
    details[open] summary {
        margin-bottom: 0.9rem;
    }
    .error-example {
        padding-left: 0.75rem;
        border-left: 2px solid var(--border);
        font-style: italic;
    }
    a {
        color: var(--accent);
    }
</style>
