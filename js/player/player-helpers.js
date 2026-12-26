/**
 * Pure helper functions for player seeking, time formatting, and AVPlay track metadata parsing.
 */

export function clampSeekTarget(targetMs, durationMs) {
    const dur = Number(durationMs) || 0;
    const target = Number(targetMs) || 0;
    if (dur <= 0) return Math.max(0, target);
    const maxMs = dur > 1500 ? dur - 1000 : dur;
    return Math.min(maxMs, Math.max(0, Math.round(target)));
}

export function formatClock(ms) {
    const sec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatRemaining(currentMs, durationMs) {
    const dur = Number(durationMs) || 0;
    if (dur <= 0) return "-0:00";
    const rem = Math.max(0, dur - Math.max(0, Number(currentMs) || 0));
    return `-${formatClock(rem)}`;
}

export function formatDelta(deltaMs) {
    const d = Number(deltaMs) || 0;
    const sign = d >= 0 ? "+" : "-";
    return `${sign}${formatClock(Math.abs(d))}`;
}

export function nextScrubTarget(scrubState, direction, { durationMs, nowMs = Date.now(), repeat = false } = {}) {
    const dur = Number(durationMs) || 0;
    if (dur <= 0) return scrubState;

    const dir = direction === "left" ? "left" : "right";
    const sign = dir === "right" ? 1 : -1;
    const sameDir = scrubState.lastDirection === dir;
    const withinWindow = scrubState.lastMoveAt > 0 && nowMs - scrubState.lastMoveAt <= 1000;

    let repeatCount = 0;
    if (sameDir && (repeat || withinWindow)) {
        repeatCount = (scrubState.repeatCount || 0) + 1;
    }

    let rawStepMs = 10000;
    if (repeatCount >= 12) rawStepMs = 300000;
    else if (repeatCount >= 7) rawStepMs = 60000;
    else if (repeatCount >= 3) rawStepMs = 30000;

    const maxShortStep = Math.max(5000, Math.floor(dur * 0.1));
    const stepMs = Math.min(rawStepMs, maxShortStep);
    const targetMs = clampSeekTarget((scrubState.targetMs || 0) + sign * stepMs, dur);

    return {
        ...scrubState,
        targetMs,
        repeatCount,
        lastDirection: dir,
        lastMoveAt: nowMs
    };
}

export function parseTrackLabel(track, idx, fallbackPrefix = "Track") {
    let label = `${fallbackPrefix} ${idx + 1}`;
    if (!track) return label;

    const rawExtra = track.extra_info;
    let info = null;
    if (typeof rawExtra === "string" && rawExtra.trim()) {
        try {
            info = JSON.parse(rawExtra);
        } catch {
            info = null;
        }
    } else if (rawExtra && typeof rawExtra === "object") {
        info = rawExtra;
    }

    if (info && typeof info === "object") {
        const lang = info.language || info.track_lang || info.lang || info.name || info.title || "";
        const cleanLang = String(lang).trim();
        const codec = info.codec ? String(info.codec).trim() : "";
        if (cleanLang) {
            label = codec ? `${cleanLang} (${codec})` : cleanLang;
        } else if (codec) {
            label = `${fallbackPrefix} ${idx + 1} (${codec})`;
        }
    }
    return label;
}
