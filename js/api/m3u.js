const VOD_EXTENSIONS = /\.(mp4|mkv|avi|mov|wmv|flv|webm|m4v)(\?|$)/i;
const SERIES_HINT = /\b(s\d{1,2}\s*e\d{1,2}|season\s*\d+|episode\s*\d+)\b/i;

function fnv1aHash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
}

function parseAttributes(rawAttrs) {
    const attrs = {};
    const regex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
    let match;
    while ((match = regex.exec(rawAttrs)) !== null) {
        attrs[match[1].toLowerCase()] = match[2];
    }
    return attrs;
}

function findExtinfCommaIndex(line) {
    let inQuotes = false;
    for (let i = 8; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            inQuotes = !inQuotes;
        } else if (ch === "," && !inQuotes) {
            return i;
        }
    }
    return -1;
}

/**
 * Parse an M3U/M3U8 playlist string into normalized categories, channels, and movies.
 * Uses deterministic content-hashed IDs so reordering items preserves favorites and resume state.
 * @param {string} text
 * @param {string} [baseUrl]
 */
export function parseM3U(text, baseUrl = "") {
    if (!text || typeof text !== "string") {
        throw new Error("Empty M3U playlist");
    }

    const lines = text.split(/\r?\n/);
    const liveCats = new Map();
    const vodCats = new Map();
    const channels = [];
    const movies = [];
    const seenIds = new Map();

    const uniqueId = (prefix, key) => {
        const base = `${prefix}-${fnv1aHash(key)}`;
        const count = seenIds.get(base) || 0;
        seenIds.set(base, count + 1);
        return count === 0 ? base : `${base}-${count}`;
    };

    let pendingMeta = null;
    let epgUrl = "";

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        if (line.startsWith("#EXTM3U")) {
            const attrs = parseAttributes(line.slice(7));
            epgUrl = attrs["url-tvg"] || attrs["x-tvg-url"] || "";
            continue;
        }

        if (line.startsWith("#EXTINF:")) {
            const commaIdx = findExtinfCommaIndex(line);
            const header = commaIdx >= 0 ? line.slice(8, commaIdx) : line.slice(8);
            const title = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : "";
            const attrs = parseAttributes(header);
            pendingMeta = {
                name: title || attrs["tvg-name"] || "Untitled",
                logo: attrs["tvg-logo"] || "",
                group: attrs["group-title"] || "Uncategorized",
                tvgId: attrs["tvg-id"] || ""
            };
            continue;
        }

        if (line.startsWith("#")) {
            continue;
        }

        let resolvedUrl = line;
        if (!/^https?:\/\//i.test(resolvedUrl)) {
            if (baseUrl && !resolvedUrl.startsWith("#")) {
                try {
                    const resolved = new URL(resolvedUrl, baseUrl);
                    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
                        pendingMeta = null;
                        continue;
                    }
                    resolvedUrl = resolved.toString();
                } catch {
                    pendingMeta = null;
                    continue;
                }
            } else {
                pendingMeta = null;
                continue;
            }
        } else {
            try {
                const parsedUrl = new URL(resolvedUrl);
                if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
                    pendingMeta = null;
                    continue;
                }
            } catch {
                pendingMeta = null;
                continue;
            }
        }

        const meta = pendingMeta || {
            name: resolvedUrl.split("/").pop() || "Stream",
            logo: "",
            group: "Uncategorized",
            tvgId: ""
        };
        pendingMeta = null;

        const isVod = VOD_EXTENSIONS.test(resolvedUrl) && !SERIES_HINT.test(meta.name);
        const catId = `m3u:${meta.group}`;
        const hashKey = `${resolvedUrl}|${meta.tvgId}|${meta.name}`;

        if (isVod) {
            if (!vodCats.has(catId)) {
                vodCats.set(catId, { id: catId, name: meta.group });
            }
            movies.push({
                id: uniqueId("m3u-vod", hashKey),
                name: meta.name,
                poster: meta.logo,
                categoryId: catId,
                streamUrl: resolvedUrl,
                ext: resolvedUrl.split(".").pop().split("?")[0] || "mp4",
                plot: "",
                rating: "",
                year: ""
            });
        } else {
            if (!liveCats.has(catId)) {
                liveCats.set(catId, { id: catId, name: meta.group });
            }
            channels.push({
                id: uniqueId("m3u-live", hashKey),
                name: meta.name,
                logo: meta.logo,
                categoryId: catId,
                streamUrl: resolvedUrl,
                tvgId: meta.tvgId
            });
        }
    }

    return {
        categories: {
            live: Array.from(liveCats.values()),
            vod: Array.from(vodCats.values()),
            series: []
        },
        channels,
        movies,
        series: [],
        epgUrl
    };
}

/**
 * Fetch and parse an M3U playlist from a URL with a timeout.
 */
export async function loadM3UPlaylist(m3uUrl, fetchImpl = fetch, timeoutMs = 20000) {
    const cleanUrl = String(m3uUrl || "").trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
        throw new Error("M3U URL must start with http:// or https://");
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        const res = await fetchImpl(cleanUrl, controller ? { signal: controller.signal } : undefined);
        if (!res.ok) {
            throw new Error(`Failed to fetch M3U (${res.status} ${res.statusText})`);
        }
        const text = await res.text();
        const finalUrl = res.url || cleanUrl;
        const parsed = parseM3U(text, finalUrl);
        if (parsed.channels.length === 0 && parsed.movies.length === 0) {
            throw new Error("No playable streams found in M3U playlist");
        }
        return parsed;
    } catch (err) {
        if (err && err.name === "AbortError") {
            throw new Error("Playlist request timed out");
        }
        throw err;
    } finally {
        if (timer) clearTimeout(timer);
    }
}
