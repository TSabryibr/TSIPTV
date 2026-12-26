import { getCachedEpg, setCachedEpg } from "./catalog-cache.js";
import { getSettings } from "./settings-store.js";

function decodeXmlEntities(str) {
    if (!str) return "";
    return str
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");
}

function cleanXmlText(str) {
    if (!str) return "";
    const unwrapped = str.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
    const decoded = decodeXmlEntities(unwrapped);
    return decoded.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function hashEpgUrl(url) {
    const str = String(url || "").trim();
    let h1 = 0x811c9dc5;
    let h2 = 0x811c9dc5;
    for (let i = 0; i < str.length; i += 1) {
        const ch = str.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= ch ^ (i & 0xff);
        h2 = Math.imul(h2, 0x01000193);
    }
    return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export function normalizeChannelName(name) {
    return String(name || "")
        .toLowerCase()
        .replace(/\b(fhd|uhd|hd|sd|4k|8k|hevc|h265|vip|raw)\b/gi, "")
        .replace(/[^a-z0-9\u0600-\u06ff]+/g, "")
        .trim();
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
 * Parse XMLTV text into a Map<channelId, Array<...>> and attach a safe normalized name index on `map._nameIndex`.
 * Filters out programmes > 24h in past or > 7 days in future to keep memory compact.
 */
export function parseXmltv(xmlText, nowSec = Math.floor(Date.now() / 1000)) {
    const byChannel = new Map();
    const nameCounts = new Map();
    const nameToId = new Map();
    if (!xmlText || typeof xmlText !== "string") {
        byChannel._nameIndex = nameToId;
        return byChannel;
    }

    const chRegex = /<channel\b([^>]*)>([\s\S]*?)<\/channel>/gi;
    let chMatch;
    while ((chMatch = chRegex.exec(xmlText)) !== null) {
        const idMatch = chMatch[1].match(/\bid="([^"]*)"/i);
        if (!idMatch) continue;
        const chId = decodeXmlEntities(idMatch[1]).trim();
        if (!chId) continue;
        const dnMatch = chMatch[2].match(/<display-name\b[^>]*>([\s\S]*?)<\/display-name>/i);
        if (dnMatch) {
            const norm = normalizeChannelName(decodeXmlEntities(dnMatch[1]));
            if (norm.length >= 3) {
                nameCounts.set(norm, (nameCounts.get(norm) || 0) + 1);
                if (nameCounts.get(norm) === 1) nameToId.set(norm, chId);
                else nameToId.delete(norm);
            }
        }
    }

    const progRegex = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
    let match;
    while ((match = progRegex.exec(xmlText)) !== null) {
        const attrs = match[1];
        const body = match[2];

        const chMatchAttr = attrs.match(/\bchannel="([^"]*)"/i);
        const startMatch = attrs.match(/\bstart="([^"]*)"/i);
        const stopMatch = attrs.match(/\bstop="([^"]*)"/i);
        if (!chMatchAttr || !startMatch) continue;

        const stopTs = stopMatch ? parseXmltvDate(stopMatch[1]) : 0;
        if (stopTs > 0 && stopTs < nowSec - 86400) continue;

        const startTs = parseXmltvDate(startMatch[1]);
        if (startTs > nowSec + 7 * 86400) continue;

        const titleMatch = body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
        const descMatch = body.match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/i);
        const channelId = decodeXmlEntities(chMatchAttr[1]).trim();
        if (!channelId) continue;

        const entry = {
            title: cleanXmlText(titleMatch ? titleMatch[1] : ""),
            description: cleanXmlText(descMatch ? descMatch[1] : ""),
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
    byChannel._nameIndex = nameToId;
    return byChannel;
}

export function getXmltvNowNext(epgMapOrResult, channelOrTvgId, nowSec = Math.floor(Date.now() / 1000), offsetHoursOverride = null) {
    const map = epgMapOrResult && epgMapOrResult.map ? epgMapOrResult.map : epgMapOrResult;
    const stale = Boolean(epgMapOrResult && epgMapOrResult.stale);
    if (!map || typeof map.get !== "function") return { now: null, next: null, listings: [], stale };

    let tvgId = "";
    let chName = "";
    if (typeof channelOrTvgId === "string") {
        tvgId = channelOrTvgId;
    } else if (channelOrTvgId && typeof channelOrTvgId === "object") {
        tvgId = channelOrTvgId.tvgId || "";
        chName = channelOrTvgId.name || "";
    }

    let list = tvgId ? map.get(tvgId) : null;
    if ((!list || list.length === 0) && chName && map._nameIndex) {
        const norm = normalizeChannelName(chName);
        const matchedId = norm ? map._nameIndex.get(norm) : null;
        if (matchedId) list = map.get(matchedId);
    }
    if (!list || list.length === 0) return { now: null, next: null, listings: [], stale };

    const offsetHrs = offsetHoursOverride !== null && offsetHoursOverride !== undefined ? Number(offsetHoursOverride) || 0 : Number(getSettings().epgOffsetHours) || 0;
    const offsetSec = offsetHrs * 3600;
    const adjustedNow = nowSec - offsetSec;

    const formattedList = offsetSec === 0
        ? list
        : list.map((p) => ({
              ...p,
              start: p.startTimestamp ? formatHHMM(p.startTimestamp + offsetSec) : p.start,
              end: p.stopTimestamp ? formatHHMM(p.stopTimestamp + offsetSec) : p.end
          }));

    const curIdx = list.findIndex((p) => p.startTimestamp <= adjustedNow && (p.stopTimestamp === 0 || adjustedNow < p.stopTimestamp));
    if (curIdx >= 0) {
        return {
            now: formattedList[curIdx] || null,
            next: formattedList[curIdx + 1] || null,
            listings: formattedList,
            stale
        };
    }

    const nextIdx = list.findIndex((p) => p.startTimestamp > adjustedNow);
    if (nextIdx >= 0) {
        return {
            now: null,
            next: formattedList[nextIdx] || null,
            listings: formattedList,
            stale
        };
    }

    return {
        now: null,
        next: null,
        listings: formattedList,
        stale
    };
}

const MAX_XMLTV_CHARS = 12 * 1024 * 1024;
const XMLTV_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const STALE_EPG_MAX_AGE_MS = 48 * 60 * 60 * 1000;
const xmltvMemoryCache = new Map();

export async function loadXmltvEpg(url, fetchImpl = fetch, timeoutMs = 20000, profileId = null, cacheApi = null) {
    const cleanUrl = String(url || "").trim();
    try {
        const u = new URL(cleanUrl);
        if (u.protocol !== "http:" && u.protocol !== "https:") return new Map();
    } catch {
        return new Map();
    }

    const urlHash = hashEpgUrl(cleanUrl);
    const readCache = cacheApi && cacheApi.getCachedEpg ? cacheApi.getCachedEpg : getCachedEpg;
    const writeCache = cacheApi && cacheApi.setCachedEpg ? cacheApi.setCachedEpg : setCachedEpg;

    const cached = xmltvMemoryCache.get(cleanUrl);
    if (cached && Date.now() - cached.cachedAt < XMLTV_CACHE_TTL_MS) {
        return cached.map;
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        const res = await fetchImpl(cleanUrl, controller ? { signal: controller.signal } : undefined);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const contentLen = Number(res.headers && res.headers.get && res.headers.get("content-length"));
        if (contentLen > MAX_XMLTV_CHARS) {
            throw new Error("XMLTV too large");
        }
        const text = await res.text();
        if (text.length > MAX_XMLTV_CHARS) {
            throw new Error("XMLTV too large");
        }
        const map = parseXmltv(text);
        xmltvMemoryCache.set(cleanUrl, { map, cachedAt: Date.now() });
        if (profileId) {
            const entries = Array.from(map.entries());
            const nameIndex = map._nameIndex ? Array.from(map._nameIndex.entries()) : [];
            writeCache(profileId, { urlHash, entries, nameIndex }).catch(() => {});
        }
        return map;
    } catch {
        if (profileId) {
            const idbCached = await readCache(profileId);
            if (
                idbCached &&
                idbCached.entries &&
                idbCached.urlHash === urlHash &&
                idbCached.cachedAt &&
                Date.now() - idbCached.cachedAt <= STALE_EPG_MAX_AGE_MS
            ) {
                const map = new Map(idbCached.entries);
                map._nameIndex = new Map(idbCached.nameIndex || []);
                return { map, stale: true };
            }
        }
        return new Map();
    } finally {
        if (timer) clearTimeout(timer);
    }
}
