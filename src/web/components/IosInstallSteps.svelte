<script lang="ts">
    import { iosSource } from "../../ios/provider.ts";
    import DetailsCard from "./DetailsCard.svelte";
    import IosEsignGuide from "./IosEsignGuide.svelte";
</script>

<IosEsignGuide />
<DetailsCard title="Free signing without a computer" description="First-time setup: iOS 27 or newer">
    <p>
        <strong>Check Settings → General → About → iOS Version first.</strong> This method needs iOS or iPadOS 27 or newer,
        Wi-Fi and a free Apple account. SideInstaller documents this setup without a computer or paid signing membership.
    </p>
    <ol>
        <li>
            In Safari, tap <strong>Download and patch IPA</strong> above, then <strong>Save Phoenix IPA</strong>. Save
            <strong>Discord-Phoenix-{iosSource.version}.ipa</strong> in Files → Downloads.
        </li>
        <li>
            Get <a href="https://apps.apple.com/app/id1543537943" target="_blank" rel="noopener noreferrer"
                >a-Shell mini</a
            >
            and
            <a href="https://apps.apple.com/app/id1441195209" target="_blank" rel="noopener noreferrer">WireGuard</a>
            from the App Store. Download the official
            <a href="https://sideinstaller.net/loopback" target="_blank" rel="noopener noreferrer"
                >Loopback configuration</a
            >. In WireGuard, tap <strong>+ → Create from file or archive</strong>, select it and turn on Loopback.
        </li>
        <li>
            Open <a href="https://sideinstaller.net/install.html" target="_blank" rel="noopener noreferrer"
                >SideInstaller’s free setup guide</a
            >. Run its current siboot command in a-Shell mini. Allow local network access, choose SideInstaller and tap
            <strong>Install</strong>, then <strong>Start pairing</strong>.
        </li>
        <li>
            Keep the pairing Picture in Picture open. Go to <strong
                >Settings → Privacy & Security → Developer Mode</strong
            >
            and follow the guide to enable Developer Mode if needed. Tap <strong>Pair with siboot</strong> and enter your
            passcode and the displayed pairing code.
        </li>
        <li>
            Return to a-Shell and complete siboot’s Apple account sign-in and verification prompts. Trust your account
            in <strong>Settings → General → VPN & Device Management</strong> if asked. Open SideInstaller, sign in and
            choose <strong>Install SideStore</strong>. Keep Wi-Fi and Loopback on.
        </li>
        <li>Use the SideStore steps in the next guide to install your saved Phoenix IPA and refresh it for free.</li>
    </ol>
    <p>
        <strong>On iOS 18–26:</strong> this first-time phone setup does not apply. If SideStore is already set up, use the
        next guide. Otherwise, its standard setup needs a computer once; later signing and refreshing happen on the phone.
    </p>
    <p>
        Use the official setup links above. Enter your Apple credentials only in the tools you chose to trust; this
        patcher does not ask for them. These instructions follow the projects’ documentation. Installing and launching
        this Phoenix build through them still needs a physical iPhone check.
    </p>
</DetailsCard>
<DetailsCard title="Install and refresh free with SideStore" description="SideStore must already be set up">
    <ol>
        <li>Save the finished Phoenix IPA from this page to Files.</li>
        <li>
            Connect to Wi-Fi and the local VPN configured for your SideStore installation. Open SideStore and sign in
            with the Apple account used for its setup.
        </li>
        <li>
            Under <strong>My Apps</strong>, refresh SideStore first if setup has just finished. Then tap
            <strong>+</strong> and select <strong>Discord-Phoenix-{iosSource.version}.ipa</strong> from Files.
        </li>
        <li>Wait for signing and installation to finish, then open Discord Phoenix from the Home Screen.</li>
        <li>
            Before the 7-day expiry, reconnect to Wi-Fi and the configured local VPN. Open SideStore →
            <strong>My Apps</strong> and refresh both SideStore and Phoenix. Keep SideStore refreshed so it can keep signing.
        </li>
    </ol>
    <p>
        A free Apple account allows three active sideloaded apps, including SideStore and any other sideloading tool. It
        also limits App IDs. If an app limit or extension error appears, use SideStore’s help before retrying. Standard
        SideStore installation needs a computer once; having an IPA in Files is not enough to start it.
    </p>
    <a href="https://docs.sidestore.io/docs/installation/install" target="_blank" rel="noopener noreferrer">
        Official SideStore setup and local VPN instructions
    </a>
    <a href="https://docs.sidestore.io/docs/faq" target="_blank" rel="noopener noreferrer">
        SideStore free-account limits and help
    </a>
</DetailsCard>
<DetailsCard title="Already have signing files? Sign locally in Safari" description="Your own certificate and profiles">
    <p>
        You need a valid Apple Development or Apple Distribution identity (.p12 or .pfx), its password if set, and
        development, ad hoc or enterprise provisioning profiles (.mobileprovision). Your developer team must provide
        profiles covering the app’s original bundle ID and every extension, with the required capabilities. Development
        and ad hoc profiles must list your iPhone; enterprise profiles use ProvisionsAllDevices instead. This website
        does not create signing credentials or register devices.
    </p>
    <ol>
        <li>Save the finished Phoenix IPA to Files using the download button above.</li>
        <li>
            On this page, open <strong>Advanced: I already have an IPA</strong> below the guides and select the saved Phoenix
            IPA.
        </li>
        <li>
            Turn off <strong>Remove account restriction</strong> because this IPA is already patched. Turn on
            <strong>Sign on this device</strong>.
        </li>
        <li>
            Select your signing identity and all matching provisioning profiles. Enter the certificate password, or
            leave it blank if the identity has none.
        </li>
        <li>
            Tap <strong>Sign IPA</strong>, keep Safari open, then choose <strong>Save IPA to Files</strong> when it finishes.
            Signing files and the password stay on this device.
        </li>
        <li>
            Install through your developer team’s supported distribution service or managed installer. The website
            produces a signed file; saving it to Files does not install it.
        </li>
    </ol>
</DetailsCard>
<DetailsCard title="Use a free Apple account with a computer" description="Sideloadly · Mac or Windows">
    <p>You need a Mac or Windows PC, a USB cable and your Apple account for this method.</p>
    <ol>
        <li>
            Open <a href="https://sideloadly.io/" target="_blank" rel="noopener noreferrer">Sideloadly</a> on the computer.
            Follow its Windows iTunes and iCloud setup if needed.
        </li>
        <li>Connect and unlock your iPhone. Tap Trust, then select your iPhone in Sideloadly’s device list.</li>
        <li>
            Drag the finished IPA into Sideloadly. Under Advanced Options, set the name to Discord Phoenix and leave
            automatic Bundle ID enabled to keep regular Discord alongside it.
        </li>
        <li>
            Enter your Apple account in Sideloadly and click Start. Complete its verification prompts. This website does
            not ask for your Apple password.
        </li>
        <li>
            On iPhone, trust your account under Settings → General → VPN & Device Management if asked. Enable Developer
            Mode under Settings → Privacy & Security and follow the restart prompts.
        </li>
        <li>Open the newly installed Discord Phoenix app and sign in.</li>
    </ol>
    <p>
        A free Apple account needs an app refresh within 7 days. Enable Sideloadly’s automatic refresh and keep the
        computer available, or install again with the same Apple account and Bundle ID.
    </p>
    <p>
        If signing reports extension limits, review Sideloadly’s Remove app extensions option. Removing them disables
        their widgets, sharing and broadcast features. For a passkey error, choose another sign-in method such as an
        authenticator code.
    </p>
    <a href="https://sideloadly.io/faq" target="_blank" rel="noopener noreferrer">Sideloadly help and refresh setup</a>
</DetailsCard>
<DetailsCard title="Already using AltStore Classic?">
    <p>
        Save the finished IPA to Files. Keep AltServer reachable from your iPhone, then open AltStore Classic → My Apps
        → + and select the IPA. Refresh before the 7-day expiry with a free account.
    </p>
    <a
        href="https://faq.altstore.io/altstore-classic/how-to-install-altstore-macos"
        target="_blank"
        rel="noopener noreferrer">AltStore setup for Mac</a
    >
    <a
        href="https://faq.altstore.io/altstore-classic/how-to-install-altstore-windows"
        target="_blank"
        rel="noopener noreferrer">AltStore setup for Windows</a
    >
</DetailsCard>

<style>
    p {
        margin: 0;
    }
    ol {
        display: grid;
        gap: 0.8rem;
        padding-left: 1.25rem;
        margin: 0;
    }
    a {
        color: var(--accent);
    }
</style>
