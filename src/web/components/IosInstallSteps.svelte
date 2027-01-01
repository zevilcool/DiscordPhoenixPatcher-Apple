<script lang="ts">
    import DetailsCard from "./DetailsCard.svelte";
</script>

<DetailsCard title="Install the finished IPA on your iPhone">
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
