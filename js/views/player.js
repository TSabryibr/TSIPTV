import { getCatalogPreferences, isItemHidden } from "../api/catalog-preferences.js";
import { getActiveProfileId, getRecentChannelIds, isCategoryLocked, recordRecentChannel, saveResumeProgress } from "../api/playlist-store.js";
import { getXmltvNowNext, loadXmltvEpg } from "../api/xmltv.js";
import {
    DISPLAY_MODES,
    OSD_TIMEOUTS,
    QUALITY_MODES,
    SEEK_STEPS,
    SUBTITLE_BACKGROUNDS,
    SUBTITLE_POSITIONS,
    SUBTITLE_SIZES,
    getSettings,
    updateSettings
} from "../api/settings-store.js";
import { buildCatchupStreamUrl, loadXtreamShortEpg } from "../api/xtream.js";
import { t } from "../i18n.js";
import {
    formatClock,
    formatDelta,
    formatRemaining,
    nextScrubTarget,
    parseTrackLabel
} from "../player/player-helpers.js";
import { escapeHtml } from "../utils/html.js";

function displayModeLabel(mode) {
    if (mode === "PLAYER_DISPLAY_MODE_FULL_SCREEN") return t("displayFill");
    if (mode === "PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO") return t("displayAuto");
    return t("displayFit");
}

function qualityLabel(q) {
    if (q === "highest") return t("qualityHighest");
    if (q === "dataSaver") return t("qualityDataSaver");
    return t("qualityAuto");
}

function subSizeLabel(s) {
    if (s === "small") return t("sizeSmall");
    if (s === "large") return t("sizeLarge");
    return t("sizeMedium");
}

function subBgLabel(b) {
    return b === "transparent" ? t("bgTransparent") : t("bgDark");
}

function subPosLabel(p) {
    return p === "raised" ? t("posRaised") : t("posBottom");
}

export function renderPlayerView(container, ctx, media) {
    document.body.classList.add("player-active");

    let currentMedia = { ...media };
    let osdVisible = true;
    let osdTimer = null;
    let isBuffering = true;
    let bufferingPercent = null;
    let isSeeking = false;
    let errorMessage = "";
    let currentTimeMs = media.startPositionMs || 0;
    let durationMs = 0;
    let activeAudioIndex = null;
    let activeSubtitleIndex = null;
    let subtitlesDisabled = !getSettings().subtitlesEnabled;
    let fallbackStep = 0;
    let reconnectCount = 0;
    let reconnectTimer = null;
    let subtitleTimer = null;
    let subtitleText = "";
    let digitBuffer = "";
    let digitTimer = null;
    let epgDrawerOpen = false;
    let epgListings = [];
    let epgLoading = false;
    let liveNowNext = null;
    let settingsDrawerEl = null;
    let scrub = null;
    let scrubIdleTimer = null;
    let liveJumpNoticeShown = false;
    let sleepMinutes = 0;
    let sleepTimer = null;
    let sleepWarnTimer = null;

    let saveInterval = null;

    const clearSleepTimers = () => {
        if (sleepTimer) {
            clearTimeout(sleepTimer);
            sleepTimer = null;
        }
        if (sleepWarnTimer) {
            clearTimeout(sleepWarnTimer);
            sleepWarnTimer = null;
        }
    };

    const setSleepTimer = (mins) => {
        clearSleepTimers();
        sleepMinutes = mins;
        if (mins > 0) {
            const totalMs = mins * 60 * 1000;
            if (totalMs > 30000) {
                sleepWarnTimer = setTimeout(() => {
                    ctx.showToast(t("sleepWarning"));
                }, totalMs - 30000);
            }
            sleepTimer = setTimeout(() => {
                sleepMinutes = 0;
                exitPlayer();
            }, totalMs);
        }
    };

    const persistProgress = () => {
        if (currentMedia.type === "live") return;
        if (currentTimeMs > 5000) {
            try {
                saveResumeProgress(currentMedia.id, {
                    type: currentMedia.type,
                    title: currentMedia.title,
                    poster: currentMedia.poster,
                    categoryId: currentMedia.categoryId || null,
                    seriesId: currentMedia.seriesId || null,
                    season: currentMedia.season || null,
                    episodeNum: currentMedia.episodeNum || null,
                    positionMs: currentTimeMs,
                    durationMs
                });
            } catch {
                // Storage quota errors must never break playback or exit
            }
        }
    };

    const clearScrubTimers = () => {
        if (scrubIdleTimer) {
            clearTimeout(scrubIdleTimer);
            scrubIdleTimer = null;
        }
    };

    const showOsd = (expectedState = null) => {
        const wasHidden = !osdVisible;
        osdVisible = true;
        const screen = container.querySelector(".player-screen");
        if (screen) screen.classList.remove("osd-hidden");
        if (wasHidden) {
            const preferred =
                currentMedia.type !== "live" && durationMs > 0
                    ? container.querySelector("#seek-bar") || container.querySelector("#btn-play-pause")
                    : container.querySelector("#btn-play-pause");
            if (preferred) ctx.focus.setFocus(preferred);
            else ctx.focus.focusFirst(container);
        }
        if (osdTimer) clearTimeout(osdTimer);
        if (scrub || settingsDrawerEl || epgDrawerOpen) return;

        const osdSec = Number(getSettings().osdTimeoutSec);
        const st = expectedState || ctx.player.getPlaybackState();
        if (osdSec === 0 && st === "PAUSED") return;
        const timeoutMs = (osdSec > 0 ? osdSec : 5) * 1000;
        osdTimer = setTimeout(() => {
            if (!errorMessage && !scrub && !settingsDrawerEl && !epgDrawerOpen) {
                osdVisible = false;
                const sc = container.querySelector(".player-screen");
                if (sc) sc.classList.add("osd-hidden");
            }
        }, timeoutMs);
    };

    const hasNextEpisode = () =>
        currentMedia.type === "episode" &&
        Array.isArray(currentMedia.episodeList) &&
        currentMedia.episodeIndex + 1 < currentMedia.episodeList.length;

    const playNextEpisode = () => {
        if (!hasNextEpisode()) return false;
        persistProgress();
        const nextIdx = currentMedia.episodeIndex + 1;
        const nextEp = currentMedia.episodeList[nextIdx];
        currentMedia = {
            ...currentMedia,
            id: nextEp.id,
            title: nextEp.title,
            poster: nextEp.poster,
            streamUrl: nextEp.streamUrl,
            seriesId: nextEp.seriesId || currentMedia.seriesId || null,
            season: nextEp.season || null,
            episodeNum: nextEp.episodeNum || null,
            startPositionMs: 0,
            episodeIndex: nextIdx
        };
        currentTimeMs = 0;
        durationMs = 0;
        fallbackStep = 0;
        reconnectCount = 0;
        scrub = null;
        clearScrubTimers();
        ctx.showToast(t("upNext", { title: nextEp.title }));
        startPlayback();
        return true;
    };

    const getUnlockedVisibleChannels = () => {
        if (!Array.isArray(currentMedia.channelList)) return [];
        const profileId = (ctx.store.config && ctx.store.config.id) || getActiveProfileId();
        const prefs = getCatalogPreferences(null, profileId);
        return currentMedia.channelList.filter(
            (ch) => !isCategoryLocked(ch.categoryId) && !isItemHidden("live", ch.id, ch.categoryId, prefs, ctx.store.config)
        );
    };

    const switchLiveChannel = (delta) => {
        if (currentMedia.type !== "live" || !Array.isArray(currentMedia.channelList)) return;
        const list = getUnlockedVisibleChannels();
        if (list.length === 0) return;
        const curPos = Math.max(0, list.findIndex((ch) => ch.id === currentMedia.id));
        const nextIdx = (curPos + delta + list.length) % list.length;
        const nextCh = list[nextIdx];
        currentMedia = {
            ...currentMedia,
            id: nextCh.id,
            streamId: nextCh.streamId,
            tvArchive: nextCh.tvArchive,
            tvgId: nextCh.tvgId,
            title: nextCh.name,
            poster: nextCh.logo,
            streamUrl: nextCh.streamUrl,
            fallbackUrl: nextCh.fallbackUrl,
            fallbackUrl2: nextCh.fallbackUrl2,
            channelIndex: numOrIdx(nextIdx)
        };
        fallbackStep = 0;
        reconnectCount = 0;
        epgDrawerOpen = false;
        epgListings = [];
        liveNowNext = null;
        startPlayback();
    };

    function numOrIdx(n) {
        return n;
    }

    const jumpToChannelNumber = (num) => {
        if (currentMedia.type !== "live" || !Array.isArray(currentMedia.channelList)) return;
        const list = getUnlockedVisibleChannels();
        if (num < 1 || num > list.length) return;
        const nextCh = list[num - 1];
        currentMedia = {
            ...currentMedia,
            id: nextCh.id,
            streamId: nextCh.streamId,
            tvArchive: nextCh.tvArchive,
            tvgId: nextCh.tvgId,
            title: nextCh.name,
            poster: nextCh.logo,
            streamUrl: nextCh.streamUrl,
            fallbackUrl: nextCh.fallbackUrl,
            fallbackUrl2: nextCh.fallbackUrl2,
            channelIndex: num - 1
        };
        fallbackStep = 0;
        reconnectCount = 0;
        epgDrawerOpen = false;
        epgListings = [];
        liveNowNext = null;
        startPlayback();
    };

    const handleDigit = (digit) => {
        if (currentMedia.type !== "live") return;
        digitBuffer = (digitBuffer + digit).slice(0, 4);
        const digitEl = container.querySelector("#player-digit-osd");
        if (digitEl) {
            digitEl.textContent = `CH ${digitBuffer}`;
            digitEl.style.display = "block";
        }
        if (digitTimer) clearTimeout(digitTimer);
        digitTimer = setTimeout(() => {
            const num = Number(digitBuffer);
            digitBuffer = "";
            if (digitEl) digitEl.style.display = "none";
            jumpToChannelNumber(num);
        }, 1400);
    };

    const cancelScrub = (showNotice = false) => {
        if (!scrub) return;
        scrub = null;
        clearScrubTimers();
        updateSeekUi();
        if (showNotice) ctx.showToast(t("scrubCancelled"));
        showOsd();
    };

    const confirmScrub = () => {
        if (!scrub || isSeeking) return;
        const target = scrub.targetMs;
        scrub = null;
        clearScrubTimers();
        isSeeking = true;
        isBuffering = true;
        bufferingPercent = null;
        updateStatusOverlay(t("seeking"));
        updateSeekUi();

        const ok = ctx.player.seekTo(target, {
            onSuccess: (actualMs) => {
                isSeeking = false;
                isBuffering = false;
                currentTimeMs = actualMs;
                updateStatusOverlay();
                updateSeekUi();
                persistProgress();
                showOsd();
            },
            onError: () => {
                isSeeking = false;
                isBuffering = false;
                const actualNow = ctx.player.getCurrentTime();
                if (Number.isFinite(actualNow) && actualNow >= 0) {
                    currentTimeMs = actualNow;
                }
                updateStatusOverlay();
                updateSeekUi();
                ctx.showToast(t("seekFailed"));
                showOsd();
            }
        });
        if (!ok) {
            isSeeking = false;
            isBuffering = false;
            updateStatusOverlay();
            updateSeekUi();
        }
    };

    const handleScrubDpad = (direction, { repeat = false } = {}) => {
        if (currentMedia.type === "live" || durationMs <= 0) return false;
        const nowMs = Date.now();
        if (!scrub) {
            scrub = {
                startMs: currentTimeMs,
                targetMs: currentTimeMs,
                repeatCount: 0,
                lastDirection: null,
                lastMoveAt: 0
            };
        }
        scrub = nextScrubTarget(scrub, direction, { durationMs, nowMs, repeat });
        if (osdTimer) clearTimeout(osdTimer);
        clearScrubTimers();
        scrubIdleTimer = setTimeout(() => {
            cancelScrub(true);
        }, 8000);
        updateSeekUi();
        return true;
    };

    const performImmediateJump = (deltaMs) => {
        if (currentMedia.type === "live" || durationMs <= 0) {
            if (currentMedia.type === "live" && !liveJumpNoticeShown) {
                liveJumpNoticeShown = true;
                ctx.showToast(t("notAvailableLive"));
            }
            return;
        }
        if (isSeeking) return;
        cancelScrub(false);
        isSeeking = true;
        ctx.player.seekBy(deltaMs, {
            onSuccess: (actualMs) => {
                isSeeking = false;
                currentTimeMs = actualMs;
                updateSeekUi();
                persistProgress();
                showOsd();
            },
            onError: () => {
                isSeeking = false;
                isBuffering = false;
                const actualNow = ctx.player.getCurrentTime();
                if (Number.isFinite(actualNow) && actualNow >= 0) {
                    currentTimeMs = actualNow;
                }
                updateStatusOverlay();
                updateSeekUi();
                ctx.showToast(t("seekFailed"));
                showOsd();
            }
        });
    };

    const fetchActiveChannelEpg = async (limit = 20) => {
        const cfg = ctx.store.config;
        const profileId = (cfg && cfg.id) || getActiveProfileId();
        const extUrl = (cfg && cfg.epgUrl) || ctx.store.data.epgUrl || "";
        if (cfg && cfg.epgEnabled !== false && extUrl && (cfg.type !== "xtream" || !currentMedia.streamId || cfg.epgUrl)) {
            const mapRes = await loadXmltvEpg(extUrl, fetch, 20000, profileId);
            const offsetHrs = cfg.epgOffsetHours !== undefined ? cfg.epgOffsetHours : null;
            const res = getXmltvNowNext(
                mapRes,
                { tvgId: currentMedia.tvgId, name: currentMedia.title },
                Math.floor(Date.now() / 1000),
                offsetHrs
            );
            if (res.now || res.next || (res.listings && res.listings.length > 0)) return res;
        }
        if (cfg && cfg.type === "xtream" && currentMedia.streamId) {
            return loadXtreamShortEpg(cfg, currentMedia.streamId, limit);
        }
        return { now: null, next: null, listings: [] };
    };

    const openEpgGuide = async () => {
        if (currentMedia.type !== "live") return;
        epgDrawerOpen = !epgDrawerOpen;
        if (!epgDrawerOpen) {
            render();
            return;
        }
        epgLoading = true;
        render();
        try {
            const res = await fetchActiveChannelEpg(20);
            epgListings = res.listings || [];
        } catch {
            epgListings = [];
        }
        epgLoading = false;
        render();
    };

    const applySubtitleStyles = () => {
        const subEl = container.querySelector("#player-subtitle");
        if (!subEl) return;
        const s = getSettings();
        subEl.className = `player-subtitle-overlay sub-${s.subtitleSize} sub-bg-${s.subtitleBackground} sub-pos-${s.subtitlePosition}`;
    };

    const syncActiveTracksFromAdapter = () => {
        const streamInfo = ctx.player.getCurrentStreamInfo();
        for (const item of streamInfo) {
            if (item && item.type === "AUDIO" && item.index !== undefined) {
                activeAudioIndex = item.index;
            }
            if (item && item.type === "TEXT" && item.index !== undefined) {
                activeSubtitleIndex = item.index;
            }
        }
    };

    const closeSettingsDrawer = () => {
        if (!settingsDrawerEl) return;
        settingsDrawerEl.remove();
        settingsDrawerEl = null;
        ctx.focus.popScope();
        showOsd();
    };

    const openSettingsDrawer = () => {
        if (settingsDrawerEl) {
            closeSettingsDrawer();
            return;
        }
        if (osdTimer) clearTimeout(osdTimer);
        syncActiveTracksFromAdapter();

        const backdrop = document.createElement("div");
        backdrop.className = "modal-backdrop";
        backdrop.style.justifyContent = "flex-end";
        backdrop.style.alignItems = "stretch";
        backdrop.style.padding = "32px 48px";
        backdrop.style.background = "rgba(5, 7, 11, 0.45)";
        backdrop.setAttribute("data-focus-scope", "true");
        settingsDrawerEl = backdrop;

        backdrop._onCancel = () => {
            settingsDrawerEl = null;
            showOsd();
        };

        function renderDrawer(focusSelector = null) {
            const s = getSettings();
            const audioTracks = ctx.player.getTracks("AUDIO");
            const textTracks = ctx.player.getTracks("TEXT");
            const videoSize = ctx.player.getVideoSize();

            backdrop.innerHTML = `
                <div id="player-settings-drawer" class="panel" style="width:620px;max-height:100%;overflow-y:auto;padding:28px;gap:18px;background:rgba(11,13,18,0.96);">
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                        <h2 style="font-size:28px;font-weight:700;">${escapeHtml(t("playbackSettings"))}</h2>
                        <button id="btn-pset-close" class="btn btn-secondary btn-sm" data-focusable data-autofocus="true">${escapeHtml(t("close"))}</button>
                    </div>

                    <div style="font-size:18px;color:var(--accent);font-weight:700;">${escapeHtml(t("sectionPicture"))}</div>
                    <button id="btn-pset-aspect" class="channel-row" style="justify-content:space-between;" data-focusable>
                        <span>${escapeHtml(t("displayMode"))}</span>
                        <span class="brand-badge">${escapeHtml(displayModeLabel(ctx.player.getDisplayMode()))}</span>
                    </button>

                    <div style="font-size:18px;color:var(--accent);font-weight:700;">${escapeHtml(t("sectionAudio"))}</div>
                    ${
                        audioTracks.length === 0
                            ? `<div class="channel-row" style="opacity:0.55;"><span>${escapeHtml(t("noExtraAudio"))}</span></div>`
                            : audioTracks
                                  .map((tr, idx) => {
                                      const isSelected = activeAudioIndex === tr.index || (activeAudioIndex === null && idx === 0);
                                      return `
                                    <button class="channel-row" style="justify-content:space-between;" data-paudio="${tr.index}" data-focusable>
                                        <span>${escapeHtml(parseTrackLabel(tr, idx, t("audioTrack")))}</span>
                                        ${isSelected ? `<span class="brand-badge">✓</span>` : ""}
                                    </button>
                                `;
                                  })
                                  .join("")
                    }

                    <div style="font-size:18px;color:var(--accent);font-weight:700;">${escapeHtml(t("sectionSubtitles"))}</div>
                    <button id="btn-psub-off" class="channel-row" style="justify-content:space-between;" data-focusable>
                        <span>${escapeHtml(t("subtitlesOff"))}</span>
                        ${subtitlesDisabled || textTracks.length === 0 ? `<span class="brand-badge">✓</span>` : ""}
                    </button>
                    ${textTracks
                        .map((tr, idx) => {
                            const isSelected = !subtitlesDisabled && (activeSubtitleIndex === tr.index || (activeSubtitleIndex === null && idx === 0));
                            return `
                            <button class="channel-row" style="justify-content:space-between;" data-psub="${tr.index}" data-focusable>
                                <span>${escapeHtml(parseTrackLabel(tr, idx, t("subtitles")))}</span>
                                ${isSelected ? `<span class="brand-badge">✓</span>` : ""}
                            </button>
                        `;
                        })
                        .join("")}
                    <button id="btn-psub-size" class="channel-row" style="justify-content:space-between;" data-focusable>
                        <span>${escapeHtml(t("subtitleSize"))}</span>
                        <span class="brand-badge">${escapeHtml(subSizeLabel(s.subtitleSize))}</span>
                    </button>
                    <button id="btn-psub-bg" class="channel-row" style="justify-content:space-between;" data-focusable>
                        <span>${escapeHtml(t("subtitleBg"))}</span>
                        <span class="brand-badge">${escapeHtml(subBgLabel(s.subtitleBackground))}</span>
                    </button>
                    <button id="btn-psub-pos" class="channel-row" style="justify-content:space-between;" data-focusable>
                        <span>${escapeHtml(t("subtitlePos"))}</span>
                        <span class="brand-badge">${escapeHtml(subPosLabel(s.subtitlePosition))}</span>
                    </button>

                    <div style="font-size:18px;color:var(--accent);font-weight:700;">${escapeHtml(t("sectionQuality"))}</div>
                    <button id="btn-pquality" class="channel-row" style="justify-content:space-between;" data-focusable>
                        <span>${escapeHtml(t("sectionQuality"))}</span>
                        <span class="brand-badge">${escapeHtml(qualityLabel(s.qualityMode))}</span>
                    </button>

                    <div style="font-size:18px;color:var(--accent);font-weight:700;">${escapeHtml(t("sectionPlayback"))}</div>
                    <button id="btn-pseek-step" class="channel-row" style="justify-content:space-between;" data-focusable>
                        <span>${escapeHtml(t("seekStep"))}</span>
                        <span class="brand-badge">${escapeHtml(`${s.seekStepSec}s`)}</span>
                    </button>
                    <button id="btn-posd-timeout" class="channel-row" style="justify-content:space-between;" data-focusable>
                        <span>${escapeHtml(t("osdTimeout"))}</span>
                        <span class="brand-badge">${escapeHtml(s.osdTimeoutSec === 0 ? t("osdWhilePaused") : `${s.osdTimeoutSec}s`)}</span>
                    </button>
                    <button id="btn-pautoplay" class="channel-row" style="justify-content:space-between;" data-focusable>
                        <span>${escapeHtml(t("autoPlayNext"))}</span>
                        <span class="brand-badge">${escapeHtml(s.autoPlayNextEpisode ? t("enabled") : t("disabled"))}</span>
                    </button>

                    <button id="btn-psleep" class="channel-row" style="justify-content:space-between;" data-focusable>
                        <span>${escapeHtml(t("sleepTimer"))}</span>
                        <span class="brand-badge">${escapeHtml(sleepMinutes > 0 ? t("sleepMinutes", { n: sleepMinutes }) : t("sleepOff"))}</span>
                    </button>

                    ${
                        videoSize
                            ? `<div style="font-size:17px;color:var(--text-secondary);padding-top:6px;">${escapeHtml(t("resolutionLabel"))}: ${videoSize.width}×${videoSize.height}</div>`
                            : ""
                    }
                </div>
            `;

            backdrop.querySelector("#btn-pset-close").addEventListener("click", closeSettingsDrawer);

            backdrop.querySelector("#btn-pset-aspect").addEventListener("click", () => {
                const res = ctx.player.cycleDisplayMode();
                const aspectBtn = container.querySelector("#btn-aspect");
                if (aspectBtn) aspectBtn.textContent = `${t("aspectRatio")}: ${displayModeLabel(res.mode)}`;
                if (!res.saved) ctx.showToast(t("storageFull"));
                renderDrawer("#btn-pset-aspect");
            });

            backdrop.querySelectorAll("[data-paudio]").forEach((btn) => {
                btn.addEventListener("click", () => {
                    const idx = Number(btn.dataset.paudio);
                    if (ctx.player.selectTrack("AUDIO", idx)) {
                        activeAudioIndex = idx;
                    }
                    renderDrawer(`[data-paudio="${idx}"]`);
                });
            });

            backdrop.querySelector("#btn-psub-off").addEventListener("click", () => {
                subtitlesDisabled = true;
                subtitleText = "";
                const subInner = container.querySelector("#player-subtitle-inner");
                if (subInner) subInner.textContent = "";
                ctx.player.selectTrack("TEXT", -1);
                try {
                    updateSettings({ subtitlesEnabled: false });
                } catch {
                    ctx.showToast(t("storageFull"));
                }
                renderDrawer("#btn-psub-off");
            });

            backdrop.querySelectorAll("[data-psub]").forEach((btn) => {
                btn.addEventListener("click", () => {
                    const idx = Number(btn.dataset.psub);
                    subtitlesDisabled = false;
                    if (ctx.player.selectTrack("TEXT", idx)) {
                        activeSubtitleIndex = idx;
                    }
                    try {
                        updateSettings({ subtitlesEnabled: true });
                    } catch {
                        ctx.showToast(t("storageFull"));
                    }
                    renderDrawer(`[data-psub="${idx}"]`);
                });
            });

            const saveSettingAndRefresh = (patch, sel) => {
                try {
                    updateSettings(patch);
                    applySubtitleStyles();
                } catch {
                    ctx.showToast(t("storageFull"));
                }
                renderDrawer(sel);
            };

            backdrop.querySelector("#btn-psub-size").addEventListener("click", () => {
                const next = SUBTITLE_SIZES[(SUBTITLE_SIZES.indexOf(s.subtitleSize) + 1) % SUBTITLE_SIZES.length];
                saveSettingAndRefresh({ subtitleSize: next }, "#btn-psub-size");
            });
            backdrop.querySelector("#btn-psub-bg").addEventListener("click", () => {
                const next = SUBTITLE_BACKGROUNDS[(SUBTITLE_BACKGROUNDS.indexOf(s.subtitleBackground) + 1) % SUBTITLE_BACKGROUNDS.length];
                saveSettingAndRefresh({ subtitleBackground: next }, "#btn-psub-bg");
            });
            backdrop.querySelector("#btn-psub-pos").addEventListener("click", () => {
                const next = SUBTITLE_POSITIONS[(SUBTITLE_POSITIONS.indexOf(s.subtitlePosition) + 1) % SUBTITLE_POSITIONS.length];
                saveSettingAndRefresh({ subtitlePosition: next }, "#btn-psub-pos");
            });
            backdrop.querySelector("#btn-pquality").addEventListener("click", () => {
                const next = QUALITY_MODES[(QUALITY_MODES.indexOf(s.qualityMode) + 1) % QUALITY_MODES.length];
                try {
                    updateSettings({ qualityMode: next });
                } catch {
                    ctx.showToast(t("storageFull"));
                }
                if (/\.m3u8(\?|$)/i.test(currentMedia.streamUrl || "")) {
                    currentMedia.startPositionMs = currentMedia.type === "live" ? 0 : currentTimeMs;
                    closeSettingsDrawer();
                    startPlayback();
                    return;
                }
                renderDrawer("#btn-pquality");
            });
            backdrop.querySelector("#btn-pseek-step").addEventListener("click", () => {
                const next = SEEK_STEPS[(SEEK_STEPS.indexOf(Number(s.seekStepSec)) + 1) % SEEK_STEPS.length];
                saveSettingAndRefresh({ seekStepSec: next }, "#btn-pseek-step");
                const rw = container.querySelector("#btn-rw");
                const ff = container.querySelector("#btn-ff");
                if (rw) rw.textContent = `⏪ -${next}s`;
                if (ff) ff.textContent = `+${next}s ⏩`;
            });
            backdrop.querySelector("#btn-posd-timeout").addEventListener("click", () => {
                const next = OSD_TIMEOUTS[(OSD_TIMEOUTS.indexOf(Number(s.osdTimeoutSec)) + 1) % OSD_TIMEOUTS.length];
                saveSettingAndRefresh({ osdTimeoutSec: next }, "#btn-posd-timeout");
            });
            backdrop.querySelector("#btn-pautoplay").addEventListener("click", () => {
                saveSettingAndRefresh({ autoPlayNextEpisode: !s.autoPlayNextEpisode }, "#btn-pautoplay");
            });
            backdrop.querySelector("#btn-psleep").addEventListener("click", () => {
                const opts = [0, 15, 30, 60, 90];
                const next = opts[(opts.indexOf(sleepMinutes) + 1) % opts.length];
                setSleepTimer(next);
                renderDrawer("#btn-psleep");
            });

            const focusEl = focusSelector ? backdrop.querySelector(focusSelector) : null;
            if (focusEl) ctx.focus.setFocus(focusEl);
            else ctx.focus.focusFirst(backdrop);
        }

        document.body.appendChild(backdrop);
        ctx.focus.pushScope(backdrop);
        renderDrawer();
    };

    const startPlayback = () => {
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
        }
        errorMessage = "";
        subtitleText = "";
        bufferingPercent = null;
        isSeeking = false;
        scrub = null;
        clearScrubTimers();
        activeAudioIndex = null;
        activeSubtitleIndex = null;
        isBuffering = true;
        if (currentMedia.type === "live" && currentMedia.id) {
            try {
                recordRecentChannel(currentMedia.id);
            } catch {
                // Ignore storage quota errors
            }
        }
        render();
        showOsd();

        ctx.player.setCallbacks({
            onBuffering: (buffering) => {
                isBuffering = buffering;
                if (!buffering) bufferingPercent = null;
                updateStatusOverlay();
            },
            onBufferingProgress: (percent) => {
                bufferingPercent = Number.isFinite(Number(percent)) ? Number(percent) : null;
                if (isBuffering) updateStatusOverlay();
            },
            onReady: (dur) => {
                isBuffering = false;
                bufferingPercent = null;
                reconnectCount = 0;
                durationMs = dur || 0;
                if (subtitlesDisabled) {
                    ctx.player.selectTrack("TEXT", -1);
                }
                syncActiveTracksFromAdapter();
                updateStatusOverlay();
                updateSeekUi();
            },
            onTimeUpdate: (cur, dur) => {
                if (isBuffering) {
                    isBuffering = false;
                    bufferingPercent = null;
                    updateStatusOverlay();
                }
                reconnectCount = 0;
                currentTimeMs = cur || 0;
                durationMs = dur || durationMs;
                updateSeekUi();
            },
            onSubtitle: (text, durMs) => {
                if (subtitlesDisabled) return;
                subtitleText = String(text || "").replace(/<[^>]+>/g, "").trim();
                const subInner = container.querySelector("#player-subtitle-inner");
                if (subInner) subInner.textContent = subtitleText;
                if (subtitleTimer) clearTimeout(subtitleTimer);
                if (subtitleText && durMs > 0) {
                    subtitleTimer = setTimeout(() => {
                        subtitleText = "";
                        const el = container.querySelector("#player-subtitle-inner");
                        if (el) el.textContent = "";
                    }, durMs);
                }
            },
            onEnded: () => {
                if (currentMedia.type !== "live") {
                    if (getSettings().autoPlayNextEpisode && playNextEpisode()) return;
                    if (!hasNextEpisode()) exitPlayer();
                    else showOsd();
                }
            },
            onError: (msg) => {
                const resumePos = currentMedia.type === "live" ? 0 : currentTimeMs;
                if (fallbackStep === 0 && currentMedia.fallbackUrl) {
                    fallbackStep = 1;
                    ctx.player.openAndPlay(currentMedia.fallbackUrl, resumePos);
                    return;
                }
                if (fallbackStep <= 1 && currentMedia.fallbackUrl2) {
                    fallbackStep = 2;
                    ctx.player.openAndPlay(currentMedia.fallbackUrl2, resumePos);
                    return;
                }
                if (reconnectCount < 2) {
                    reconnectCount += 1;
                    fallbackStep = 0;
                    isBuffering = true;
                    bufferingPercent = null;
                    const el = container.querySelector("#player-status");
                    if (el) {
                        el.style.display = "block";
                        el.innerHTML = `<div style="font-size:26px;font-weight:700;">${escapeHtml(t("reconnecting", { n: reconnectCount }))}</div>`;
                    }
                    reconnectTimer = setTimeout(() => {
                        ctx.player.openAndPlay(currentMedia.streamUrl, currentMedia.type === "live" ? 0 : currentTimeMs);
                    }, 2000);
                    return;
                }
                isBuffering = false;
                bufferingPercent = null;
                errorMessage = msg || t("unableToPlay");
                render();
            }
        });

        ctx.player.openAndPlay(currentMedia.streamUrl, currentMedia.startPositionMs || 0);

        if (currentMedia.type === "live") {
            const targetId = currentMedia.id;
            fetchActiveChannelEpg(4)
                .then((res) => {
                    if (currentMedia.id !== targetId) return;
                    liveNowNext = res;
                    const bar = container.querySelector("#player-osd-epg");
                    if (bar && res && (res.now || res.next)) {
                        bar.innerHTML = [
                            res.now ? `<span class="epg-tag">${escapeHtml(t("nowPlaying"))}</span> <span>${escapeHtml(res.now.title)}</span>` : "",
                            res.next ? `<span class="epg-tag" style="margin-inline-start:12px;">${escapeHtml(t("nextUp"))}</span> <span style="color:var(--text-secondary);">${escapeHtml(res.next.title)}</span>` : ""
                        ]
                            .filter(Boolean)
                            .join(" ");
                    }
                })
                .catch(() => {});
        }
    };

    const exitPlayer = () => {
        if (saveInterval) {
            clearInterval(saveInterval);
            saveInterval = null;
        }
        if (reconnectTimer) clearTimeout(reconnectTimer);
        if (subtitleTimer) clearTimeout(subtitleTimer);
        if (digitTimer) clearTimeout(digitTimer);
        clearSleepTimers();
        clearScrubTimers();
        if (settingsDrawerEl) {
            settingsDrawerEl.remove();
            settingsDrawerEl = null;
        }
        persistProgress();
        if (osdTimer) clearTimeout(osdTimer);
        ctx.player.close();
        document.body.classList.remove("player-active");
        ctx.navigateBackFromPlayer();
    };

    function updateStatusOverlay(customText = null) {
        const el = container.querySelector("#player-status");
        if (!el) return;
        if (errorMessage) {
            el.style.display = "block";
            return;
        }
        if (customText || isBuffering) {
            el.style.display = "block";
            const msg =
                customText ||
                (bufferingPercent !== null && bufferingPercent >= 0 && bufferingPercent < 100
                    ? t("bufferingPercent", { p: bufferingPercent })
                    : t("buffering"));
            el.innerHTML = `<div style="font-size:26px;font-weight:700;">${escapeHtml(msg)}</div>`;
        } else {
            el.style.display = "none";
        }
    }

    function updateSeekUi() {
        const barEl = container.querySelector("#seek-bar");
        const curEl = container.querySelector("#seek-cur");
        const durEl = container.querySelector("#seek-dur");
        const remEl = container.querySelector("#seek-rem");
        const deltaEl = container.querySelector("#seek-delta");
        const fillEl = container.querySelector("#seek-fill");
        const thumbEl = container.querySelector("#seek-thumb");

        const displayMs = scrub ? scrub.targetMs : currentTimeMs;
        if (curEl) curEl.textContent = formatClock(displayMs);
        if (durEl) durEl.textContent = formatClock(durationMs);
        if (remEl) remEl.textContent = formatRemaining(displayMs, durationMs);

        if (deltaEl) {
            if (scrub) {
                deltaEl.textContent = formatDelta(scrub.targetMs - scrub.startMs);
                deltaEl.style.display = "inline-block";
            } else {
                deltaEl.style.display = "none";
            }
        }

        const pct = durationMs > 0 ? Math.min(100, Math.max(0, (displayMs / durationMs) * 100)) : 0;
        if (fillEl) fillEl.style.width = `${pct}%`;
        if (thumbEl) thumbEl.style.left = `${pct}%`;

        if (barEl) {
            barEl.classList.toggle("is-scrubbing", Boolean(scrub));
            barEl.classList.toggle("is-disabled", durationMs <= 0);
            barEl.setAttribute("aria-valuemax", String(Math.floor((durationMs || 0) / 1000)));
            barEl.setAttribute("aria-valuenow", String(Math.floor((displayMs || 0) / 1000)));
            barEl.setAttribute("aria-valuetext", `${formatClock(displayMs)} / ${formatClock(durationMs)}`);
        }
    }

    function render() {
        const isLive = currentMedia.type === "live";
        const s = getSettings();
        const recentChannels = isLive
            ? (() => {
                  const profileId = (ctx.store.config && ctx.store.config.id) || getActiveProfileId();
                  const prefs = getCatalogPreferences(null, profileId);
                  return getRecentChannelIds()
                      .filter((id) => id !== currentMedia.id)
                      .map((id) => ctx.store.data.channels.find((c) => c.id === id))
                      .filter((c) => c && !isCategoryLocked(c.categoryId) && !isItemHidden("live", c.id, c.categoryId, prefs, ctx.store.config))
                      .slice(0, 6);
              })()
            : [];
        container.innerHTML = `
            <div class="player-screen ${osdVisible ? "" : "osd-hidden"}">
                <div class="player-osd-top">
                    <div>
                        <div class="player-title">
                            ${escapeHtml(currentMedia.title)}
                            ${isLive ? `<span class="player-badge">LIVE</span>` : ""}
                        </div>
                        ${
                            isLive
                                ? `<div id="player-osd-epg" style="margin-top:8px;font-size:20px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">${
                                      liveNowNext && (liveNowNext.now || liveNowNext.next)
                                          ? [
                                                liveNowNext.now ? `<span class="epg-tag">${escapeHtml(t("nowPlaying"))}</span> <span>${escapeHtml(liveNowNext.now.title)}</span>` : "",
                                                liveNowNext.next ? `<span class="epg-tag" style="margin-inline-start:12px;">${escapeHtml(t("nextUp"))}</span> <span style="color:var(--text-secondary);">${escapeHtml(liveNowNext.next.title)}</span>` : ""
                                            ]
                                                .filter(Boolean)
                                                .join(" ")
                                          : ""
                                  }</div>`
                                : ""
                        }
                    </div>
                    <button id="btn-player-back" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("back"))}</button>
                </div>

                <div id="player-status" class="player-status-overlay" style="display:${isBuffering || errorMessage ? "block" : "none"};">
                    ${
                        errorMessage
                            ? `
                        <div style="font-size:28px;font-weight:700;color:#fecaca;margin-bottom:16px;">${escapeHtml(errorMessage)}</div>
                        <div style="display:flex;gap:16px;justify-content:center;">
                            <button id="btn-retry" class="btn btn-primary" data-focusable data-autofocus="true">${escapeHtml(t("retry"))}</button>
                            <button id="btn-err-back" class="btn btn-secondary" data-focusable>${escapeHtml(t("back"))}</button>
                        </div>
                    `
                            : `<div style="font-size:26px;font-weight:700;">${escapeHtml(t("buffering"))}</div>`
                    }
                </div>

                <div id="player-digit-osd" class="player-digit-osd" style="display:${digitBuffer ? "block" : "none"};">${digitBuffer ? `CH ${escapeHtml(digitBuffer)}` : ""}</div>
                <div id="player-subtitle" class="player-subtitle-overlay sub-${escapeHtml(s.subtitleSize)} sub-bg-${escapeHtml(s.subtitleBackground)} sub-pos-${escapeHtml(s.subtitlePosition)}"><span id="player-subtitle-inner" class="player-subtitle-inner">${escapeHtml(subtitleText)}</span></div>
                ${
                    epgDrawerOpen
                        ? `
                    <div id="player-epg-drawer" class="player-epg-drawer">
                        <div style="display:flex;justify-content:space-between;align-items:center;">
                            <h3 style="font-size:26px;font-weight:700;">${escapeHtml(t("epgGuide"))}</h3>
                            <button id="btn-close-epg" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("close"))}</button>
                        </div>
                        ${
                            epgLoading
                                ? `<div style="color:var(--text-secondary);">${escapeHtml(t("loadingInfo"))}</div>`
                                : epgListings.length === 0
                                  ? `<div style="color:var(--text-muted);">${escapeHtml(t("noEpg"))}</div>`
                                  : epgListings
                                        .map((item, idx) => {
                                            const canCatchup = Boolean(item.hasArchive && currentMedia.tvArchive && item.startTimestamp && item.stopTimestamp);
                                            return `
                                            <button class="channel-row" style="justify-content:space-between;text-align:left;" data-epg-idx="${idx}" data-focusable>
                                                <div style="display:flex;flex-direction:column;gap:4px;overflow:hidden;">
                                                    <span class="channel-name">${escapeHtml(item.title)}</span>
                                                    <small style="color:var(--text-muted);">${escapeHtml(item.start)} - ${escapeHtml(item.end)}</small>
                                                </div>
                                                ${canCatchup ? `<span class="epg-tag">${escapeHtml(t("catchupTag"))}</span>` : item.nowPlaying ? `<span class="epg-tag">${escapeHtml(t("nowPlaying"))}</span>` : ""}
                                            </button>
                                        `;
                                        })
                                        .join("")
                        }
                    </div>
                `
                        : ""
                }

                <div class="player-osd-bottom">
                    ${
                        !isLive
                            ? `
                        <div class="seek-row" dir="ltr">
                            <span id="seek-cur">${formatClock(currentTimeMs)}</span>
                            <button id="seek-bar" class="seek-bar-btn ${durationMs <= 0 ? "is-disabled" : ""}" data-focusable role="slider" aria-label="${escapeHtml(t("seekBarLabel"))}" aria-valuemin="0" aria-valuemax="${Math.floor((durationMs || 0) / 1000)}" aria-valuenow="${Math.floor((currentTimeMs || 0) / 1000)}">
                                <div class="seek-track">
                                    <div id="seek-fill" class="seek-fill"></div>
                                    <div id="seek-thumb" class="seek-thumb"></div>
                                </div>
                            </button>
                            <span id="seek-delta" class="seek-delta-badge" style="display:none;"></span>
                            <span id="seek-rem" style="color:var(--text-secondary);">${formatRemaining(currentTimeMs, durationMs)}</span>
                            <span id="seek-dur" style="color:var(--text-muted);">${formatClock(durationMs)}</span>
                        </div>
                    `
                            : ""
                    }
                    <div class="player-controls">
                        ${!isLive ? `<button id="btn-rw" class="btn btn-secondary" data-focusable>⏪ -${s.seekStepSec}s</button>` : ""}
                        <button id="btn-play-pause" class="btn btn-primary" data-focusable ${!errorMessage ? 'data-autofocus="true"' : ""}>${escapeHtml(t("playPause"))}</button>
                        ${!isLive ? `<button id="btn-ff" class="btn btn-secondary" data-focusable>+${s.seekStepSec}s ⏩</button>` : ""}
                        ${hasNextEpisode() ? `<button id="btn-next-ep" class="btn btn-secondary" data-focusable>${escapeHtml(t("nextEpisode"))}</button>` : ""}
                        ${isLive ? `<button id="btn-ch-prev" class="btn btn-secondary" data-focusable>${escapeHtml(t("prevChannel"))}</button>` : ""}
                        ${isLive ? `<button id="btn-ch-next" class="btn btn-secondary" data-focusable>${escapeHtml(t("nextChannel"))}</button>` : ""}
                        ${isLive ? `<button id="btn-epg-guide" class="btn btn-secondary" data-focusable>${escapeHtml(t("epgGuide"))}</button>` : ""}
                        <button id="btn-aspect" class="btn btn-secondary" data-focusable>${escapeHtml(`${t("aspectRatio")}: ${displayModeLabel(ctx.player.getDisplayMode())}`)}</button>
                        <button id="btn-player-settings" class="btn btn-secondary" data-focusable>⚙️ ${escapeHtml(t("playbackSettings"))}</button>
                    </div>
                    ${
                        recentChannels.length > 0
                            ? `
                        <div class="player-controls" style="flex-wrap:wrap;gap:12px;">
                            <span style="color:var(--text-secondary);font-size:18px;font-weight:600;">${escapeHtml(t("recentChannels"))}:</span>
                            ${recentChannels
                                .map(
                                    (rc, idx) => `
                                <button class="btn btn-secondary btn-sm" data-recent-idx="${idx}" data-focusable>${escapeHtml(rc.name)}</button>
                            `
                                )
                                .join("")}
                        </div>
                    `
                            : ""
                    }
                </div>
            </div>
        `;

        container.querySelector("#btn-player-back").addEventListener("click", exitPlayer);
        container.querySelector("#btn-play-pause").addEventListener("click", () => {
            const isPlayingNow = ctx.player.togglePlayPause();
            showOsd(isPlayingNow ? "PLAYING" : "PAUSED");
        });

        const seekBarEl = container.querySelector("#seek-bar");
        if (seekBarEl) {
            seekBarEl.addEventListener("click", () => {
                if (scrub) confirmScrub();
                else showOsd();
            });
        }

        const rwBtn = container.querySelector("#btn-rw");
        if (rwBtn) rwBtn.addEventListener("click", () => performImmediateJump(-(Number(getSettings().seekStepSec) || 15) * 1000));
        const ffBtn = container.querySelector("#btn-ff");
        if (ffBtn) ffBtn.addEventListener("click", () => performImmediateJump((Number(getSettings().seekStepSec) || 15) * 1000));
        const nextEpBtn = container.querySelector("#btn-next-ep");
        if (nextEpBtn) nextEpBtn.addEventListener("click", playNextEpisode);

        const prevBtn = container.querySelector("#btn-ch-prev");
        if (prevBtn) prevBtn.addEventListener("click", () => switchLiveChannel(-1));
        const nextBtn = container.querySelector("#btn-ch-next");
        if (nextBtn) nextBtn.addEventListener("click", () => switchLiveChannel(1));
        const epgBtn = container.querySelector("#btn-epg-guide");
        if (epgBtn) epgBtn.addEventListener("click", openEpgGuide);
        const closeEpgBtn = container.querySelector("#btn-close-epg");
        if (closeEpgBtn) closeEpgBtn.addEventListener("click", () => { epgDrawerOpen = false; render(); });

        container.querySelectorAll("[data-epg-idx]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const item = epgListings[Number(btn.dataset.epgIdx)];
                if (!item || !item.hasArchive || !currentMedia.tvArchive || !ctx.store.config) return;
                const catchupUrl = buildCatchupStreamUrl(
                    ctx.store.config,
                    currentMedia.streamId,
                    item.startTimestamp,
                    item.stopTimestamp
                );
                epgDrawerOpen = false;
                currentMedia = {
                    ...currentMedia,
                    type: "vod",
                    title: `${currentMedia.title} • ${item.title}`,
                    streamUrl: catchupUrl,
                    fallbackUrl: "",
                    fallbackUrl2: "",
                    startPositionMs: 0
                };
                fallbackStep = 0;
                reconnectCount = 0;
                startPlayback();
            });
        });

        container.querySelector("#btn-aspect").addEventListener("click", () => {
            showOsd();
            const res = ctx.player.cycleDisplayMode();
            const label = displayModeLabel(res.mode);
            container.querySelector("#btn-aspect").textContent = `${t("aspectRatio")}: ${label}`;
            if (!res.saved) ctx.showToast(t("storageFull"));
            else ctx.showToast(`${t("aspectRatio")}: ${label}`);
        });

        container.querySelector("#btn-player-settings").addEventListener("click", openSettingsDrawer);

        const retryBtn = container.querySelector("#btn-retry");
        if (retryBtn) retryBtn.addEventListener("click", startPlayback);
        const errBackBtn = container.querySelector("#btn-err-back");
        if (errBackBtn) errBackBtn.addEventListener("click", exitPlayer);

        container.querySelectorAll("[data-recent-idx]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const rc = recentChannels[Number(btn.dataset.recentIdx)];
                if (!rc) return;
                const list = currentMedia.channelList || ctx.store.data.channels;
                const idx = Math.max(0, list.findIndex((c) => c.id === rc.id));
                currentMedia = {
                    ...currentMedia,
                    id: rc.id,
                    streamId: rc.streamId,
                    tvArchive: rc.tvArchive,
                    title: rc.name,
                    poster: rc.logo,
                    streamUrl: rc.streamUrl,
                    fallbackUrl: rc.fallbackUrl,
                    fallbackUrl2: rc.fallbackUrl2,
                    channelList: list,
                    channelIndex: idx
                };
                fallbackStep = 0;
                reconnectCount = 0;
                epgDrawerOpen = false;
                epgListings = [];
                liveNowNext = null;
                startPlayback();
            });
        });

        updateSeekUi();
        ctx.focus.focusFirst(container);
    }

    saveInterval = setInterval(persistProgress, 5000);
    startPlayback();

    return {
        isOsdVisible() {
            return osdVisible;
        },
        wakeOsd() {
            showOsd();
        },
        isScrubbing() {
            return Boolean(scrub);
        },
        hasOpenDrawer() {
            return Boolean(settingsDrawerEl || epgDrawerOpen);
        },
        closeDrawer() {
            if (settingsDrawerEl) {
                closeSettingsDrawer();
                return true;
            }
            if (epgDrawerOpen) {
                epgDrawerOpen = false;
                render();
                return true;
            }
            return false;
        },
        onDpad(direction, opts = {}) {
            if (direction === "left" || direction === "right") {
                return handleScrubDpad(direction, opts);
            }
            return false;
        },
        confirmScrub,
        cancelScrub() {
            cancelScrub(false);
        },
        onRemoteKey(action) {
            if (action === "play") {
                ctx.player.play();
                showOsd("PLAYING");
                return;
            }
            if (action === "pause") {
                ctx.player.pause();
                showOsd("PAUSED");
                return;
            }
            if (action === "playPause") {
                const isPlayingNow = ctx.player.togglePlayPause();
                showOsd(isPlayingNow ? "PLAYING" : "PAUSED");
                return;
            }
            showOsd();
            if (action === "stop" || action === "back") {
                if (scrub) {
                    cancelScrub(false);
                    return;
                }
                if (epgDrawerOpen) {
                    epgDrawerOpen = false;
                    render();
                    return;
                }
                exitPlayer();
            } else if (action === "ff") performImmediateJump((Number(getSettings().seekStepSec) || 15) * 1000);
            else if (action === "rw") performImmediateJump(-(Number(getSettings().seekStepSec) || 15) * 1000);
            else if (action === "chUp") switchLiveChannel(-1);
            else if (action === "chDown") switchLiveChannel(1);
            else if (action && action.indexOf("digit:") === 0) handleDigit(action.slice(6));
        },
        cleanup() {
            if (saveInterval) {
                clearInterval(saveInterval);
                saveInterval = null;
            }
            if (reconnectTimer) clearTimeout(reconnectTimer);
            if (subtitleTimer) clearTimeout(subtitleTimer);
            if (digitTimer) clearTimeout(digitTimer);
            clearSleepTimers();
            clearScrubTimers();
            if (settingsDrawerEl) {
                settingsDrawerEl.remove();
                settingsDrawerEl = null;
            }
            if (osdTimer) clearTimeout(osdTimer);
            persistProgress();
            ctx.player.close();
            document.body.classList.remove("player-active");
        }
    };
}
