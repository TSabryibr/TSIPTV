import { getSettings } from "./settings-store.js";

function decodeXmlEntities(str) {
    if (!str) return "";
    return str
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");
}

/**
 * Parse XMLTV timestamp like "20261226000000 +0200" into epoch seconds.
 */
export function parseXmltvDate(raw) {
    const m = String(raw || "").trim().match(
        /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2})(\d{2}))?/
    );
    if (!m) return 0;
    const [, y, mo, d, h, mi, s, sign, oh, om] = m;
    let ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
    if (sign && oh && om) {
        const offsetMs = (Number(oh) * 60 + Number(om)) * 60 * 1000;
        ms += sign === "+" ? -offsetMs : offsetMs;
    }
    return Math.floor(ms / 1000);
}

function formatHHMM(epochSec) {
    if (!epochSec) return "";
    const dt = new Date(epochSec * 1000);
    return `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
}

/**
 * Parse XMLTV text into a Map<channelId, Array<{ title, description, start, end, startTimestamp, stopTimestamp }>>.
 * Filters out programs that already ended more than 10 minutes ago to keep memory compact.
 */
export function parseXmltv(xmlText, nowSec = Math.floor(Date.now() / 1000)) {
    const byChannel = new Map();
    if (!xmlText || typeof xmlText !== "string") return byChannel;

    const progRegex = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
    let match;
    while ((match = progRegex.exec(xmlText)) !== null) {
        const attrs = match[1];
        const body = match[2];

        const chMatch = attrs.match(/\bchannel="([^"]*)"/i);
        const startMatch = attrs.match(/\bstart="([^"]*)"/i);
        const stopMatch = attrs.match(/\bstop="([^"]*)"/i);
        if (!chMatch || !startMatch) continue;

        const stopTs = stopMatch ? parseXmltvDate(stopMatch[1]) : 0;
        if (stopTs > 0 && stopTs < nowSec - 600) continue;

        const startTs = parseXmltvDate(startMatch[1]);
        const titleMatch = body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
        const descMatch = body.match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/i);
        const channelId = decodeXmlEntities(chMatch[1]).trim();
        if (!channelId) continue;

        const entry = {
            title: decodeXmlEntities(titleMatch ? titleMatch[1].trim() : ""),
            description: decodeXmlEntities(descMatch ? descMatch[1].trim() : ""),
            start: formatHHMM(startTs),
            end: formatHHMM(stopTs),
            startTimestamp: startTs,
            stopTimestamp: stopTs
        };

        if (!byChannel.has(channelId)) {
            byChannel.set(channelId, []);
        }
        byChannel.get(channelId).push(entry);
    }

    for (const [, list] of byChannel) {
        list.sort((a, b) => a.startTimestamp - b.startTimestamp);
    }
    return byChannel;
}

export function getXmltvNowNext(epgMap, tvgId, nowSec = Math.floor(Date.now() / 1000)) {
    if (!epgMap || !tvgId) return { now: null, next: null, listings: [] };
    const offsetSec = (Number(getSettings().epgOffsetHours) || 0) * 3600;
    const adjustedNow = nowSec - offsetSec;
    const list = epgMap.get(tvgId) || [];
    if (list.length === 0) return { now: null, next: null, listings: [] };
    let idx = list.findIndex((p) => p.startTimestamp <= adjustedNow && (p.stopTimestamp === 0 || adjustedNow < p.stopTimestamp));
    if (idx < 0) idx = list.findIndex((p) => p.startTimestamp >= adjustedNow);
    if (idx < 0) idx = 0;
    return {
        now: list[idx] || null,
        next: list[idx + 1] || null,
        listings: list
    };
}

const MAX_XMLTV_CHARS = 12 * 1024 * 1024;
const XMLTV_CACHE_TTL_MS = 30 * 60 * 1000;
const xmltvMemoryCache = new Map();

export async function loadXmltvEpg(url, fetchImpl = fetch, timeoutMs = 20000) {
    const cleanUrl = String(url || "").trim();
    if (!/^https?:\/\//i.test(cleanUrl)) return new Map();

    const cached = xmltvMemoryCache.get(cleanUrl);
    if (cached && Date.now() - cached.cachedAt < XMLTV_CACHE_TTL_MS) {
        return cached.map;
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        const res = await fetchImpl(cleanUrl, controller ? { signal: controller.signal } : undefined);
        if (!res.ok) return new Map();
        const contentLen = Number(res.headers && res.headers.get && res.headers.get("content-length"));
        if (contentLen > MAX_XMLTV_CHARS) {
            return new Map();
        }
        const text = await res.text();
        if (text.length > MAX_XMLTV_CHARS) {
            return new Map();
        }
        const map = parseXmltv(text);
        xmltvMemoryCache.set(cleanUrl, { map, cachedAt: Date.now() });
        return map;
    } catch {
        return new Map();
    } finally {
        if (timer) clearTimeout(timer);
    }
}
