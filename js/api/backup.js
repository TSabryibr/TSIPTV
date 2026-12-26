import {
    createEmptyPreferences,
    invalidatePrefsCache,
    normalizePreferences
} from "./catalog-preferences.js";
import { getProfiles, invalidateAllScopedCaches, sanitizeHost } from "./playlist-store.js";
import { DEFAULT_SETTINGS, getSettings, validateSettingsPatch } from "./settings-store.js";

export const BACKUP_VERSION = 1;
export const MAX_BACKUP_CHARS = 512 * 1024;
const MAX_SCOPES = 50;
const MAX_FAVS_PER_TYPE = 2000;
const MAX_RESUME_PER_SCOPE = 200;
const MAX_RECENTS_PER_SCOPE = 12;
const PREFS_KEY = "tsiptv.catalogPrefs";

function getStorage(customStorage) {
    if (customStorage) return customStorage;
    if (typeof localStorage !== "undefined") return localStorage;
    return null;
}

function readJsonMap(store, key) {
    if (!store) return {};
    try {
        const raw = store.getItem(key);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

function isValidKey(k, maxLen = 120) {
    return typeof k === "string" && k.length > 0 && k.length <= maxLen && k !== "__proto__" && k !== "constructor" && k !== "prototype";
}

function sanitizeFavorites(rawFavs) {
    const out = {};
    if (!rawFavs || typeof rawFavs !== "object" || Array.isArray(rawFavs)) return out;
    let scopes = 0;
    for (const [scope, scopeVal] of Object.entries(rawFavs)) {
        if (scopes >= MAX_SCOPES) break;
        if (!isValidKey(scope, 80) || !scopeVal || typeof scopeVal !== "object" || Array.isArray(scopeVal)) continue;
        const cleanScope = {};
        for (const type of ["live", "vod", "series"]) {
            const typeMap = scopeVal[type];
            if (!typeMap || typeof typeMap !== "object" || Array.isArray(typeMap)) continue;
            const cleanType = {};
            let count = 0;
            for (const [itemId, flag] of Object.entries(typeMap)) {
                if (count >= MAX_FAVS_PER_TYPE) break;
                if (isValidKey(itemId) && flag) {
                    cleanType[itemId] = true;
                    count += 1;
                }
            }
            if (Object.keys(cleanType).length > 0) cleanScope[type] = cleanType;
        }
        if (Object.keys(cleanScope).length > 0) {
            out[scope] = cleanScope;
            scopes += 1;
        }
    }
    return out;
}

function sanitizeResume(rawResume) {
    const out = {};
    if (!rawResume || typeof rawResume !== "object" || Array.isArray(rawResume)) return out;
    let scopes = 0;
    for (const [scope, scopeVal] of Object.entries(rawResume)) {
        if (scopes >= MAX_SCOPES) break;
        if (!isValidKey(scope, 80) || !scopeVal || typeof scopeVal !== "object" || Array.isArray(scopeVal)) continue;
        const cleanScope = {};
        let count = 0;
        for (const [itemId, entry] of Object.entries(scopeVal)) {
            if (count >= MAX_RESUME_PER_SCOPE) break;
            if (!isValidKey(itemId) || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
            cleanScope[itemId] = {
                id: isValidKey(entry.id) ? entry.id : itemId,
                type: entry.type === "episode" ? "episode" : "vod",
                title: String(entry.title || "").slice(0, 200),
                poster: typeof entry.poster === "string" && /^https?:\/\//i.test(entry.poster) ? entry.poster.slice(0, 500) : "",
                seriesId: isValidKey(entry.seriesId) ? entry.seriesId : null,
                categoryId: isValidKey(entry.categoryId) ? entry.categoryId : null,
                season:
                    entry.season === undefined || entry.season === null || typeof entry.season === "object"
                        ? null
                        : String(entry.season).slice(0, 20),
                episodeNum:
                    entry.episodeNum !== undefined &&
                    entry.episodeNum !== null &&
                    typeof entry.episodeNum !== "object" &&
                    Number.isFinite(Number(entry.episodeNum))
                        ? Number(entry.episodeNum)
                        : null,
                positionMs: Math.max(0, Number(entry.positionMs) || 0),
                durationMs: Math.max(0, Number(entry.durationMs) || 0),
                updatedAt: Math.max(0, Number(entry.updatedAt) || 0)
            };
            count += 1;
        }
        if (Object.keys(cleanScope).length > 0) {
            out[scope] = cleanScope;
            scopes += 1;
        }
    }
    return out;
}

function sanitizeRecents(rawRecents) {
    const out = {};
    if (!rawRecents || typeof rawRecents !== "object" || Array.isArray(rawRecents)) return out;
    let scopes = 0;
    for (const [scope, arr] of Object.entries(rawRecents)) {
        if (scopes >= MAX_SCOPES) break;
        if (!isValidKey(scope, 80) || !Array.isArray(arr)) continue;
        const clean = [];
        const seen = new Set();
        for (const id of arr) {
            if (clean.length >= MAX_RECENTS_PER_SCOPE) break;
            if (isValidKey(id) && !seen.has(id)) {
                seen.add(id);
                clean.push(id);
            }
        }
        if (clean.length > 0) {
            out[scope] = clean;
            scopes += 1;
        }
    }
    return out;
}

function sanitizeCatalogPrefsMap(rawPrefsMap) {
    const out = {};
    if (!rawPrefsMap || typeof rawPrefsMap !== "object" || Array.isArray(rawPrefsMap)) return out;
    let scopes = 0;
    for (const [scope, prefs] of Object.entries(rawPrefsMap)) {
        if (scopes >= MAX_SCOPES) break;
        if (!isValidKey(scope, 80) || !prefs || typeof prefs !== "object") continue;
        out[scope] = normalizePreferences(prefs);
        scopes += 1;
    }
    return out;
}

function deepMergePrefs(existingRaw, incomingRaw) {
    const cur = normalizePreferences(existingRaw || createEmptyPreferences());
    const inc = normalizePreferences(incomingRaw || createEmptyPreferences());
    const out = createEmptyPreferences();
    for (const type of ["live", "vod", "series"]) {
        out.hiddenCategories[type] = { ...cur.hiddenCategories[type], ...inc.hiddenCategories[type] };
        out.hiddenItems[type] = { ...cur.hiddenItems[type], ...inc.hiddenItems[type] };
        out.pinnedCategories[type] = Array.from(new Set([...cur.pinnedCategories[type], ...inc.pinnedCategories[type]]));
        out.categoryOrder[type] = Array.from(new Set([...cur.categoryOrder[type], ...inc.categoryOrder[type]]));
        out.kidsAllowedCategories[type] = Array.from(
            new Set([...cur.kidsAllowedCategories[type], ...inc.kidsAllowedCategories[type]])
        );
    }
    return out;
}

/**
 * Export settings, non-secret source metadata, favorites, resume, recents, and catalog preferences.
 * Never exports passwords, M3U/EPG URLs with tokens, PINs/hashes, or catalog/stream URLs.
 */
export function exportBackup(storage = null) {
    const store = getStorage(storage);
    const profiles = getProfiles(store).map((p) => ({
        id: p.id,
        name: p.name,
        type: p.type,
        host: sanitizeHost(p.type === "xtream" ? p.serverUrl : p.m3uUrl),
        epgEnabled: p.epgEnabled !== false,
        epgOffsetHours: Number(p.epgOffsetHours) || 0,
        isKidsMode: Boolean(p.isKidsMode)
    }));

    const favorites = readJsonMap(store, "tsiptv.favorites");
    const resume = readJsonMap(store, "tsiptv.resume");
    const recents = readJsonMap(store, "tsiptv.recentChannels");
    const allPrefs = readJsonMap(store, PREFS_KEY);
    const catalogPreferences = {};
    for (const p of profiles) {
        if (allPrefs[p.id]) {
            catalogPreferences[p.id] = normalizePreferences(allPrefs[p.id]);
        }
    }

    return JSON.stringify(
        {
            version: BACKUP_VERSION,
            exportedAt: Date.now(),
            settings: getSettings(store),
            profiles,
            favorites,
            resume,
            recents,
            catalogPreferences
        },
        null,
        2
    );
}

export function parseAndValidateBackup(jsonStr) {
    if (typeof jsonStr !== "string" || !jsonStr.trim()) {
        throw new Error("Empty backup");
    }
    if (jsonStr.length > MAX_BACKUP_CHARS) {
        throw new Error("Backup exceeds maximum allowed size");
    }
    let parsed;
    try {
        parsed = JSON.parse(jsonStr);
    } catch {
        throw new Error("Malformed JSON backup");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Invalid backup structure");
    }
    if (parsed.version !== BACKUP_VERSION) {
        throw new Error(`Unsupported backup version: ${parsed.version}`);
    }

    const exportedAt = Number.isFinite(Number(parsed.exportedAt)) ? Number(parsed.exportedAt) : null;
    const rawProfiles = Array.isArray(parsed.profiles) ? parsed.profiles : [];
    const profiles = rawProfiles
        .filter((p) => p && typeof p === "object" && isValidKey(p.id, 80))
        .slice(0, MAX_SCOPES)
        .map((p) => ({
            id: p.id,
            name: String(p.name || "").slice(0, 80),
            type: p.type === "xtream" || p.type === "m3u" || p.type === "demo" ? p.type : "m3u",
            host: String(p.host || "").slice(0, 120)
        }));

    const favorites = sanitizeFavorites(parsed.favorites);
    const resume = sanitizeResume(parsed.resume);
    const recents = sanitizeRecents(parsed.recents);
    const catalogPreferences = sanitizeCatalogPrefsMap(parsed.catalogPreferences);
    const settings = validateSettingsPatch(parsed.settings);

    let favCount = 0;
    for (const scope of Object.values(favorites)) {
        for (const typeMap of Object.values(scope)) {
            favCount += Object.keys(typeMap).length;
        }
    }
    let resumeCount = 0;
    for (const scope of Object.values(resume)) {
        resumeCount += Object.keys(scope).length;
    }
    let recentsCount = 0;
    for (const arr of Object.values(recents)) {
        recentsCount += arr.length;
    }

    return {
        summary: {
            version: BACKUP_VERSION,
            exportedAt,
            profilesCount: profiles.length,
            favoritesCount: favCount,
            resumeCount,
            recentsCount,
            prefsCount: Object.keys(catalogPreferences).length,
            hasSettings: Object.keys(settings).length > 0
        },
        data: {
            settings,
            profiles,
            favorites,
            resume,
            recents,
            catalogPreferences
        }
    };
}

export function applyBackup(data, { mode = "merge", storage = null } = {}) {
    const store = getStorage(storage);
    if (!store || !data) return;

    const cleanFavs = sanitizeFavorites(data.favorites);
    const cleanResume = sanitizeResume(data.resume);
    const cleanRecents = sanitizeRecents(data.recents);
    const cleanPrefs = sanitizeCatalogPrefsMap(data.catalogPreferences);
    const cleanSettings = validateSettingsPatch(data.settings);

    // Prepare all payloads before writing
    let nextFavorites;
    let nextResume;
    let nextRecents;
    let nextPrefs;
    let nextSettings;

    if (mode === "replace") {
        nextFavorites = cleanFavs;
        nextResume = cleanResume;
        nextRecents = cleanRecents;
        nextPrefs = cleanPrefs;
        nextSettings = { ...DEFAULT_SETTINGS, ...cleanSettings };
    } else {
        // Deep merge Favorites: profile -> type -> itemId
        const curFavs = readJsonMap(store, "tsiptv.favorites");
        nextFavorites = { ...curFavs };
        for (const [scope, scopeVal] of Object.entries(cleanFavs)) {
            const existingScope =
                nextFavorites[scope] && typeof nextFavorites[scope] === "object" ? { ...nextFavorites[scope] } : {};
            for (const type of ["live", "vod", "series"]) {
                if (scopeVal[type]) {
                    existingScope[type] = {
                        ...(existingScope[type] && typeof existingScope[type] === "object" ? existingScope[type] : {}),
                        ...scopeVal[type]
                    };
                }
            }
            nextFavorites[scope] = existingScope;
        }

        // Deep merge Resume: profile -> itemId (newer updatedAt wins)
        const curResume = readJsonMap(store, "tsiptv.resume");
        nextResume = { ...curResume };
        for (const [scope, scopeVal] of Object.entries(cleanResume)) {
            const existingScope =
                nextResume[scope] && typeof nextResume[scope] === "object" ? { ...nextResume[scope] } : {};
            for (const [itemId, incEntry] of Object.entries(scopeVal)) {
                const curEntry = existingScope[itemId];
                if (!curEntry || (Number(incEntry.updatedAt) || 0) >= (Number(curEntry.updatedAt) || 0)) {
                    existingScope[itemId] = incEntry;
                }
            }
            nextResume[scope] = existingScope;
        }

        // Deep merge Recents: dedupe + cap at 12
        const curRecents = readJsonMap(store, "tsiptv.recentChannels");
        nextRecents = { ...curRecents };
        for (const [scope, arr] of Object.entries(cleanRecents)) {
            const curArr = Array.isArray(nextRecents[scope]) ? nextRecents[scope] : [];
            nextRecents[scope] = Array.from(new Set([...arr, ...curArr])).slice(0, MAX_RECENTS_PER_SCOPE);
        }

        // Deep merge Catalog Preferences
        const curPrefs = readJsonMap(store, PREFS_KEY);
        nextPrefs = { ...curPrefs };
        for (const [scope, rawPref] of Object.entries(cleanPrefs)) {
            nextPrefs[scope] = deepMergePrefs(curPrefs[scope], rawPref);
        }

        nextSettings = Object.keys(cleanSettings).length > 0 ? { ...getSettings(store), ...cleanSettings } : null;
    }

    const keys = [
        "tsiptv.settings",
        "tsiptv.favorites",
        "tsiptv.resume",
        "tsiptv.recentChannels",
        PREFS_KEY
    ];
    const previousRaw = {};
    for (const k of keys) {
        previousRaw[k] = store.getItem(k);
    }

    const serializedWrites = [];
    if (nextSettings) {
        serializedWrites.push(["tsiptv.settings", JSON.stringify(nextSettings)]);
    }
    serializedWrites.push(["tsiptv.favorites", JSON.stringify(nextFavorites)]);
    serializedWrites.push(["tsiptv.resume", JSON.stringify(nextResume)]);
    serializedWrites.push(["tsiptv.recentChannels", JSON.stringify(nextRecents)]);
    serializedWrites.push([PREFS_KEY, JSON.stringify(nextPrefs)]);

    try {
        for (const [k, val] of serializedWrites) {
            store.setItem(k, val);
        }
        invalidateAllScopedCaches(store);
        invalidatePrefsCache(store);
    } catch (err) {
        for (const k of keys) {
            try {
                if (previousRaw[k] === null || previousRaw[k] === undefined) {
                    store.removeItem(k);
                } else {
                    store.setItem(k, previousRaw[k]);
                }
            } catch {
                // Best-effort rollback
            }
        }
        invalidateAllScopedCaches(store);
        invalidatePrefsCache(store);
        throw err;
    }
}
