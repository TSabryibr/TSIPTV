import {
    PlaylistStore,
    getActiveProfileId,
    getDefaultProfile,
    getDefaultProfileId,
    getPlaylistConfig,
    recordProfileStatus,
    saveProfile,
    savePlaylistConfig,
    setActiveProfileId
} from "./api/playlist-store.js";
import { applyTheme, getSettings } from "./api/settings-store.js";
import { applyDocumentDirection, getLanguage, setLanguage, t } from "./i18n.js";
import { FocusManager } from "./nav/focus-manager.js";
import { AvPlayAdapter } from "./player/avplay-adapter.js";
import { renderSetupView } from "./views/setup.js";
import { renderHomeView } from "./views/home.js";
import { renderLiveView } from "./views/live.js";
import { renderVodView } from "./views/vod.js";
import { renderSeriesView } from "./views/series.js";
import { renderPlayerView } from "./views/player.js";
import { renderSearchView } from "./views/search.js";
import { renderSettingsView } from "./views/settings.js";
import { renderWelcomeView } from "./views/welcome.js";
import { requireCurrentPin } from "./views/pin-modal.js";

const TIZEN_KEYS = [
    "MediaPlay",
    "MediaPause",
    "MediaPlayPause",
    "MediaStop",
    "MediaFastForward",
    "MediaRewind",
    "ChannelUp",
    "ChannelDown",
    "0",
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9"
];

function registerTizenKeys() {
    try {
        if (window.tizen && window.tizen.tvinputdevice) {
            window.tizen.tvinputdevice.registerKeyBatch(TIZEN_KEYS);
        }
    } catch {
        // Running outside TV or key already registered
    }
}

class App {
    constructor() {
        this.root = document.getElementById("app");
        this.toastEl = document.getElementById("toast");
        this.store = new PlaylistStore();
        this.focus = new FocusManager();
        this.player = new AvPlayAdapter();
        this.currentView = "setup";
        this.lastBrowseView = "home";
        this.viewCleanup = null;
        this.playerController = null;
        this.toastTimer = null;
    }

    showToast(message) {
        if (!this.toastEl) return;
        this.toastEl.textContent = message;
        this.toastEl.classList.add("is-visible");
        if (this.toastTimer) clearTimeout(this.toastTimer);
        this.toastTimer = setTimeout(() => {
            this.toastEl.classList.remove("is-visible");
        }, 2800);
    }

    toggleLanguage() {
        const next = getLanguage() === "ar" ? "en" : "ar";
        setLanguage(next);
    }

    clearActiveStore() {
        this.store.config = null;
        this.store.data = { channels: [], movies: [], series: [] };
    }

    async connectPlaylist(config, options = {}) {
        const activate = options.activate !== false;
        // Validate by loading first; only persist if login/parse succeeds
        const tempStore = new PlaylistStore();
        const data = await tempStore.loadFromConfig(config);
        const saved = saveProfile(config, null, { activate });
        const target = saved || config;
        if (activate || (this.store.config && this.store.config.id === target.id)) {
            this.store.config = target;
            this.store.data = data;
        }
        if (target.id) {
            recordProfileStatus(target.id, {
                ok: true,
                counts: {
                    channels: data.channels.length,
                    movies: data.movies.length,
                    series: data.series.length
                }
            });
            import("./api/catalog-cache.js").then((m) => m.setCachedCatalog(target.id, data)).catch(() => {});
        }
        return target;
    }

    navigate(viewName, params = {}) {
        if ((viewName === "setup" || viewName === "settings") && this.store.config && this.store.config.isKidsMode && !(params && params._kidsPinVerified)) {
            requireCurrentPin(
                this,
                () => this.navigate(viewName, { ...params, _kidsPinVerified: true }),
                this.store.config.id,
                { title: t("kidsModeLabel"), prompt: t("enterPinForSettings") }
            );
            return;
        }
        if (this.viewCleanup) {
            this.viewCleanup();
            this.viewCleanup = null;
        }
        if (this.playerController) {
            this.playerController.cleanup();
            this.playerController = null;
        }

        this.focus.clearScopes();
        this.currentView = viewName;
        if (viewName === "home" || viewName === "live" || viewName === "vod" || viewName === "series" || viewName === "search" || viewName === "settings") {
            this.lastBrowseView = viewName;
        }

        if (viewName === "welcome") {
            renderWelcomeView(this.root, this);
        } else if (viewName === "setup") {
            this.viewCleanup = renderSetupView(this.root, this, params);
        } else if (viewName === "home") {
            renderHomeView(this.root, this);
        } else if (viewName === "live") {
            this.viewCleanup = renderLiveView(this.root, this);
        } else if (viewName === "vod") {
            renderVodView(this.root, this);
        } else if (viewName === "series") {
            renderSeriesView(this.root, this);
        } else if (viewName === "search") {
            renderSearchView(this.root, this);
        } else if (viewName === "settings") {
            renderSettingsView(this.root, this);
        }
    }

    playMedia(media) {
        if (this.viewCleanup) {
            this.viewCleanup();
            this.viewCleanup = null;
        }
        this.focus.clearScopes();
        this.currentView = "player";
        this.playerController = renderPlayerView(this.root, this, media);
    }

    navigateBackFromPlayer() {
        if (this.playerController) {
            this.playerController.cleanup();
            this.playerController = null;
        }
        this.navigate(this.lastBrowseView || "home");
    }

    handleBack() {
        if (document.activeElement && document.activeElement.tagName === "INPUT") {
            document.activeElement.blur();
            return;
        }
        if (this.focus.scopeStack.length > 0) {
            const top = this.focus.scopeStack[this.focus.scopeStack.length - 1];
            const onCancel = top && top.scope && typeof top.scope._onCancel === "function" ? top.scope._onCancel : null;
            if (top && top.scope) top.scope.remove();
            this.focus.popScope();
            if (onCancel) onCancel();
            return;
        }
        if (this.currentView === "player" && this.playerController) {
            if (this.playerController.isScrubbing && this.playerController.isScrubbing()) {
                this.playerController.cancelScrub();
                return;
            }
            if (this.playerController.hasOpenDrawer && this.playerController.hasOpenDrawer()) {
                this.playerController.closeDrawer();
                return;
            }
            this.playerController.onRemoteKey("back");
            return;
        }
        if (this.currentView === "live" || this.currentView === "vod" || this.currentView === "series" || this.currentView === "search" || this.currentView === "settings") {
            this.navigate("home");
            return;
        }
        if (this.currentView === "setup") {
            this.navigate("welcome");
            return;
        }
        if (this.currentView === "home") {
            if (this.store.config && this.store.config.isKidsMode) {
                requireCurrentPin(
                    this,
                    () => this.navigate("welcome"),
                    this.store.config.id,
                    { title: t("kidsModeLabel"), prompt: t("enterPinForSettings") }
                );
                return;
            }
            this.navigate("welcome");
            return;
        }
        if (this.currentView === "welcome") {
            const backdrop = document.createElement("div");
            backdrop.className = "modal-backdrop";
            backdrop.setAttribute("data-focus-scope", "true");
            backdrop.innerHTML = `
                <div class="modal-card" style="width:540px;flex-direction:column;gap:22px;">
                    <h2 style="font-size:32px;font-weight:700;">${t("exitTitle")}</h2>
                    <div style="display:flex;gap:14px;">
                        <button id="btn-exit-yes" class="btn btn-primary" data-focusable>${t("exitConfirm")}</button>
                        <button id="btn-exit-no" class="btn btn-secondary" data-focusable data-autofocus="true">${t("cancel")}</button>
                    </div>
                </div>
            `;
            backdrop.querySelector("#btn-exit-yes").addEventListener("click", () => {
                try {
                    if (window.tizen && window.tizen.application) {
                        window.tizen.application.getCurrentApplication().exit();
                    }
                } catch {
                    backdrop.remove();
                    this.focus.popScope();
                }
            });
            backdrop.querySelector("#btn-exit-no").addEventListener("click", () => {
                backdrop.remove();
                this.focus.popScope();
            });
            document.body.appendChild(backdrop);
            this.focus.pushScope(backdrop);
        }
    }

    bindEvents() {
        document.addEventListener("keydown", (e) => {
            const code = e.keyCode;
            const key = e.key;

            if (code === 10009 || key === "Escape") {
                e.preventDefault();
                this.handleBack();
                return;
            }

            if (this.currentView === "player" && this.playerController) {
                if (code === 10252) {
                    e.preventDefault();
                    this.playerController.onRemoteKey("playPause");
                    return;
                }
                if (code === 415) {
                    e.preventDefault();
                    this.playerController.onRemoteKey("play");
                    return;
                }
                if (code === 19) {
                    e.preventDefault();
                    this.playerController.onRemoteKey("pause");
                    return;
                }
                if (code === 413) {
                    e.preventDefault();
                    this.playerController.onRemoteKey("stop");
                    return;
                }
                if (code === 417) {
                    e.preventDefault();
                    this.playerController.onRemoteKey("ff");
                    return;
                }
                if (code === 412) {
                    e.preventDefault();
                    this.playerController.onRemoteKey("rw");
                    return;
                }
                if (code === 427) {
                    e.preventDefault();
                    this.playerController.onRemoteKey("chUp");
                    return;
                }
                if (code === 428) {
                    e.preventDefault();
                    this.playerController.onRemoteKey("chDown");
                    return;
                }

                // Wake hidden OSD on any D-pad/Enter press instead of activating invisible buttons
                if (
                    !this.playerController.isOsdVisible() &&
                    (key === "ArrowLeft" ||
                        key === "ArrowRight" ||
                        key === "ArrowUp" ||
                        key === "ArrowDown" ||
                        key === "Enter" ||
                        code === 13)
                ) {
                    e.preventDefault();
                    this.playerController.wakeOsd();
                    return;
                }

                // Route D-pad / Enter when Seek Bar is focused or scrubbing
                if (key === "ArrowLeft" || key === "ArrowRight") {
                    const activeEl = this.focus.current || document.activeElement;
                    const seekFocused = activeEl && activeEl.id === "seek-bar";
                    if (
                        (this.playerController.isScrubbing && this.playerController.isScrubbing()) ||
                        (seekFocused && this.focus.scopeStack.length === 0)
                    ) {
                        const dir = key === "ArrowLeft" ? "left" : "right";
                        if (this.playerController.onDpad && this.playerController.onDpad(dir, { repeat: Boolean(e.repeat) })) {
                            e.preventDefault();
                            return;
                        }
                    }
                }

                if ((key === "ArrowUp" || key === "ArrowDown") && this.playerController.isScrubbing && this.playerController.isScrubbing()) {
                    this.playerController.cancelScrub();
                    // Fall through to normal FocusManager movement
                }

                if ((key === "Enter" || code === 13) && this.playerController.isScrubbing && this.playerController.isScrubbing()) {
                    e.preventDefault();
                    this.playerController.confirmScrub();
                    return;
                }
            }

            if (code === 65376) {
                if (document.activeElement && document.activeElement.tagName === "INPUT") {
                    e.preventDefault();
                    document.activeElement.blur();
                    this.focus.move("down");
                }
                return;
            }

            if (code === 65385) {
                if (document.activeElement && document.activeElement.tagName === "INPUT") {
                    e.preventDefault();
                    document.activeElement.blur();
                }
                return;
            }

            const isInput = document.activeElement && document.activeElement.tagName === "INPUT";
            if (!isInput && ((code >= 48 && code <= 57) || /^[0-9]$/.test(key))) {
                const digit = /^[0-9]$/.test(key) ? key : String(code - 48);
                if (this.currentView === "player" && this.playerController) {
                    e.preventDefault();
                    this.playerController.onRemoteKey(`digit:${digit}`);
                    return;
                }
                if (this.currentView === "live" && typeof this.onLiveDigit === "function") {
                    e.preventDefault();
                    this.onLiveDigit(digit);
                    return;
                }
            }

            if (key === "ArrowLeft") {
                if (isInput) return;
                e.preventDefault();
                this.focus.move("left");
            } else if (key === "ArrowRight") {
                if (isInput) return;
                e.preventDefault();
                this.focus.move("right");
            } else if (key === "ArrowUp") {
                if (isInput) document.activeElement.blur();
                e.preventDefault();
                this.focus.move("up");
            } else if (key === "ArrowDown") {
                if (isInput) document.activeElement.blur();
                e.preventDefault();
                this.focus.move("down");
            } else if (key === "Enter" || code === 13) {
                if (isInput) {
                    e.preventDefault();
                    document.activeElement.blur();
                    this.focus.move("down");
                    return;
                }
                e.preventDefault();
                this.focus.activate();
            }
        });

        document.addEventListener("visibilitychange", () => {
            if (this.currentView !== "player" && this.currentView !== "live") return;
            if (document.hidden) {
                this.player.suspend();
            } else {
                this.player.restore();
            }
        });
    }

    async _bootSequence() {
        const settings = getSettings();
        const target = getDefaultProfile();
        if (settings.autoLoadLast && target) {
            try {
                const cached = await this.store.loadCached(target);
                if (cached) {
                    setActiveProfileId(target.id);
                    this.store.config = target;
                    this.navigate("home");
                    const openedId = target.id;
                    const bgStore = new PlaylistStore();
                    bgStore
                        .loadFromConfig(target)
                        .then((fresh) => {
                            recordProfileStatus(openedId, {
                                ok: true,
                                counts: {
                                    channels: fresh.channels.length,
                                    movies: fresh.movies.length,
                                    series: fresh.series.length
                                }
                            });
                            if (getActiveProfileId() !== openedId) return;
                            this.store.data = fresh;
                            this.store.config = target;
                            if (this.currentView === "home") this.navigate("home");
                        })
                        .catch((err) => {
                            recordProfileStatus(openedId, { ok: false, error: err });
                        });
                    return;
                }
                await this.store.loadFromConfig(target);
                setActiveProfileId(target.id);
                this.store.config = target;
                recordProfileStatus(target.id, {
                    ok: true,
                    counts: {
                        channels: this.store.data.channels.length,
                        movies: this.store.data.movies.length,
                        series: this.store.data.series.length
                    }
                });
                this.navigate("home");
                return;
            } catch (err) {
                if (target.id) {
                    recordProfileStatus(target.id, { ok: false, error: err });
                }
                this.clearActiveStore();
            }
        }
        this.navigate("welcome");
    }

    async start() {
        applyTheme(getSettings().theme);
        applyDocumentDirection();
        registerTizenKeys();
        this.bindEvents();

        // Guard against Samsung prelaunch firing network requests while hidden
        if (document.visibilityState === "hidden") {
            const onVisible = () => {
                if (!document.hidden) {
                    document.removeEventListener("visibilitychange", onVisible);
                    this._bootSequence();
                }
            };
            document.addEventListener("visibilitychange", onVisible);
            return;
        }

        await this._bootSequence();
    }
}

window.addEventListener("DOMContentLoaded", () => {
    const app = new App();
    app.start();
});
