const SETTINGS_KEY = "tsiptv.settings";

export const DISPLAY_MODES = [
    "PLAYER_DISPLAY_MODE_LETTER_BOX",
    "PLAYER_DISPLAY_MODE_FULL_SCREEN",
    "PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO"
];

export const THEMES = ["midnight", "oled", "ocean", "crimson"];

export const DEFAULT_SETTINGS = {
    autoLoadLast: false,
    displayMode: "PLAYER_DISPLAY_MODE_LETTER_BOX",
    liveFormat: "m3u8",
    bufferTimeoutSec: 10,
    epgOffsetHours: 0,
    theme: "midnight"
};

export function applyTheme(theme) {
    if (typeof document === "undefined" || !document.documentElement) return;
    const clean = THEMES.indexOf(theme) >= 0 ? theme : "midnight";
    document.documentElement.setAttribute("data-theme", clean);
}

function getStorage(customStorage) {
    if (customStorage) return customStorage;
    if (typeof localStorage !== "undefined") return localStorage;
    return null;
}

export function getSettings(storage = null) {
    const store = getStorage(storage);
    if (!store) return { ...DEFAULT_SETTINGS };
    try {
        const raw = store.getItem(SETTINGS_KEY);
        if (!raw) return { ...DEFAULT_SETTINGS };
        const parsed = JSON.parse(raw);
        return {
            ...DEFAULT_SETTINGS,
            ...(parsed && typeof parsed === "object" ? parsed : {})
        };
    } catch {
        return { ...DEFAULT_SETTINGS };
    }
}

export function updateSettings(patch, storage = null) {
    const store = getStorage(storage);
    const next = {
        ...getSettings(store),
        ...(patch && typeof patch === "object" ? patch : {})
    };
    if (store) {
        store.setItem(SETTINGS_KEY, JSON.stringify(next));
    }
    return next;
}
