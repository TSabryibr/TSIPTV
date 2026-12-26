const SETTINGS_KEY = "tsiptv.settings";

export const DISPLAY_MODES = [
    "PLAYER_DISPLAY_MODE_LETTER_BOX",
    "PLAYER_DISPLAY_MODE_FULL_SCREEN",
    "PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO"
];

export const THEMES = ["midnight", "oled", "ocean", "crimson"];
export const SEEK_STEPS = [10, 15, 30];
export const OSD_TIMEOUTS = [3, 5, 10, 0];
export const SUBTITLE_SIZES = ["small", "medium", "large"];
export const SUBTITLE_BACKGROUNDS = ["transparent", "dark"];
export const SUBTITLE_POSITIONS = ["bottom", "raised"];
export const QUALITY_MODES = ["auto", "highest", "dataSaver"];

export const DEFAULT_SETTINGS = {
    autoLoadLast: false,
    displayMode: "PLAYER_DISPLAY_MODE_LETTER_BOX",
    liveFormat: "m3u8",
    bufferTimeoutSec: 10,
    epgOffsetHours: 0,
    theme: "midnight",
    seekStepSec: 15,
    osdTimeoutSec: 5,
    autoPlayNextEpisode: true,
    subtitleSize: "medium",
    subtitleBackground: "dark",
    subtitlePosition: "bottom",
    subtitlesEnabled: true,
    qualityMode: "auto"
};

export function validateSettingsPatch(patch) {
    if (!patch || typeof patch !== "object") return {};
    const out = {};
    if ("autoLoadLast" in patch) out.autoLoadLast = Boolean(patch.autoLoadLast);
    if ("displayMode" in patch && DISPLAY_MODES.indexOf(patch.displayMode) >= 0) {
        out.displayMode = patch.displayMode;
    }
    if ("liveFormat" in patch && (patch.liveFormat === "m3u8" || patch.liveFormat === "ts")) {
        out.liveFormat = patch.liveFormat;
    }
    if ("bufferTimeoutSec" in patch) {
        const b = Number(patch.bufferTimeoutSec);
        if (b === 5 || b === 10 || b === 20) out.bufferTimeoutSec = b;
    }
    if ("epgOffsetHours" in patch) {
        const h = Number(patch.epgOffsetHours);
        if (Number.isFinite(h) && h >= -12 && h <= 12) out.epgOffsetHours = Math.trunc(h);
    }
    if ("theme" in patch && THEMES.indexOf(patch.theme) >= 0) {
        out.theme = patch.theme;
    }
    if ("seekStepSec" in patch) {
        const s = Number(patch.seekStepSec);
        if (SEEK_STEPS.indexOf(s) >= 0) out.seekStepSec = s;
    }
    if ("osdTimeoutSec" in patch) {
        const o = Number(patch.osdTimeoutSec);
        if (OSD_TIMEOUTS.indexOf(o) >= 0) out.osdTimeoutSec = o;
    }
    if ("autoPlayNextEpisode" in patch) {
        out.autoPlayNextEpisode = Boolean(patch.autoPlayNextEpisode);
    }
    if ("subtitleSize" in patch && SUBTITLE_SIZES.indexOf(patch.subtitleSize) >= 0) {
        out.subtitleSize = patch.subtitleSize;
    }
    if ("subtitleBackground" in patch && SUBTITLE_BACKGROUNDS.indexOf(patch.subtitleBackground) >= 0) {
        out.subtitleBackground = patch.subtitleBackground;
    }
    if ("subtitlePosition" in patch && SUBTITLE_POSITIONS.indexOf(patch.subtitlePosition) >= 0) {
        out.subtitlePosition = patch.subtitlePosition;
    }
    if ("subtitlesEnabled" in patch) {
        out.subtitlesEnabled = Boolean(patch.subtitlesEnabled);
    }
    if ("qualityMode" in patch && QUALITY_MODES.indexOf(patch.qualityMode) >= 0) {
        out.qualityMode = patch.qualityMode;
    }
    return out;
}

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
            ...validateSettingsPatch(parsed)
        };
    } catch {
        return { ...DEFAULT_SETTINGS };
    }
}

export function updateSettings(patch, storage = null) {
    const store = getStorage(storage);
    const next = {
        ...getSettings(store),
        ...validateSettingsPatch(patch)
    };
    if (store) {
        store.setItem(SETTINGS_KEY, JSON.stringify(next));
    }
    return next;
}
