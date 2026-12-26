import { DISPLAY_MODES, getSettings, updateSettings } from "../api/settings-store.js";
import { clampSeekTarget } from "./player-helpers.js";

/**
 * Video playback adapter supporting Samsung Tizen AVPlay with HTML5 <video> fallback.
 */
export class AvPlayAdapter {
    constructor() {
        this.isTizen = Boolean(window.webapis && window.webapis.avplay);
        this.videoEl = document.getElementById("html5-player");
        this.objectEl = document.getElementById("av-player");
        this.state = "IDLE";
        this.url = "";
        this.callbacks = {};
        this.playToken = 0;
        this.seekToken = 0;
        this.seekTimer = null;
        this.sessionDisplayMode = null;
        this.wasPlayingBeforeSuspend = false;
        this._boundVideoHandlers = false;
    }

    setCallbacks(callbacks = {}) {
        this.callbacks = callbacks;
    }

    _setScreenSaver(enabled) {
        try {
            if (window.webapis && window.webapis.appcommon) {
                const state = enabled
                    ? window.webapis.appcommon.AppCommonScreenSaverState.SCREEN_SAVER_ON
                    : window.webapis.appcommon.AppCommonScreenSaverState.SCREEN_SAVER_OFF;
                window.webapis.appcommon.setScreenSaver(state, () => {}, () => {});
            }
        } catch {
            // Ignore outside Tizen TV
        }
    }

    _applyDisplayRect() {
        if (!this.isTizen) return;
        const rect = this.customRect || {
            x: 0,
            y: 0,
            width: window.innerWidth || 1920,
            height: window.innerHeight || 1080
        };
        const mode = getSettings().displayMode || "PLAYER_DISPLAY_MODE_LETTER_BOX";
        try {
            window.webapis.avplay.setDisplayRect(rect.x, rect.y, rect.width, rect.height);
            window.webapis.avplay.setDisplayMethod(mode);
        } catch {
            // Ignore if unsupported
        }
    }

    getDisplayMode() {
        return this.sessionDisplayMode || getSettings().displayMode || "PLAYER_DISPLAY_MODE_LETTER_BOX";
    }

    setDisplayMode(mode) {
        if (DISPLAY_MODES.indexOf(mode) < 0) {
            return { mode: this.getDisplayMode(), saved: true };
        }
        this.sessionDisplayMode = mode;
        if (this.isTizen) {
            try {
                window.webapis.avplay.setDisplayMethod(mode);
            } catch {
                // Ignore
            }
        }
        let saved = true;
        try {
            updateSettings({ displayMode: mode });
        } catch {
            saved = false;
        }
        return { mode, saved };
    }

    cycleDisplayMode() {
        const cur = this.getDisplayMode();
        const idx = DISPLAY_MODES.indexOf(cur);
        const next = DISPLAY_MODES[(idx + 1) % DISPLAY_MODES.length];
        return this.setDisplayMode(next);
    }

    getPlaybackState() {
        if (this.isTizen) {
            try {
                return window.webapis.avplay.getState() || this.state;
            } catch {
                return this.state;
            }
        }
        return this.state;
    }

    openAndPlay(url, startPositionMs = 0, customRect = null) {
        this.close();
        this.playToken += 1;
        const token = this.playToken;
        this.url = url;
        this.customRect = customRect;
        this._setScreenSaver(false);

        if (this.isTizen) {
            if (this.objectEl) {
                const r = this.customRect || { x: 0, y: 0, width: 1920, height: 1080 };
                this.objectEl.style.left = `${r.x}px`;
                this.objectEl.style.top = `${r.y}px`;
                this.objectEl.style.width = `${r.width}px`;
                this.objectEl.style.height = `${r.height}px`;
                this.objectEl.style.position = "fixed";
                this.objectEl.style.display = "block";
            }
            this._openTizen(url, startPositionMs, token);
        } else {
            if (this.videoEl) {
                const r = this.customRect || { x: 0, y: 0, width: 1920, height: 1080 };
                this.videoEl.style.left = `${r.x}px`;
                this.videoEl.style.top = `${r.y}px`;
                this.videoEl.style.width = `${r.width}px`;
                this.videoEl.style.height = `${r.height}px`;
                this.videoEl.style.position = "fixed";
            }
            this._openHtml5(url, startPositionMs, token);
        }
    }

    _openTizen(url, startPositionMs, token) {
        const avplay = window.webapis.avplay;
        if (this.objectEl) this.objectEl.style.display = "block";
        if (this.videoEl) this.videoEl.style.display = "none";

        try {
            avplay.open(url);
            this._applyDisplayRect();
            try {
                const timeoutSec = Number(getSettings().bufferTimeoutSec) || 10;
                avplay.setTimeoutForBuffering(timeoutSec);
            } catch {
                // Ignore if unsupported
            }
            if (/\.m3u8(\?|$)/i.test(url)) {
                try {
                    const qMode = getSettings().qualityMode || "auto";
                    if (qMode === "highest") {
                        avplay.setStreamingProperty(
                            "ADAPTIVE_INFO",
                            "BITRATES=1500000~50000000|STARTBITRATE=HIGHEST|SKIPBITRATE=LOWEST"
                        );
                    } else if (qMode === "dataSaver") {
                        avplay.setStreamingProperty(
                            "ADAPTIVE_INFO",
                            "BITRATES=300000~2500000|STARTBITRATE=LOWEST"
                        );
                    }
                } catch {
                    // Ignore if unsupported
                }
            }

            avplay.setListener({
                onbufferingstart: () => {
                    if (token !== this.playToken) return;
                    this.callbacks.onBuffering && this.callbacks.onBuffering(true);
                },
                onbufferingprogress: (percent) => {
                    if (token !== this.playToken) return;
                    this.callbacks.onBufferingProgress && this.callbacks.onBufferingProgress(percent);
                },
                onbufferingcomplete: () => {
                    if (token !== this.playToken) return;
                    this.callbacks.onBuffering && this.callbacks.onBuffering(false);
                },
                oncurrentplaytime: (currentTime) => {
                    if (token !== this.playToken) return;
                    const duration = this.getDuration();
                    this.callbacks.onTimeUpdate && this.callbacks.onTimeUpdate(currentTime, duration);
                },
                onsubtitlechange: (duration, text) => {
                    if (token !== this.playToken) return;
                    this.callbacks.onSubtitle && this.callbacks.onSubtitle(text || "", duration || 0);
                },
                onstreamcompleted: () => {
                    if (token !== this.playToken) return;
                    this.state = "COMPLETED";
                    this.callbacks.onEnded && this.callbacks.onEnded();
                },
                onerror: (eventType) => {
                    if (token !== this.playToken) return;
                    this.state = "ERROR";
                    this.callbacks.onError && this.callbacks.onError(`Playback error: ${eventType}`);
                }
            });

            this.state = "PREPARING";
            avplay.prepareAsync(
                () => {
                    if (token !== this.playToken) {
                        return;
                    }
                    this.state = "READY";
                    if (startPositionMs > 0) {
                        try {
                            avplay.seekTo(startPositionMs);
                        } catch {
                            // Live streams may not support seek
                        }
                    }
                    avplay.play();
                    this.state = "PLAYING";
                    this.callbacks.onReady && this.callbacks.onReady(this.getDuration());
                },
                (err) => {
                    if (token !== this.playToken) return;
                    this.state = "ERROR";
                    this.callbacks.onError && this.callbacks.onError(`Failed to prepare stream (${err})`);
                }
            );
        } catch (err) {
            if (token !== this.playToken) return;
            this.state = "ERROR";
            this.callbacks.onError && this.callbacks.onError(err.message || "AVPlay error");
        }
    }

    _openHtml5(url, startPositionMs, token) {
        if (!this.videoEl) return;
        if (this.objectEl) this.objectEl.style.display = "none";
        this.videoEl.style.display = "block";

        if (!this._boundVideoHandlers) {
            this._boundVideoHandlers = true;
            this.videoEl.addEventListener("waiting", () => {
                this.callbacks.onBuffering && this.callbacks.onBuffering(true);
            });
            this.videoEl.addEventListener("playing", () => {
                this.state = "PLAYING";
                this.callbacks.onBuffering && this.callbacks.onBuffering(false);
            });
            this.videoEl.addEventListener("timeupdate", () => {
                this.callbacks.onTimeUpdate &&
                    this.callbacks.onTimeUpdate(this.getCurrentTime(), this.getDuration());
            });
            this.videoEl.addEventListener("ended", () => {
                this.state = "COMPLETED";
                this.callbacks.onEnded && this.callbacks.onEnded();
            });
            this.videoEl.addEventListener("error", () => {
                this.state = "ERROR";
                this.callbacks.onError && this.callbacks.onError("Stream failed to load in browser");
            });
        }

        this.videoEl.src = url;
        this.videoEl.onloadedmetadata = () => {
            if (token !== this.playToken) return;
            if (startPositionMs > 0 && isFinite(this.videoEl.duration)) {
                this.videoEl.currentTime = startPositionMs / 1000;
            }
            this.videoEl.play().catch((err) => {
                this.callbacks.onError && this.callbacks.onError(err.message);
            });
            this.callbacks.onReady && this.callbacks.onReady(this.getDuration());
        };
    }

    play() {
        if (this.isTizen) {
            try {
                const st = window.webapis.avplay.getState();
                if (st === "PAUSED" || st === "READY") {
                    window.webapis.avplay.play();
                    this.state = "PLAYING";
                }
            } catch {
                // Ignore
            }
            return;
        }
        if (this.videoEl && this.videoEl.paused) {
            this.videoEl.play().catch(() => {});
            this.state = "PLAYING";
        }
    }

    pause() {
        if (this.isTizen) {
            try {
                if (window.webapis.avplay.getState() === "PLAYING") {
                    window.webapis.avplay.pause();
                    this.state = "PAUSED";
                }
            } catch {
                // Ignore
            }
            return;
        }
        if (this.videoEl && !this.videoEl.paused) {
            this.videoEl.pause();
            this.state = "PAUSED";
        }
    }

    togglePlayPause() {
        if (this.isTizen) {
            try {
                const st = window.webapis.avplay.getState();
                if (st === "PLAYING") {
                    this.pause();
                    return false;
                }
                if (st === "PAUSED" || st === "READY") {
                    this.play();
                    return true;
                }
            } catch {
                // Ignore
            }
            return this.state === "PLAYING";
        }

        if (!this.videoEl) return false;
        if (this.videoEl.paused) {
            this.play();
            return true;
        }
        this.pause();
        return false;
    }

    _clearSeekTimer() {
        if (this.seekTimer) {
            clearTimeout(this.seekTimer);
            this.seekTimer = null;
        }
    }

    seekTo(targetMs, { onSuccess, onError, timeoutMs = 9000 } = {}) {
        const duration = this.getDuration();
        const clamped = clampSeekTarget(targetMs, duration);
        this._clearSeekTimer();
        this.seekToken += 1;
        const sToken = this.seekToken;
        const pToken = this.playToken;

        const armTimeout = () => {
            if (timeoutMs > 0) {
                this.seekTimer = setTimeout(() => {
                    if (sToken !== this.seekToken || pToken !== this.playToken) return;
                    this.seekTimer = null;
                    this.seekToken += 1;
                    onError && onError(new Error("Seek timed out"));
                }, timeoutMs);
            }
        };

        if (this.isTizen) {
            const avplay = window.webapis.avplay;
            try {
                const st = avplay.getState();
                if (st !== "PLAYING" && st !== "PAUSED" && st !== "READY") {
                    onError && onError(new Error(`Cannot seek in state ${st}`));
                    return false;
                }
                armTimeout();
                avplay.seekTo(
                    clamped,
                    () => {
                        if (sToken !== this.seekToken || pToken !== this.playToken) return;
                        this._clearSeekTimer();
                        onSuccess && onSuccess(clamped);
                    },
                    (err) => {
                        if (sToken !== this.seekToken || pToken !== this.playToken) return;
                        this._clearSeekTimer();
                        onError && onError(err instanceof Error ? err : new Error(String(err || "Seek failed")));
                    }
                );
                return true;
            } catch (err) {
                this._clearSeekTimer();
                if (sToken === this.seekToken && pToken === this.playToken) {
                    onError && onError(err instanceof Error ? err : new Error("Seek failed"));
                }
                return false;
            }
        }

        if (this.videoEl && isFinite(this.videoEl.duration)) {
            const targetSec = clamped / 1000;
            if (Math.abs((this.videoEl.currentTime || 0) - targetSec) < 0.05) {
                onSuccess && onSuccess(clamped);
                return true;
            }
            const onSeeked = () => {
                if (sToken !== this.seekToken || pToken !== this.playToken) return;
                this._clearSeekTimer();
                onSuccess && onSuccess(clamped);
            };
            armTimeout();
            this.videoEl.addEventListener("seeked", onSeeked, { once: true });
            this.videoEl.currentTime = targetSec;
            return true;
        }
        onError && onError(new Error("Seek unavailable"));
        return false;
    }

    seekBy(deltaMs, callbacks = {}) {
        const cur = this.getCurrentTime();
        return this.seekTo(cur + deltaMs, callbacks);
    }

    getCurrentTime() {
        if (this.isTizen) {
            try {
                return window.webapis.avplay.getCurrentTime() || 0;
            } catch {
                return 0;
            }
        }
        return this.videoEl ? Math.floor((this.videoEl.currentTime || 0) * 1000) : 0;
    }

    getDuration() {
        if (this.isTizen) {
            try {
                return window.webapis.avplay.getDuration() || 0;
            } catch {
                return 0;
            }
        }
        if (!this.videoEl || !isFinite(this.videoEl.duration)) return 0;
        return Math.floor(this.videoEl.duration * 1000);
    }

    getTracks(type = "AUDIO") {
        if (!this.isTizen) return [];
        try {
            const tracks = window.webapis.avplay.getTotalTrackInfo() || [];
            return tracks.filter((t) => t.type === type);
        } catch {
            return [];
        }
    }

    selectTrack(type, index) {
        if (!this.isTizen) return false;
        try {
            window.webapis.avplay.setSelectTrack(type, index);
            return true;
        } catch {
            return false;
        }
    }

    getCurrentStreamInfo() {
        if (!this.isTizen) return [];
        try {
            return window.webapis.avplay.getCurrentStreamInfo() || [];
        } catch {
            return [];
        }
    }

    getVideoSize() {
        if (this.isTizen) {
            const parseDims = (items) => {
                for (const item of items) {
                    if (!item || item.type !== "VIDEO" || !item.extra_info) continue;
                    try {
                        const info = typeof item.extra_info === "string" ? JSON.parse(item.extra_info) : item.extra_info;
                        const w = Number(info.Width || info.width || 0);
                        const h = Number(info.Height || info.height || 0);
                        if (w > 0 && h > 0) return { width: w, height: h };
                    } catch {
                        // Ignore malformed extra_info
                    }
                }
                return null;
            };
            const fromStream = parseDims(this.getCurrentStreamInfo());
            if (fromStream) return fromStream;
            return parseDims(this.getTracks("VIDEO"));
        }
        if (this.videoEl && this.videoEl.videoWidth) {
            return {
                width: this.videoEl.videoWidth,
                height: this.videoEl.videoHeight
            };
        }
        return null;
    }

    suspend() {
        this.wasPlayingBeforeSuspend = this.state === "PLAYING";
        if (this.isTizen) {
            try {
                window.webapis.avplay.suspend();
            } catch {
                // Ignore
            }
        } else if (this.videoEl) {
            this.videoEl.pause();
        }
    }

    restore() {
        if (!this.url) return;
        if (this.isTizen) {
            try {
                window.webapis.avplay.restore(this.url, this.getCurrentTime(), false);
                this._applyDisplayRect();
                if (this.wasPlayingBeforeSuspend) {
                    window.webapis.avplay.play();
                    this.state = "PLAYING";
                }
            } catch {
                this.openAndPlay(this.url, this.getCurrentTime(), this.customRect);
            }
        } else if (this.videoEl && this.wasPlayingBeforeSuspend) {
            this.videoEl.play().catch(() => {});
            this.state = "PLAYING";
        }
    }

    close() {
        this._clearSeekTimer();
        this.playToken += 1;
        this.seekToken += 1;
        this.customRect = null;
        this.url = "";
        this._setScreenSaver(true);
        if (this.isTizen) {
            try {
                const avplay = window.webapis.avplay;
                const st = avplay.getState();
                if (st !== "NONE" && st !== "IDLE") {
                    avplay.stop();
                }
                avplay.close();
            } catch {
                // Already closed
            }
            if (this.objectEl) {
                this.objectEl.style.display = "none";
                this.objectEl.style.left = "0px";
                this.objectEl.style.top = "0px";
                this.objectEl.style.width = "1920px";
                this.objectEl.style.height = "1080px";
            }
        } else if (this.videoEl) {
            this.videoEl.pause();
            this.videoEl.removeAttribute("src");
            this.videoEl.load();
            this.videoEl.style.display = "none";
            this.videoEl.style.left = "0px";
            this.videoEl.style.top = "0px";
            this.videoEl.style.width = "1920px";
            this.videoEl.style.height = "1080px";
        }
        this.state = "IDLE";
    }
}
