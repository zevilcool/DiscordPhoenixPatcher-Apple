const digests = new WeakMap<Blob, string>();

export async function blobSha256(blob: Blob) {
    const cached = digests.get(blob);
    if (cached) return cached;
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
    const digest = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    digests.set(blob, digest);
    return digest;
}
