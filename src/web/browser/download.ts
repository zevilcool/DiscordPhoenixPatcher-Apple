export async function fetchApp(
    url: string,
    expected: { size: number; sha256: string },
    progress: (message: string) => void
) {
    const response = await fetch(url, { credentials: "omit" });
    if (!response.ok || !response.body) {
        const detail = response.headers.get("Content-Type")?.startsWith("text/plain") ? await response.text() : "";
        throw new Error(detail || "The app provider could not be reached (HTTP " + response.status + ").");
    }
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    let next = 0;
    for await (const chunk of response.body) {
        size += chunk.length;
        if (size > expected.size) throw new Error("The provider app is larger than expected.");
        chunks.push(new Uint8Array(chunk));
        if (performance.now() > next) {
            progress("Downloading source app… " + Math.floor((size / expected.size) * 100) + "%");
            next = performance.now() + 150;
        }
    }
    if (size !== expected.size) throw new Error("The source app download is incomplete.");
    const blob = new Blob(chunks);
    chunks.length = 0;
    progress("Verifying the source app’s SHA-256…");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
    if (Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("") !== expected.sha256)
        throw new Error("The provider app failed SHA-256 verification. Nothing was patched.");
    return blob;
}
