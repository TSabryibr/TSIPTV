import { deleteCachedCatalog, getCachedCatalog, setCachedCatalog } from "./catalog-cache.js";
import { deleteCatalogPreferences } from "./catalog-preferences.js";
import { loadM3UPlaylist } from "./m3u.js";
import { getSettings } from "./settings-store.js";
import { loadXtreamPlaylist } from "./xtream.js";

const PLAYLIST_KEY = "tsiptv.playlist";
const PROFILES_KEY = "tsiptv.profiles";
const ACTIVE_PROFILE_KEY = "tsiptv.activeProfileId";
const DEFAULT_PROFILE_KEY = "tsiptv.defaultProfileId";
const RESUME_KEY = "tsiptv.resume";
const FAVORITES_KEY = "tsiptv.favorites";
const RECENT_CHANNELS_KEY = "tsiptv.recentChannels";
const PARENTAL_KEY = "tsiptv.parental";
const MAX_RESUME_ITEMS = 200;
const MAX_RECENT_CHANNELS = 12;

const scopedCache = new WeakMap();

function getStorage(customStorage) {
    if (customStorage) return customStorage;
    if (typeof localStorage !== "undefined") return localStorage;
    return null;
}

function invalidateScopedCache(store, key) {
    if (!store || typeof store !== "object") return;
    const entry = scopedCache.get(store);
    if (entry && key) {
        delete entry[key];
    } else if (entry) {
        scopedCache.delete(store);
    }
}

export function invalidateAllScopedCaches(storage = null) {
    const store = getStorage(storage);
    if (store && typeof store === "object") scopedCache.delete(store);
}

function resolveProfileScope(storage, profileId) {
    return profileId || getActiveProfileId(storage) || "default";
}

export function sanitizeHost(rawUrl) {
    const str = String(rawUrl || "").trim();
    if (!str) return "";
    try {
        const normalized = /^https?:\/\//i.test(str) ? str : `http://${str}`;
        return new URL(normalized).hostname || "";
    } catch {
        return "";
    }
}

export function sanitizeErrorMessage(err, secrets = []) {
    const raw = err && err.message ? String(err.message) : String(err || "Unknown error");
    let out = raw
        .replace(/https?:\/\/[^\s)]+/gi, "[server]")
        .replace(/([?&](?:username|password|token|pass|user)=)[^&\s)]+/gi, "$1[redacted]");
    if (Array.isArray(secrets)) {
        for (const s of secrets) {
            const val = String(s || "").trim();
            if (val.length >= 2) {
                out = out.split(val).join("[redacted]");
            }
        }
    }
    return out.slice(0, 140);
}

function defaultProfileName(config) {
    if (config.name && config.name.trim()) return config.name.trim();
    if (config.type === "demo") return "Free Demo";
    if (config.type === "xtream") {
        const host = sanitizeHost(config.serverUrl);
        return host ? `${config.username || "Xtream"} @ ${host}` : config.username || "Xtream Profile";
    }
    return "M3U Playlist";
}

export function getProfiles(storage = null) {
    const store = getStorage(storage);
    if (!store) return [];
    try {
        const raw = store.getItem(PROFILES_KEY);
        if (raw) {
            const list = JSON.parse(raw);
            if (Array.isArray(list)) return list;
        }
        const legacyRaw = store.getItem(PLAYLIST_KEY);
        if (legacyRaw) {
            const legacy = JSON.parse(legacyRaw);
            const migrated = {
                ...legacy,
                id: legacy.id || "default",
                name: defaultProfileName(legacy)
            };
            store.setItem(PROFILES_KEY, JSON.stringify([migrated]));
            store.setItem(ACTIVE_PROFILE_KEY, migrated.id);
            return [migrated];
        }
        return [];
    } catch {
        return [];
    }
}

export function getActiveProfileId(storage = null) {
    const store = getStorage(storage);
    if (!store) return null;
    return store.getItem(ACTIVE_PROFILE_KEY);
}

export function getProfileById(profileId, storage = null) {
    if (!profileId) return null;
    return getProfiles(storage).find((p) => p.id === profileId) || null;
}

export function getDefaultProfileId(storage = null) {
    const store = getStorage(storage);
    if (!store) return null;
    const rawDefault = store.getItem(DEFAULT_PROFILE_KEY);
    if (rawDefault) {
        const match = getProfileById(rawDefault, store);
        if (match) return match.id;
        store.removeItem(DEFAULT_PROFILE_KEY);
    }
    return getActiveProfileId(store);
}

export function getDefaultProfile(storage = null) {
    const store = getStorage(storage);
    if (!store) return null;
    const rawDefault = store.getItem(DEFAULT_PROFILE_KEY);
    if (rawDefault) {
        const match = getProfileById(rawDefault, store);
        if (match) return match;
        store.removeItem(DEFAULT_PROFILE_KEY);
    }
    return getPlaylistConfig(store);
}

export function setDefaultProfileId(profileId, storage = null) {
    const store = getStorage(storage);
    if (!store) return;
    if (profileId) store.setItem(DEFAULT_PROFILE_KEY, profileId);
    else store.removeItem(DEFAULT_PROFILE_KEY);
}

export function setActiveProfileId(profileId, storage = null) {
    const store = getStorage(storage);
    if (!store || !profileId) return;
    store.setItem(ACTIVE_PROFILE_KEY, profileId);
    const prof = getProfiles(store).find((p) => p.id === profileId);
    if (prof) {
        store.setItem(PLAYLIST_KEY, JSON.stringify(prof));
    }
}

export function saveProfile(config, storage = null, options = {}) {
    const store = getStorage(storage);
    if (!store) return null;
    const activate = options.activate !== false;
    const profiles = getProfiles(store);
    const id = config.id || `prof-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const existing = profiles.find((p) => p.id === id) || {};
    const entry = {
        ...existing,
        ...config,
        id,
        name: defaultProfileName(config),
        epgUrl: config.epgUrl !== undefined ? String(config.epgUrl || "").trim() : existing.epgUrl || "",
        epgEnabled: config.epgEnabled !== undefined ? Boolean(config.epgEnabled) : existing.epgEnabled !== false,
        epgOffsetHours:
            config.epgOffsetHours !== undefined
                ? Number(config.epgOffsetHours) || 0
                : existing.epgOffsetHours !== undefined
                  ? Number(existing.epgOffsetHours) || 0
                  : Number(getSettings(store).epgOffsetHours) || 0,
        isKidsMode: config.isKidsMode !== undefined ? Boolean(config.isKidsMode) : Boolean(existing.isKidsMode),
        updatedAt: Date.now()
    };

    const nextProfiles = [...profiles];
    const idx = nextProfiles.findIndex((p) => p.id === id);
    if (idx >= 0) nextProfiles[idx] = entry;
    else nextProfiles.push(entry);

    store.setItem(PROFILES_KEY, JSON.stringify(nextProfiles));
    if (existing.id && (existing.epgUrl !== entry.epgUrl || entry.epgEnabled === false)) {
        deleteCachedCatalog(`epg:${existing.id}`).catch(() => {});
    }
    if (activate || getActiveProfileId(store) === id) {
        store.setItem(ACTIVE_PROFILE_KEY, id);
        store.setItem(PLAYLIST_KEY, JSON.stringify(entry));
    }
    return entry;
}

export function renameProfile(profileId, newName, storage = null) {
    const store = getStorage(storage);
    if (!store || !profileId) return null;
    const clean = String(newName || "").trim();
    if (!clean) return null;
    const profiles = getProfiles(store);
    const idx = profiles.findIndex((p) => p.id === profileId);
    if (idx < 0) return null;
    const updated = { ...profiles[idx], name: clean, updatedAt: Date.now() };
    const nextProfiles = [...profiles];
    nextProfiles[idx] = updated;
    store.setItem(PROFILES_KEY, JSON.stringify(nextProfiles));
    if (getActiveProfileId(store) === profileId) {
        store.setItem(PLAYLIST_KEY, JSON.stringify(updated));
    }
    return updated;
}

export function moveProfileOrder(profileId, delta, storage = null) {
    const store = getStorage(storage);
    if (!store || !profileId) return [];
    const profiles = [...getProfiles(store)];
    const idx = profiles.findIndex((p) => p.id === profileId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= profiles.length) return profiles;
    const [item] = profiles.splice(idx, 1);
    profiles.splice(target, 0, item);
    store.setItem(PROFILES_KEY, JSON.stringify(profiles));
    return profiles;
}

export function recordProfileStatus(profileId, { ok, error = "", counts = null }, storage = null) {
    const store = getStorage(storage);
    if (!store || !profileId) return null;
    const profiles = getProfiles(store);
    const idx = profiles.findIndex((p) => p.id === profileId);
    if (idx < 0) return null;
    const prev = profiles[idx];
    const updated = {
        ...prev,
        lastSyncAt: ok ? Date.now() : prev.lastSyncAt || null,
        lastError: ok ? "" : sanitizeErrorMessage(error, [prev.username, prev.password, prev.url, prev.serverUrl, prev.m3uUrl, prev.epgUrl]),
        counts: counts || prev.counts || null
    };
    const nextProfiles = [...profiles];
    nextProfiles[idx] = updated;
    store.setItem(PROFILES_KEY, JSON.stringify(nextProfiles));
    if (getActiveProfileId(store) === profileId) {
        store.setItem(PLAYLIST_KEY, JSON.stringify(updated));
    }
    return updated;
}

export function deleteProfile(profileId, storage = null) {
    const store = getStorage(storage);
    if (!store) return [];
    const remaining = getProfiles(store).filter((p) => p.id !== profileId);

    const allFavs = readAllScoped(store, FAVORITES_KEY);
    if (allFavs[profileId]) {
        const nextFavs = { ...allFavs };
        delete nextFavs[profileId];
        writeAllScoped(store, FAVORITES_KEY, nextFavs);
    }
    const allResumes = readAllScoped(store, RESUME_KEY);
    if (allResumes[profileId]) {
        const nextResumes = { ...allResumes };
        delete nextResumes[profileId];
        writeAllScoped(store, RESUME_KEY, nextResumes);
    }
    const allRecents = readAllScoped(store, RECENT_CHANNELS_KEY);
    if (allRecents[profileId]) {
        const nextRecents = { ...allRecents };
        delete nextRecents[profileId];
        writeAllScoped(store, RECENT_CHANNELS_KEY, nextRecents);
    }
    const allParental = readAllScoped(store, PARENTAL_KEY);
    if (allParental[profileId]) {
        const nextParental = { ...allParental };
        delete nextParental[profileId];
        writeAllScoped(store, PARENTAL_KEY, nextParental);
    }
    deleteCatalogPreferences(profileId, store);

    store.setItem(PROFILES_KEY, JSON.stringify(remaining));
    deleteCachedCatalog(profileId).catch(() => {});
    deleteCachedCatalog(`epg:${profileId}`).catch(() => {});

    if (store.getItem(DEFAULT_PROFILE_KEY) === profileId) {
        if (remaining.length > 0) setDefaultProfileId(remaining[0].id, store);
        else setDefaultProfileId(null, store);
    }

    if (getActiveProfileId(store) === profileId) {
        if (remaining.length > 0) {
            setActiveProfileId(remaining[0].id, store);
        } else {
            store.removeItem(ACTIVE_PROFILE_KEY);
            store.removeItem(PLAYLIST_KEY);
        }
    }
    return remaining;
}

export function savePlaylistConfig(config, storage = null) {
    return saveProfile(config, storage);
}

export function getPlaylistConfig(storage = null) {
    const store = getStorage(storage);
    if (!store) return null;
    const profiles = getProfiles(store);
    const activeId = getActiveProfileId(store);
    if (profiles.length > 0) {
        return profiles.find((p) => p.id === activeId) || profiles[0];
    }
    try {
        const raw = store.getItem(PLAYLIST_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

export function clearPlaylistConfig(storage = null) {
    const store = getStorage(storage);
    if (!store) return;
    store.removeItem(PLAYLIST_KEY);
    store.removeItem(PROFILES_KEY);
    store.removeItem(ACTIVE_PROFILE_KEY);
}

function readAllScoped(store, key) {
    if (store && typeof store === "object") {
        let cache = scopedCache.get(store);
        if (cache && cache[key]) return cache[key];
        try {
            const raw = store.getItem(key);
            const parsed = raw ? JSON.parse(raw) : {};
            const result = parsed && typeof parsed === "object" ? parsed : {};
            if (!cache) {
                cache = {};
                scopedCache.set(store, cache);
            }
            cache[key] = result;
            return result;
        } catch {
            return {};
        }
    }
    try {
        const raw = store.getItem(key);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
}

function writeAllScoped(store, key, nextAll) {
    store.setItem(key, JSON.stringify(nextAll));
    invalidateScopedCache(store, key);
}

export function getResumeMap(storage = null, profileId = null) {
    const store = getStorage(storage);
    if (!store) return {};
    const scope = resolveProfileScope(store, profileId);
    const all = readAllScoped(store, RESUME_KEY);
    return all[scope] && typeof all[scope] === "object" ? all[scope] : {};
}

export function getResumeList(storage = null, profileId = null) {
    const map = getResumeMap(storage, profileId);
    return Object.entries(map)
        .map(([id, entry]) => ({ id, ...entry }))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function isItemWatched(itemId, storage = null, profileId = null) {
    const entry = getResumeMap(storage, profileId)[itemId];
    if (!entry || !entry.durationMs) return false;
    return entry.positionMs / entry.durationMs >= 0.9;
}

export function saveResumeProgress(itemId, entry, storage = null, profileId = null) {
    const store = getStorage(storage);
    if (!store || !itemId) return;
    const scope = resolveProfileScope(store, profileId);
    const all = readAllScoped(store, RESUME_KEY);
    const prevMap = all[scope] && typeof all[scope] === "object" ? all[scope] : {};

    const sanitized = {
        type: entry.type || "vod",
        title: entry.title || "",
        poster: entry.poster || "",
        categoryId: entry.categoryId || null,
        seriesId: entry.seriesId || null,
        season: entry.season || null,
        episodeNum: entry.episodeNum || null,
        positionMs: entry.positionMs || 0,
        durationMs: entry.durationMs || 0,
        updatedAt: Date.now()
    };
    const nextMap = { ...prevMap, [itemId]: sanitized };

    const entries = Object.entries(nextMap).sort(
        (a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0)
    );
    const nextAll = { ...all, [scope]: Object.fromEntries(entries.slice(0, MAX_RESUME_ITEMS)) };
    writeAllScoped(store, RESUME_KEY, nextAll);
}

export function removeResumeProgress(itemId, storage = null, profileId = null) {
    const store = getStorage(storage);
    if (!store || !itemId) return;
    const scope = resolveProfileScope(store, profileId);
    const all = readAllScoped(store, RESUME_KEY);
    if (!all[scope] || !all[scope][itemId]) return;
    const nextScope = { ...all[scope] };
    delete nextScope[itemId];
    writeAllScoped(store, RESUME_KEY, { ...all, [scope]: nextScope });
}

export function clearResumeHistory(storage = null, profileId = null, typeFilter = null) {
    const store = getStorage(storage);
    if (!store) return;
    const scope = resolveProfileScope(store, profileId);
    const all = readAllScoped(store, RESUME_KEY);
    if (!all[scope]) return;
    if (!typeFilter) {
        const nextAll = { ...all };
        delete nextAll[scope];
        writeAllScoped(store, RESUME_KEY, nextAll);
        return;
    }
    const nextScope = {};
    for (const [id, entry] of Object.entries(all[scope])) {
        if (!entry || entry.type !== typeFilter) {
            nextScope[id] = entry;
        }
    }
    writeAllScoped(store, RESUME_KEY, { ...all, [scope]: nextScope });
}

export function getFavoritesMap(storage = null, profileId = null) {
    const store = getStorage(storage);
    if (!store) return { live: {}, vod: {}, series: {} };
    const scope = resolveProfileScope(store, profileId);
    const all = readAllScoped(store, FAVORITES_KEY);
    const scoped = all[scope] || {};
    return {
        live: scoped.live || {},
        vod: scoped.vod || {},
        series: scoped.series || {}
    };
}

export function isFavorite(type, itemId, storage = null, profileId = null) {
    const favs = getFavoritesMap(storage, profileId);
    return Boolean(favs[type] && favs[type][itemId]);
}

export function toggleFavorite(type, itemId, storage = null, profileId = null) {
    const store = getStorage(storage);
    if (!store || !type || !itemId) return false;
    const scope = resolveProfileScope(store, profileId);
    const all = readAllScoped(store, FAVORITES_KEY);
    const prevFavs = all[scope] || { live: {}, vod: {}, series: {} };
    const prevTypeMap = prevFavs[type] || {};
    const nextTypeMap = { ...prevTypeMap };

    let added;
    if (nextTypeMap[itemId]) {
        delete nextTypeMap[itemId];
        added = false;
    } else {
        nextTypeMap[itemId] = true;
        added = true;
    }
    const nextFavs = { ...prevFavs, [type]: nextTypeMap };
    writeAllScoped(store, FAVORITES_KEY, { ...all, [scope]: nextFavs });
    return added;
}

export function getDemoCatalog() {
    return {
        categories: {
            live: [{ id: "demo-fta", name: "Free-to-Air Demo" }],
            vod: [{ id: "demo-vod", name: "Open Movies" }],
            series: []
        },
        channels: [
            {
                id: "demo-ch-1",
                name: "Mux Test Live (HLS)",
                logo: "",
                categoryId: "demo-fta",
                streamUrl: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8"
            },
            {
                id: "demo-ch-2",
                name: "Apple BipBop (HLS)",
                logo: "",
                categoryId: "demo-fta",
                streamUrl: "https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8"
            }
        ],
        movies: [
            {
                id: "demo-vod-1",
                name: "Big Buck Bunny (Demo)",
                poster: "",
                categoryId: "demo-vod",
                streamUrl: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8",
                ext: "m3u8",
                plot: "Open-source animated short film for testing TSIPTV playback.",
                rating: "8.0",
                year: "2008"
            },
            {
                id: "demo-vod-2",
                name: "Sintel (Demo)",
                poster: "",
                categoryId: "demo-vod",
                streamUrl: "https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8",
                ext: "m3u8",
                plot: "Blender Foundation open-source fantasy short film.",
                rating: "8.5",
                year: "2010"
            }
        ],
        series: []
    };
}

export class PlaylistStore {
    constructor() {
        this.config = null;
        this.data = {
            categories: { live: [], vod: [], series: [] },
            channels: [],
            movies: [],
            series: []
        };
    }

    async loadCached(config) {
        if (!config || !config.id) return null;
        const cached = await getCachedCatalog(config.id);
        if (cached) {
            this.config = config;
            this.data = cached;
            return cached;
        }
        return null;
    }

    async loadFromConfig(config, fetchImpl = fetch) {
        let data;
        if (config.type === "demo") {
            data = getDemoCatalog();
        } else if (config.type === "xtream") {
            data = await loadXtreamPlaylist(config, fetchImpl);
        } else if (config.type === "m3u") {
            data = await loadM3UPlaylist(config.m3uUrl, fetchImpl);
        } else {
            throw new Error(`Unsupported playlist type: ${config.type}`);
        }
        this.config = config;
        this.data = data;
        if (config.id) {
            setCachedCatalog(config.id, data).catch(() => {});
        }
        return data;
    }

    resolveVodById(itemId) {
        return this.data.movies.find((m) => m.id === itemId) || null;
    }
}

export function getRecentChannelIds(storage = null, profileId = null) {
    const store = getStorage(storage);
    if (!store) return [];
    const scope = resolveProfileScope(store, profileId);
    const all = readAllScoped(store, RECENT_CHANNELS_KEY);
    return Array.isArray(all[scope]) ? all[scope] : [];
}

export function recordRecentChannel(channelId, storage = null, profileId = null) {
    const store = getStorage(storage);
    if (!store || !channelId) return [];
    const scope = resolveProfileScope(store, profileId);
    const all = readAllScoped(store, RECENT_CHANNELS_KEY);
    const list = Array.isArray(all[scope]) ? all[scope] : [];
    const updated = [channelId, ...list.filter((id) => id !== channelId)].slice(0, MAX_RECENT_CHANNELS);
    writeAllScoped(store, RECENT_CHANNELS_KEY, { ...all, [scope]: updated });
    return updated;
}

export function getParentalConfig(storage = null, profileId = null) {
    const store = getStorage(storage);
    if (!store) return { pin: "", lockedCategories: {} };
    const scope = resolveProfileScope(store, profileId);
    const all = readAllScoped(store, PARENTAL_KEY);
    const cfg = all[scope] || {};
    return {
        pin: cfg.pin || "",
        lockedCategories: cfg.lockedCategories || {}
    };
}

function sha256Hex(str) {
    const bytes = new TextEncoder().encode(str);
    const K = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const bitLen = bytes.length * 8;
    const padLen = ((bytes.length + 9 + 63) & ~63);
    const buf = new Uint8Array(padLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const view = new DataView(buf.buffer);
    view.setUint32(padLen - 4, bitLen >>> 0, false);
    view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);

    const w = new Uint32Array(64);
    const rotr = (n, x) => (x >>> n) | (x << (32 - n));
    for (let i = 0; i < padLen; i += 64) {
        for (let t = 0; t < 16; t++) w[t] = view.getUint32(i + t * 4, false);
        for (let t = 16; t < 64; t++) {
            const s0 = rotr(7, w[t - 15]) ^ rotr(18, w[t - 15]) ^ (w[t - 15] >>> 3);
            const s1 = rotr(17, w[t - 2]) ^ rotr(19, w[t - 2]) ^ (w[t - 2] >>> 10);
            w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
        }
        let [a, b, c, d, e, f, g, h] = H;
        for (let t = 0; t < 64; t++) {
            const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
            const ch = (e & f) ^ (~e & g);
            const temp1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
            const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const temp2 = (S0 + maj) >>> 0;
            h = g; g = f; f = e; e = (d + temp1) >>> 0;
            d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
        }
        H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
        H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    return H.map((x) => x.toString(16).padStart(8, "0")).join("");
}

function hashPin(pin, scope) {
    const clean = String(pin || "").trim();
    if (!clean) return "";
    return `sha256:${sha256Hex(`tsiptv:${scope}:${clean}`)}`;
}

export function setParentalPin(pin, storage = null, profileId = null) {
    const store = getStorage(storage);
    if (!store) return;
    const scope = resolveProfileScope(store, profileId);
    const hashed = hashPin(pin, scope);
    if (!hashed) {
        const prof = getProfileById(scope, store);
        if (prof && prof.isKidsMode) {
            throw new Error("KIDS_MODE_PIN_REQUIRED");
        }
    }
    const all = readAllScoped(store, PARENTAL_KEY);
    const prevCfg = all[scope] || { pin: "", lockedCategories: {} };
    const nextCfg = { ...prevCfg, pin: hashed };
    writeAllScoped(store, PARENTAL_KEY, { ...all, [scope]: nextCfg });
}

export function isCategoryLocked(catId, storage = null, profileId = null) {
    if (!catId || catId === "all" || catId === "favorites") return false;
    const cfg = getParentalConfig(storage, profileId);
    return Boolean(cfg.pin && cfg.lockedCategories[catId]);
}

export function toggleCategoryLock(catId, storage = null, profileId = null) {
    const store = getStorage(storage);
    if (!store || !catId) return false;
    const scope = resolveProfileScope(store, profileId);
    const all = readAllScoped(store, PARENTAL_KEY);
    const prevCfg = all[scope] || { pin: "", lockedCategories: {} };
    const nextLocked = { ...(prevCfg.lockedCategories || {}) };
    const next = !nextLocked[catId];
    if (next) nextLocked[catId] = true;
    else delete nextLocked[catId];
    const nextCfg = { ...prevCfg, lockedCategories: nextLocked };
    writeAllScoped(store, PARENTAL_KEY, { ...all, [scope]: nextCfg });
    return next;
}

export function verifyParentalPin(pin, storage = null, profileId = null) {
    const store = getStorage(storage);
    const scope = store ? resolveProfileScope(store, profileId) : profileId || "default";
    const cfg = getParentalConfig(storage, profileId);
    if (!cfg.pin) return true;
    const clean = String(pin || "").trim();
    if (cfg.pin.indexOf("sha256:") === 0) {
        return hashPin(clean, scope) === cfg.pin;
    }
    return clean === cfg.pin;
}
