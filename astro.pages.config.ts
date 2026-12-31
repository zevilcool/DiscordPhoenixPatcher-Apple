import svelte from "@astrojs/svelte";
import { defineConfig } from "astro/config";
import type { Plugin } from "vite";

function compressedSigner(): Plugin {
    return {
        name: "pages-compressed-signer",
        enforce: "pre",
        transform(code, id) {
            if (!id.endsWith("/ios/wasm/ios_signing.js")) return;
            const source = "new URL('ios_signing_bg.wasm', import.meta.url)";
            if (!code.includes(source)) throw new Error("The signer loader changed. Check Pages compression.");
            return code.replace(
                source,
                `fetch(new URL('ios_signing_bg.wasm.gz', import.meta.url)).then(response => {
                    if (!response.ok || !response.body) throw new Error('Could not download the iOS signer.');
                    return new Response(response.body.pipeThrough(new DecompressionStream('gzip')), {
                        headers: { 'Content-Type': 'application/wasm' }
                    });
                })`
            );
        }
    };
}

export default defineConfig({
    srcDir: "./src/pages-site",
    publicDir: "./pages-public",
    outDir: "./dist/pages",
    site: "https://zevilcool.github.io",
    base: "/DiscordPhoenixPatcher-Apple",
    output: "static",
    session: false,
    integrations: [svelte()],
    vite: {
        worker: { plugins: () => [compressedSigner()] }
    }
});
