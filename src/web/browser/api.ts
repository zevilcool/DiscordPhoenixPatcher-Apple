export function apiUrl(path: string) {
    const base = import.meta.env.PUBLIC_DOWNLOAD_API ?? "https://phoenix-api.long-har.boxd.sh";
    return base.replace(/\/$/, "") + path;
}
