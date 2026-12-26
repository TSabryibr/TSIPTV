const PREFS_KEY = "tsiptv.catalogPrefs";
const prefsCache = new WeakMap();

function getStorage(customStorage) {
    if (customStorage) return customStorage;
    if (typeof localStorage !== "undefined") return localStorage;
    return null;
}

export function createEmptyPreferences() {
    return {
        hiddenCategories: { live: {}, vod: {}, series: {} },
        hiddenItems: { live: {}, vod: {}, series: {} },
        pinnedCategories: { live: [], vod: [], series: [] },
        categoryOrder: { live: [], vod: [], series: [] },
        kidsAllowedCategories: { live: [], vod: [], series: [] }
    };
}

function normalizeMapGroup(raw) {
    const out = { live: {}, vod: {}, series: {} };
    if (!raw || typeof raw !== "object") return out;
    for (const k of ["live", "vod", "series"]) {
        if (raw[k] && typeof raw[k] === "object" && !Array.isArray(raw[k])) {
            out[k] = { ...raw[k] };
        }
    }
    return out;
}

function normalizeArrayGroup(raw) {
    const out = { live: [], vod: [], series: [] };
    if (!raw || typeof raw !== "object") return out;
    for (const k of ["live", "vod", "series"]) {
        if (Array.isArray(raw[k])) {
            out[k] = raw[k].map(String);
        }
    }
    return out;
}

export function normalizePreferences(raw) {
    if (!raw || typeof raw !== "object") return createEmptyPreferences();
    return {
        hiddenCategories: normalizeMapGroup(raw.hiddenCategories),
        hiddenItems: normalizeMapGroup(raw.hiddenItems),
        pinnedCategories: normalizeArrayGroup(raw.pinnedCategories),
        categoryOrder: normalizeArrayGroup(raw.categoryOrder),
        kidsAllowedCategories: normalizeArrayGroup(raw.kidsAllowedCategories)
    };
}

function readAllPrefs(store) {
    if (store && typeof store === "object") {
        const cached = prefsCache.get(store);
        if (cached) return cached;
    }
    try {
        const raw = store.getItem(PREFS_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        const result = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
        if (store && typeof store === "object") prefsCache.set(store, result);
        return result;
    } catch {
        return {};
    }
}

function writeAllPrefs(store, nextAll) {
    store.setItem(PREFS_KEY, JSON.stringify(nextAll));
    if (store && typeof store === "object") prefsCache.delete(store);
}

export function invalidatePrefsCache(storage = null) {
    const store = getStorage(storage);
    if (store && typeof store === "object") prefsCache.delete(store);
}

export function getCatalogPreferences(storage = null, profileId = null) {
    const store = getStorage(storage);
    const scope = profileId || "default";
    if (!store) return createEmptyPreferences();
    const all = readAllPrefs(store);
    return normalizePreferences(all[scope]);
}

export function saveCatalogPreferences(prefs, storage = null, profileId = null) {
    const store = getStorage(storage);
    const scope = profileId || "default";
    if (!store) return normalizePreferences(prefs);
    const all = readAllPrefs(store);
    const clean = normalizePreferences(prefs);
    writeAllPrefs(store, { ...all, [scope]: clean });
    return clean;
}

export function deleteCatalogPreferences(profileId, storage = null) {
    const store = getStorage(storage);
    if (!store || !profileId) return;
    const all = readAllPrefs(store);
    if (all[profileId]) {
        const next = { ...all };
        delete next[profileId];
        writeAllPrefs(store, next);
    }
}

export function toggleHiddenCategory(type, catId, storage = null, profileId = null) {
    const prefs = getCatalogPreferences(storage, profileId);
    const map = { ...prefs.hiddenCategories[type] };
    const nextHidden = !map[catId];
    if (nextHidden) map[catId] = true;
    else delete map[catId];
    saveCatalogPreferences(
        { ...prefs, hiddenCategories: { ...prefs.hiddenCategories, [type]: map } },
        storage,
        profileId
    );
    return nextHidden;
}

export function togglePinnedCategory(type, catId, storage = null, profileId = null) {
    const prefs = getCatalogPreferences(storage, profileId);
    const arr = prefs.pinnedCategories[type].filter((id) => id !== catId);
    const nextPinned = prefs.pinnedCategories[type].indexOf(catId) < 0;
    if (nextPinned) arr.push(catId);
    saveCatalogPreferences(
        { ...prefs, pinnedCategories: { ...prefs.pinnedCategories, [type]: arr } },
        storage,
        profileId
    );
    return nextPinned;
}

export function moveCategoryOrder(type, catId, delta, allCatIds, storage = null, profileId = null) {
    const prefs = getCatalogPreferences(storage, profileId);
    const existing = prefs.categoryOrder[type].filter((id) => allCatIds.indexOf(id) >= 0);
    for (const id of allCatIds) {
        if (existing.indexOf(id) < 0) existing.push(id);
    }
    const idx = existing.indexOf(catId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= existing.length) return existing;
    const [moved] = existing.splice(idx, 1);
    existing.splice(target, 0, moved);
    saveCatalogPreferences(
        { ...prefs, categoryOrder: { ...prefs.categoryOrder, [type]: existing } },
        storage,
        profileId
    );
    return existing;
}

export function toggleHiddenItem(type, itemId, storage = null, profileId = null) {
    const prefs = getCatalogPreferences(storage, profileId);
    const map = { ...prefs.hiddenItems[type] };
    const nextHidden = !map[itemId];
    if (nextHidden) map[itemId] = true;
    else delete map[itemId];
    saveCatalogPreferences(
        { ...prefs, hiddenItems: { ...prefs.hiddenItems, [type]: map } },
        storage,
        profileId
    );
    return nextHidden;
}

export function unhideAllItems(type, storage = null, profileId = null) {
    const prefs = getCatalogPreferences(storage, profileId);
    saveCatalogPreferences(
        { ...prefs, hiddenItems: { ...prefs.hiddenItems, [type]: {} } },
        storage,
        profileId
    );
}

export function resetCatalogPreferences(type, storage = null, profileId = null) {
    const prefs = getCatalogPreferences(storage, profileId);
    saveCatalogPreferences(
        {
            ...prefs,
            hiddenCategories: { ...prefs.hiddenCategories, [type]: {} },
            hiddenItems: { ...prefs.hiddenItems, [type]: {} },
            pinnedCategories: { ...prefs.pinnedCategories, [type]: [] },
            categoryOrder: { ...prefs.categoryOrder, [type]: [] }
        },
        storage,
        profileId
    );
}

export function setKidsAllowedCategories(type, catIds, storage = null, profileId = null) {
    const prefs = getCatalogPreferences(storage, profileId);
    const nextList = Array.isArray(catIds) ? Array.from(new Set(catIds.map(String))) : [];
    saveCatalogPreferences(
        { ...prefs, kidsAllowedCategories: { ...prefs.kidsAllowedCategories, [type]: nextList } },
        storage,
        profileId
    );
    return nextList;
}

export function toggleKidsAllowedCategory(type, catId, storage = null, profileId = null) {
    const prefs = getCatalogPreferences(storage, profileId);
    const cur = prefs.kidsAllowedCategories[type] || [];
    const exists = cur.indexOf(catId) >= 0;
    const nextList = exists ? cur.filter((id) => id !== catId) : [...cur, catId];
    saveCatalogPreferences(
        { ...prefs, kidsAllowedCategories: { ...prefs.kidsAllowedCategories, [type]: nextList } },
        storage,
        profileId
    );
    return !exists;
}

export function isAllowedInKidsMode(type, catId, profile, prefs) {
    if (!profile || !profile.isKidsMode) return true;
    const list =
        (prefs && prefs.kidsAllowedCategories && prefs.kidsAllowedCategories[type]) ||
        (profile.kidsAllowedCategories && profile.kidsAllowedCategories[type]) ||
        [];
    if (!Array.isArray(list) || list.length === 0) return false;
    return Boolean(catId && list.indexOf(String(catId)) >= 0);
}

export function isItemHidden(type, itemId, catId, prefs, profile = null) {
    if (profile && profile.isKidsMode && !isAllowedInKidsMode(type, catId, profile, prefs)) {
        return true;
    }
    if (!prefs) return false;
    if (catId && prefs.hiddenCategories && prefs.hiddenCategories[type] && prefs.hiddenCategories[type][catId]) {
        return true;
    }
    if (itemId && prefs.hiddenItems && prefs.hiddenItems[type] && prefs.hiddenItems[type][itemId]) {
        return true;
    }
    return false;
}

export function applyCategoryPreferences(categories, type, prefs, includeHidden = false, profile = null) {
    if (!Array.isArray(categories)) return [];
    const hiddenMap = (prefs && prefs.hiddenCategories && prefs.hiddenCategories[type]) || {};
    const pinnedList = (prefs && prefs.pinnedCategories && prefs.pinnedCategories[type]) || [];
    const orderList = (prefs && prefs.categoryOrder && prefs.categoryOrder[type]) || [];

    const orderIndex = new Map();
    orderList.forEach((id, i) => orderIndex.set(id, i));
    const pinnedSet = new Set(pinnedList);

    const filtered = categories.filter((c) => {
        if (profile && profile.isKidsMode && !isAllowedInKidsMode(type, c.id, profile, prefs)) {
            return false;
        }
        if (!includeHidden && hiddenMap[c.id]) return false;
        return true;
    });

    return filtered.sort((a, b) => {
        const pa = pinnedSet.has(a.id) ? 0 : 1;
        const pb = pinnedSet.has(b.id) ? 0 : 1;
        if (pa !== pb) return pa - pb;

        const oa = orderIndex.has(a.id) ? orderIndex.get(a.id) : Infinity;
        const ob = orderIndex.has(b.id) ? orderIndex.get(b.id) : Infinity;
        if (oa !== ob) return oa - ob;
        return 0;
    });
}
