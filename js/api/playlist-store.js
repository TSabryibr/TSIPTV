import { deleteCachedCatalog, getCachedCatalog, setCachedCatalog } from "./catalog-cache.js";
import { loadM3UPlaylist } from "./m3u.js";
import { loadXtreamPlaylist } from "./xtream.js";

const PLAYLIST_KEY = "tsiptv.playlist";
const PROFILES_KEY = "tsiptv.profiles";
const ACTIVE_PROFILE_KEY = "tsiptv.activeProfileId";
const RESUME_KEY = "tsiptv.resume";
const FAVORITES_KEY = "tsiptv.favorites";
const RECENT_CHANNELS_KEY = "tsiptv.recentChannels";
const PARENTAL_KEY = "tsiptv.parental";
const MAX_RESUME_ITEMS = 200;
const MAX_RECENT_CHANNELS = 12;

function getStorage(customStorage) {
    if (customStorage) return customStorage;
    if (typeof localStorage !== "undefined") return localStorage;
    return null;
}

function resolveProfileScope(storage, profileId) {
    return profileId || getActiveProfileId(storage) || "default";
}

function defaultProfileName(config) {
    if (config.name && config.name.trim()) return config.name.trim();
    if (config.type === "xtream") {
        try {
            const u = new URL(
                /^https?:\/\//i.test(config.serverUrl) ? config.serverUrl : `http://${config.serverUrl}`
            );
            return `${config.username || "Xtream"} @ ${u.hostname}`;
        } catch {
            return config.username || "Xtream Profile";
        }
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

export function setActiveProfileId(profileId, storage = null) {
    const store = getStorage(storage);
    if (!store || !profileId) return;
    store.setItem(ACTIVE_PROFILE_KEY, profileId);
    const prof = getProfiles(store).find((p) => p.id === profileId);
    if (prof) {
        store.setItem(PLAYLIST_KEY, JSON.stringify(prof));
    }
}

export function saveProfile(config, storage = null) {
    const store = getStorage(storage);
    if (!store) return null;
    const profiles = getProfiles(store);
    const id = config.id || `prof-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const entry = {
        ...config,
        id,
        name: defaultProfileName(config),
        updatedAt: Date.now()
    };

    const idx = profiles.findIndex((p) => p.id === id);
    if (idx >= 0) profiles[idx] = entry;
    else profiles.push(entry);

    store.setItem(PROFILES_KEY, JSON.stringify(profiles));
    store.setItem(ACTIVE_PROFILE_KEY, id);
    store.setItem(PLAYLIST_KEY, JSON.stringify(entry));
    return entry;
}

export function deleteProfile(profileId, storage = null) {
    const store = getStorage(storage);
    if (!store) return [];
    const remaining = getProfiles(store).filter((p) => p.id !== profileId);
    store.setItem(PROFILES_KEY, JSON.stringify(remaining));

    // Purge profile-scoped favorites, resume, and IndexedDB cache so no credentials remain
    const allFavs = readAllScoped(store, FAVORITES_KEY);
    if (allFavs[profileId]) {
        delete allFavs[profileId];
        store.setItem(FAVORITES_KEY, JSON.stringify(allFavs));
    }
    const allResumes = readAllScoped(store, RESUME_KEY);
    if (allResumes[profileId]) {
        delete allResumes[profileId];
        store.setItem(RESUME_KEY, JSON.stringify(allResumes));
    }
    const allRecents = readAllScoped(store, RECENT_CHANNELS_KEY);
    if (allRecents[profileId]) {
        delete allRecents[profileId];
        store.setItem(RECENT_CHANNELS_KEY, JSON.stringify(allRecents));
    }
    const allParental = readAllScoped(store, PARENTAL_KEY);
    if (allParental[profileId]) {
        delete allParental[profileId];
        store.setItem(PARENTAL_KEY, JSON.stringify(allParental));
    }
    deleteCachedCatalog(profileId).catch(() => {});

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
    try {
        const raw = store.getItem(key);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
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

/**
 * Persist resume progress without storing credentialed streamUrl strings.
 */
export function saveResumeProgress(itemId, entry, storage = null, profileId = null) {
    const store = getStorage(storage);
    if (!store || !itemId) return;
    const scope = resolveProfileScope(store, profileId);
    const all = readAllScoped(store, RESUME_KEY);
    const map = all[scope] && typeof all[scope] === "object" ? all[scope] : {};

    const sanitized = {
        type: entry.type || "vod",
        title: entry.title || "",
        poster: entry.poster || "",
        seriesId: entry.seriesId || null,
        season: entry.season || null,
        episodeNum: entry.episodeNum || null,
        positionMs: entry.positionMs || 0,
        durationMs: entry.durationMs || 0,
        updatedAt: Date.now()
    };
    map[itemId] = sanitized;

    const entries = Object.entries(map).sort(
        (a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0)
    );
    all[scope] = Object.fromEntries(entries.slice(0, MAX_RESUME_ITEMS));
    store.setItem(RESUME_KEY, JSON.stringify(all));
}

export function removeResumeProgress(itemId, storage = null, profileId = null) {
    const store = getStorage(storage);
    if (!store || !itemId) return;
    const scope = resolveProfileScope(store, profileId);
    const all = readAllScoped(store, RESUME_KEY);
    if (!all[scope]) return;
    delete all[scope][itemId];
    store.setItem(RESUME_KEY, JSON.stringify(all));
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
    const favs = all[scope] || { live: {}, vod: {}, series: {} };
    if (!favs[type]) favs[type] = {};

    let added;
    if (favs[type][itemId]) {
        delete favs[type][itemId];
        added = false;
    } else {
        favs[type][itemId] = true;
        added = true;
    }
    all[scope] = favs;
    store.setItem(FAVORITES_KEY, JSON.stringify(all));
    return added;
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
        if (config.type === "xtream") {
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
    all[scope] = updated;
    store.setItem(RECENT_CHANNELS_KEY, JSON.stringify(all));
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

export function setParentalPin(pin, storage = null, profileId = null) {
    const store = getStorage(storage);
    if (!store) return;
    const scope = resolveProfileScope(store, profileId);
    const all = readAllScoped(store, PARENTAL_KEY);
    const cfg = all[scope] || { pin: "", lockedCategories: {} };
    cfg.pin = String(pin || "").trim();
    all[scope] = cfg;
    store.setItem(PARENTAL_KEY, JSON.stringify(all));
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
    const cfg = all[scope] || { pin: "", lockedCategories: {} };
    if (!cfg.lockedCategories) cfg.lockedCategories = {};
    const next = !cfg.lockedCategories[catId];
    if (next) cfg.lockedCategories[catId] = true;
    else delete cfg.lockedCategories[catId];
    all[scope] = cfg;
    store.setItem(PARENTAL_KEY, JSON.stringify(all));
    return next;
}

export function verifyParentalPin(pin, storage = null, profileId = null) {
    const cfg = getParentalConfig(storage, profileId);
    if (!cfg.pin) return true;
    return String(pin || "").trim() === cfg.pin;
}
