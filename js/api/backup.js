import { getCatalogPreferences, normalizePreferences, saveCatalogPreferences } from "./catalog-preferences.js";
import { getProfiles, sanitizeHost } from "./playlist-store.js";
import { getSettings, updateSettings, validateSettingsPatch } from "./settings-store.js";

export const BACKUP_VERSION = 1;
export const MAX_BACKUP_CHARS = 512 * 1024;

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
    const catalogPreferences = {};
    for (const p of profiles) {
        catalogPreferences[p.id] = getCatalogPreferences(store, p.id);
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

    const profiles = Array.isArray(parsed.profiles) ? parsed.profiles : [];
    const favorites = parsed.favorites && typeof parsed.favorites === "object" && !Array.isArray(parsed.favorites) ? parsed.favorites : {};
    const resume = parsed.resume && typeof parsed.resume === "object" && !Array.isArray(parsed.resume) ? parsed.resume : {};
    const recents = parsed.recents && typeof parsed.recents === "object" && !Array.isArray(parsed.recents) ? parsed.recents : {};
    const catalogPreferences =
        parsed.catalogPreferences && typeof parsed.catalogPreferences === "object" && !Array.isArray(parsed.catalogPreferences)
            ? parsed.catalogPreferences
            : {};
    const settings = validateSettingsPatch(parsed.settings);

    let favCount = 0;
    for (const scope of Object.values(favorites)) {
        if (scope && typeof scope === "object") {
            for (const typeMap of Object.values(scope)) {
                if (typeMap && typeof typeMap === "object") favCount += Object.keys(typeMap).length;
            }
        }
    }

    return {
        summary: {
            profilesCount: profiles.length,
            favoritesCount: favCount,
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

    if (data.settings && Object.keys(data.settings).length > 0) {
        updateSettings(data.settings, store);
    }

    const mergeScopedMap = (key, incoming) => {
        const cur = mode === "replace" ? {} : readJsonMap(store, key);
        const next = { ...cur };
        for (const [scope, val] of Object.entries(incoming || {})) {
            if (mode === "replace" || !next[scope]) {
                next[scope] = val;
            } else if (Array.isArray(val) && Array.isArray(next[scope])) {
                next[scope] = Array.from(new Set([...val, ...next[scope]])).slice(0, 12);
            } else if (val && typeof val === "object" && next[scope] && typeof next[scope] === "object") {
                next[scope] = { ...next[scope], ...val };
            }
        }
        store.setItem(key, JSON.stringify(next));
    };

    mergeScopedMap("tsiptv.favorites", data.favorites);
    mergeScopedMap("tsiptv.resume", data.resume);
    mergeScopedMap("tsiptv.recentChannels", data.recents);

    for (const [scope, rawPrefs] of Object.entries(data.catalogPreferences || {})) {
        saveCatalogPreferences(normalizePreferences(rawPrefs), store, scope);
    }
}
