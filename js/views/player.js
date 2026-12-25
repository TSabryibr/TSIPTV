import { getRecentChannelIds, isCategoryLocked, recordRecentChannel, saveResumeProgress } from "../api/playlist-store.js";
import { t } from "../i18n.js";
import { escapeHtml } from "../utils/html.js";

function formatClock(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
}

export function renderPlayerView(container, ctx, media) {
    document.body.classList.add("player-active");

    let currentMedia = { ...media };
    let osdVisible = true;
    let osdTimer = null;
    let isBuffering = true;
    let errorMessage = "";
    let currentTimeMs = media.startPositionMs || 0;
    let durationMs = 0;
    let audioIdx = 0;
    let subtitleIdx = 0;
    let fallbackStep = 0;

    let saveInterval = null;

    const persistProgress = () => {
        if (currentMedia.type === "live") return;
        if (currentTimeMs > 5000) {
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
        }
    };

    const showOsd = () => {
        const wasHidden = !osdVisible;
        osdVisible = true;
        const screen = container.querySelector(".player-screen");
        if (screen) screen.classList.remove("osd-hidden");
        if (wasHidden) {
            ctx.focus.focusFirst(container);
        }
        if (osdTimer) clearTimeout(osdTimer);
        osdTimer = setTimeout(() => {
            if (!errorMessage) {
                osdVisible = false;
                const sc = container.querySelector(".player-screen");
                if (sc) sc.classList.add("osd-hidden");
            }
        }, 4500);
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
        ctx.showToast(t("upNext", { title: nextEp.title }));
        startPlayback();
        return true;
    };

    const switchLiveChannel = (delta) => {
        if (currentMedia.type !== "live" || !Array.isArray(currentMedia.channelList)) return;
        const list = currentMedia.channelList.filter((ch) => !isCategoryLocked(ch.categoryId));
        if (list.length === 0) return;
        const curPos = Math.max(0, list.findIndex((ch) => ch.id === currentMedia.id));
        const nextIdx = (curPos + delta + list.length) % list.length;
        const nextCh = list[nextIdx];
        currentMedia = {
            ...currentMedia,
            id: nextCh.id,
            title: nextCh.name,
            poster: nextCh.logo,
            streamUrl: nextCh.streamUrl,
            fallbackUrl: nextCh.fallbackUrl,
            fallbackUrl2: nextCh.fallbackUrl2,
            channelIndex: nextIdx
        };
        fallbackStep = 0;
        startPlayback();
    };

    const startPlayback = () => {
        errorMessage = "";
        isBuffering = true;
        if (currentMedia.type === "live" && currentMedia.id) {
            recordRecentChannel(currentMedia.id);
        }
        render();
        showOsd();

        ctx.player.setCallbacks({
            onBuffering: (buffering) => {
                isBuffering = buffering;
                updateStatusOverlay();
            },
            onReady: (dur) => {
                isBuffering = false;
                durationMs = dur || 0;
                updateStatusOverlay();
                updateSeekUi();
            },
            onTimeUpdate: (cur, dur) => {
                if (isBuffering) {
                    isBuffering = false;
                    updateStatusOverlay();
                }
                currentTimeMs = cur || 0;
                durationMs = dur || durationMs;
                updateSeekUi();
            },
            onEnded: () => {
                if (currentMedia.type !== "live") {
                    if (!playNextEpisode()) {
                        exitPlayer();
                    }
                }
            },
            onError: (msg) => {
                if (fallbackStep === 0 && currentMedia.fallbackUrl) {
                    fallbackStep = 1;
                    ctx.player.openAndPlay(currentMedia.fallbackUrl, 0);
                    return;
                }
                if (fallbackStep <= 1 && currentMedia.fallbackUrl2) {
                    fallbackStep = 2;
                    ctx.player.openAndPlay(currentMedia.fallbackUrl2, 0);
                    return;
                }
                isBuffering = false;
                errorMessage = msg || "Unable to play stream";
                render();
            }
        });

        ctx.player.openAndPlay(currentMedia.streamUrl, currentMedia.startPositionMs || 0);
    };

    const exitPlayer = () => {
        if (saveInterval) {
            clearInterval(saveInterval);
            saveInterval = null;
        }
        persistProgress();
        if (osdTimer) clearTimeout(osdTimer);
        ctx.player.close();
        document.body.classList.remove("player-active");
        ctx.navigateBackFromPlayer();
    };

    function updateStatusOverlay() {
        const el = container.querySelector("#player-status");
        if (!el) return;
        if (errorMessage) {
            el.style.display = "block";
            return;
        }
        if (isBuffering) {
            el.style.display = "block";
            el.innerHTML = `<div style="font-size:26px;font-weight:700;">${escapeHtml(t("buffering"))}</div>`;
        } else {
            el.style.display = "none";
        }
    }

    function updateSeekUi() {
        const curEl = container.querySelector("#seek-cur");
        const durEl = container.querySelector("#seek-dur");
        const fillEl = container.querySelector("#seek-fill");
        if (curEl) curEl.textContent = formatClock(currentTimeMs);
        if (durEl) durEl.textContent = formatClock(durationMs);
        if (fillEl && durationMs > 0) {
            const pct = Math.min(100, Math.max(0, (currentTimeMs / durationMs) * 100));
            fillEl.style.width = `${pct}%`;
        }
    }

    function render() {
        const isLive = currentMedia.type === "live";
        const recentChannels = isLive
            ? getRecentChannelIds()
                  .filter((id) => id !== currentMedia.id)
                  .map((id) => ctx.store.data.channels.find((c) => c.id === id))
                  .filter((c) => c && !isCategoryLocked(c.categoryId))
                  .slice(0, 6)
            : [];
        container.innerHTML = `
            <div class="player-screen ${osdVisible ? "" : "osd-hidden"}">
                <div class="player-osd-top">
                    <div class="player-title">
                        ${escapeHtml(currentMedia.title)}
                        ${isLive ? `<span class="player-badge">LIVE</span>` : ""}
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

                <div class="player-osd-bottom">
                    ${
                        !isLive
                            ? `
                        <div class="seek-row">
                            <span id="seek-cur">${formatClock(currentTimeMs)}</span>
                            <div class="seek-track"><div id="seek-fill" class="seek-fill"></div></div>
                            <span id="seek-dur">${formatClock(durationMs)}</span>
                        </div>
                    `
                            : ""
                    }
                    <div class="player-controls">
                        ${!isLive ? `<button id="btn-rw" class="btn btn-secondary" data-focusable>⏪ -15s</button>` : ""}
                        <button id="btn-play-pause" class="btn btn-primary" data-focusable ${!errorMessage ? 'data-autofocus="true"' : ""}>${escapeHtml(t("playPause"))}</button>
                        ${!isLive ? `<button id="btn-ff" class="btn btn-secondary" data-focusable>+15s ⏩</button>` : ""}
                        ${hasNextEpisode() ? `<button id="btn-next-ep" class="btn btn-secondary" data-focusable>${escapeHtml(t("nextEpisode"))}</button>` : ""}
                        ${isLive ? `<button id="btn-ch-prev" class="btn btn-secondary" data-focusable>${escapeHtml(t("prevChannel"))}</button>` : ""}
                        ${isLive ? `<button id="btn-ch-next" class="btn btn-secondary" data-focusable>${escapeHtml(t("nextChannel"))}</button>` : ""}
                        <button id="btn-audio" class="btn btn-secondary" data-focusable>${escapeHtml(t("audioTrack"))}</button>
                        <button id="btn-sub" class="btn btn-secondary" data-focusable>${escapeHtml(t("subtitles"))}</button>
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
            showOsd();
            ctx.player.togglePlayPause();
        });

        const rwBtn = container.querySelector("#btn-rw");
        if (rwBtn) rwBtn.addEventListener("click", () => { showOsd(); ctx.player.seekBy(-15000); });
        const ffBtn = container.querySelector("#btn-ff");
        if (ffBtn) ffBtn.addEventListener("click", () => { showOsd(); ctx.player.seekBy(15000); });
        const nextEpBtn = container.querySelector("#btn-next-ep");
        if (nextEpBtn) nextEpBtn.addEventListener("click", playNextEpisode);

        const prevBtn = container.querySelector("#btn-ch-prev");
        if (prevBtn) prevBtn.addEventListener("click", () => switchLiveChannel(-1));
        const nextBtn = container.querySelector("#btn-ch-next");
        if (nextBtn) nextBtn.addEventListener("click", () => switchLiveChannel(1));

        container.querySelector("#btn-audio").addEventListener("click", () => {
            showOsd();
            const tracks = ctx.player.getTracks("AUDIO");
            if (tracks.length === 0) {
                ctx.showToast("No alternate audio tracks");
                return;
            }
            audioIdx = (audioIdx + 1) % tracks.length;
            ctx.player.selectTrack("AUDIO", tracks[audioIdx].index);
            ctx.showToast(`Audio track ${audioIdx + 1}/${tracks.length}`);
        });

        container.querySelector("#btn-sub").addEventListener("click", () => {
            showOsd();
            const tracks = ctx.player.getTracks("TEXT");
            if (tracks.length === 0) {
                ctx.showToast("No subtitle tracks");
                return;
            }
            subtitleIdx = (subtitleIdx + 1) % tracks.length;
            ctx.player.selectTrack("TEXT", tracks[subtitleIdx].index);
            ctx.showToast(`Subtitle ${subtitleIdx + 1}/${tracks.length}`);
        });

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
                    title: rc.name,
                    poster: rc.logo,
                    streamUrl: rc.streamUrl,
                    fallbackUrl: rc.fallbackUrl,
                    fallbackUrl2: rc.fallbackUrl2,
                    channelList: list,
                    channelIndex: idx
                };
                fallbackStep = 0;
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
        onRemoteKey(action) {
            showOsd();
            if (action === "play") ctx.player.play();
            else if (action === "pause") ctx.player.pause();
            else if (action === "playPause") ctx.player.togglePlayPause();
            else if (action === "stop" || action === "back") exitPlayer();
            else if (action === "ff") ctx.player.seekBy(15000);
            else if (action === "rw") ctx.player.seekBy(-15000);
            else if (action === "chUp") switchLiveChannel(-1);
            else if (action === "chDown") switchLiveChannel(1);
        },
        cleanup() {
            if (saveInterval) {
                clearInterval(saveInterval);
                saveInterval = null;
            }
            if (osdTimer) clearTimeout(osdTimer);
            persistProgress();
            ctx.player.close();
            document.body.classList.remove("player-active");
        }
    };
}
