import { getCatalogPreferences, isItemHidden } from "../api/catalog-preferences.js";
import { getActiveProfileId, getRecentChannelIds, getResumeList, isCategoryLocked } from "../api/playlist-store.js";
import { loadXtreamSeriesInfo } from "../api/xtream.js";
import { t } from "../i18n.js";
import { escapeHtml } from "../utils/html.js";
import { renderBrandLogo } from "../utils/logo.js";
import { requireCurrentPin } from "./pin-modal.js";
import { openSourcesModal } from "./sources-modal.js";
import { openKidsCategoriesModal } from "./kids-categories-modal.js";

function formatTime(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
}

export function renderHomeView(container, ctx) {
    const { channels, movies, series } = ctx.store.data;
    const cfg = ctx.store.config;
    const profileId = (cfg && cfg.id) || getActiveProfileId();
    const prefs = getCatalogPreferences(null, profileId);
    const isKids = Boolean(cfg && cfg.isKidsMode);

    const resumeItems = getResumeList()
        .filter((item) => {
            if (item.categoryId && isCategoryLocked(item.categoryId)) return false;
            if (item.type === "vod") {
                const vod = ctx.store.resolveVodById(item.id);
                if (vod && isCategoryLocked(vod.categoryId)) return false;
                const catId = (vod && vod.categoryId) || item.categoryId;
                if (isItemHidden("vod", item.id, catId, prefs, cfg)) return false;
                return true;
            }
            if (item.type === "episode") {
                const s = item.seriesId ? series.find((x) => x.seriesId === item.seriesId) : null;
                if (s && isCategoryLocked(s.categoryId)) return false;
                const catId = (s && s.categoryId) || item.categoryId;
                if (isItemHidden("series", item.seriesId || item.id, catId, prefs, cfg)) return false;
                return true;
            }
            return !isKids;
        })
        .slice(0, 5);

    const recentLiveChannels = getRecentChannelIds()
        .map((id) => channels.find((c) => c.id === id))
        .filter((c) => c && !isCategoryLocked(c.categoryId) && !isItemHidden("live", c.id, c.categoryId, prefs, cfg))
        .slice(0, 6);

    const kidsAllowed = (prefs && prefs.kidsAllowedCategories) || {};
    const kidsTotalAllowed =
        (kidsAllowed.live ? kidsAllowed.live.length : 0) +
        (kidsAllowed.vod ? kidsAllowed.vod.length : 0) +
        (kidsAllowed.series ? kidsAllowed.series.length : 0);

    const profileLabel =
        (cfg && cfg.name) || (cfg && cfg.type ? cfg.type.toUpperCase() : "IPTV");

    container.innerHTML = `
        <div class="top-bar">
            <div class="brand">
                ${renderBrandLogo(38)}
                <span>${escapeHtml(t("appName"))}</span>
                <span class="brand-badge">${escapeHtml(profileLabel)}</span>
            </div>
            <div class="top-actions">
                <button id="btn-search" class="btn btn-secondary btn-sm" data-focusable>🔍 ${escapeHtml(t("globalSearch"))}</button>
                <button id="btn-switch-source" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("switchSource"))}</button>
                <button id="btn-lang" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("languageBtn"))}</button>
                <button id="btn-reload" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("reloadPlaylist"))}</button>
                ${!isKids ? `<button id="btn-app-settings" class="btn btn-secondary btn-sm" data-focusable>⚙️ ${escapeHtml(t("settingsTitle"))}</button>` : ""}
                ${!isKids ? `<button id="btn-settings" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("playlistSettings"))}</button>` : ""}
            </div>
        </div>
        <div class="home-content">
            <div class="hub-grid">
                <button class="hub-card" id="card-live" data-focusable data-autofocus="true">
                    <div class="hub-card-icon">📺</div>
                    <div>
                        <div class="hub-card-title">${escapeHtml(t("liveTv"))}</div>
                        <div class="hub-card-meta">${escapeHtml(t("channelsCount", { n: channels.length.toLocaleString() }))}</div>
                    </div>
                </button>
                <button class="hub-card" id="card-vod" data-focusable>
                    <div class="hub-card-icon">🎬</div>
                    <div>
                        <div class="hub-card-title">${escapeHtml(t("movies"))}</div>
                        <div class="hub-card-meta">${escapeHtml(t("titlesCount", { n: movies.length.toLocaleString() }))}</div>
                    </div>
                </button>
                <button class="hub-card" id="card-series" data-focusable>
                    <div class="hub-card-icon">🎞️</div>
                    <div>
                        <div class="hub-card-title">${escapeHtml(t("series"))}</div>
                        <div class="hub-card-meta">${escapeHtml(t("showsCount", { n: series.length.toLocaleString() }))}</div>
                    </div>
                </button>
                ${
                    !isKids
                        ? `<button class="hub-card" id="card-setup" data-focusable>
                    <div class="hub-card-icon">⚙️</div>
                    <div>
                        <div class="hub-card-title">${escapeHtml(t("setupQr"))}</div>
                        <div class="hub-card-meta">${escapeHtml(t("managePlaylists"))}</div>
                    </div>
                </button>`
                        : ""
                }
            </div>

            ${
                isKids && kidsTotalAllowed === 0
                    ? `
                <div class="panel" style="padding:20px 28px;flex-direction:row;align-items:center;justify-content:space-between;gap:16px;">
                    <div style="font-size:20px;color:var(--text-secondary);">${escapeHtml(t("kidsNoCategoriesYet"))}</div>
                    <button id="btn-kids-setup-cats" class="btn btn-primary btn-sm" data-focusable>${escapeHtml(t("kidsAllowedBtn"))}</button>
                </div>
            `
                    : ""
            }

            ${
                resumeItems.length > 0
                    ? `
                <div>
                    <h2 class="section-title">${escapeHtml(t("continueWatching"))}</h2>
                    <div class="resume-row">
                        ${resumeItems
                            .map((item, idx) => {
                                const pct =
                                    item.durationMs > 0
                                        ? Math.min(100, Math.round((item.positionMs / item.durationMs) * 100))
                                        : 0;
                                return `
                                <button class="poster-card" data-resume-idx="${idx}" data-focusable>
                                    <img class="poster-img" src="${escapeHtml(item.poster || "")}" alt="" onerror="this.style.visibility='hidden'" />
                                    <div class="progress-bar-track"><div class="progress-bar-fill" style="width:${pct}%"></div></div>
                                    <div class="poster-title">${escapeHtml(item.title)} (${formatTime(item.positionMs)})</div>
                                </button>
                            `;
                            })
                            .join("")}
                    </div>
                </div>
            `
                    : ""
            }
            ${
                recentLiveChannels.length > 0
                    ? `
                <div>
                    <h2 class="section-title">${escapeHtml(t("recentChannels"))}</h2>
                    <div class="poster-grid" style="grid-template-columns:repeat(6,1fr);">
                        ${recentLiveChannels
                            .map(
                                (ch, idx) => `
                            <button class="channel-row" data-home-recent="${idx}" data-focusable>
                                <img class="channel-logo" src="${escapeHtml(ch.logo || "")}" alt="" onerror="this.style.visibility='hidden'" />
                                <span class="channel-name">${escapeHtml(ch.name)}</span>
                            </button>
                        `
                            )
                            .join("")}
                    </div>
                </div>
            `
                    : ""
            }
            ${
                resumeItems.length === 0 && recentLiveChannels.length === 0
                    ? `<div class="panel" style="padding:24px 32px;flex-direction:row;align-items:center;justify-content:space-between;margin-top:auto;">
                        <span style="color:var(--text-secondary);font-size:21px;">${escapeHtml(t("homeTip"))}</span>
                        <span style="color:var(--text-muted);font-size:18px;">${escapeHtml(t("remoteHint"))}</span>
                    </div>`
                    : ""
            }
        </div>
    `;

    container.querySelector("#btn-search").addEventListener("click", () => ctx.navigate("search"));
    container.querySelector("#btn-lang").addEventListener("click", () => {
        ctx.toggleLanguage();
        renderHomeView(container, ctx);
    });
    container.querySelector("#card-live").addEventListener("click", () => ctx.navigate("live"));
    container.querySelector("#card-vod").addEventListener("click", () => ctx.navigate("vod"));
    container.querySelector("#card-series").addEventListener("click", () => ctx.navigate("series"));
    container.querySelector("#btn-switch-source").addEventListener("click", () => openSourcesModal(ctx));
    const cardSetup = container.querySelector("#card-setup");
    if (cardSetup) cardSetup.addEventListener("click", () => openSourcesModal(ctx));
    const appSetBtn = container.querySelector("#btn-app-settings");
    if (appSetBtn) appSetBtn.addEventListener("click", () => ctx.navigate("settings"));
    const setBtn = container.querySelector("#btn-settings");
    if (setBtn) {
        setBtn.addEventListener("click", () => {
            requireCurrentPin(ctx, () => ctx.navigate("setup"), null, {
                title: t("playlistSettings"),
                prompt: t("enterPinForSettings")
            });
        });
    }

    container.querySelector("#btn-reload").addEventListener("click", async () => {
        ctx.showToast(t("refreshing"));
        try {
            await ctx.connectPlaylist(ctx.store.config);
            renderHomeView(container, ctx);
        } catch (err) {
            ctx.showToast(err.message || t("refreshFailed"));
        }
    });

    container.querySelectorAll("[data-resume-idx]").forEach((btn) => {
        btn.addEventListener("click", async () => {
            const item = resumeItems[Number(btn.dataset.resumeIdx)];
            if (!item) return;

            if (item.type === "episode" && item.seriesId && ctx.store.config && ctx.store.config.type === "xtream") {
                try {
                    const detail = await loadXtreamSeriesInfo(ctx.store.config, item.seriesId);
                    const seasonKeys = Object.keys(detail.seasons).sort((a, b) => Number(a) - Number(b));
                    const seriesName = item.title.split(" • ")[0] || "";
                    const episodeList = seasonKeys.flatMap((sk) =>
                        (detail.seasons[sk] || []).map((ep) => ({
                            id: ep.id,
                            type: "episode",
                            title: `${seriesName} • S${sk}E${ep.episodeNum}`,
                            poster: item.poster,
                            seriesId: item.seriesId,
                            season: sk,
                            episodeNum: ep.episodeNum,
                            streamUrl: ep.streamUrl
                        }))
                    );
                    const idx = episodeList.findIndex((e) => e.id === item.id);
                    if (idx >= 0) {
                        ctx.playMedia({
                            ...episodeList[idx],
                            startPositionMs: item.positionMs || 0,
                            episodeList,
                            episodeIndex: idx,
                            categoryId: item.categoryId || null
                        });
                        return;
                    }
                } catch {
                    ctx.showToast(t("episodeResolveFailed"));
                    return;
                }
            }

            const vod = ctx.store.resolveVodById(item.id);
            if (!vod) {
                ctx.showToast(t("itemUnavailable"));
                return;
            }
            ctx.playMedia({
                id: vod.id,
                type: "vod",
                title: vod.name,
                poster: vod.poster,
                categoryId: vod.categoryId || item.categoryId || null,
                streamUrl: vod.streamUrl,
                startPositionMs: item.positionMs || 0
            });
        });
    });

    const kidsCatsBtn = container.querySelector("#btn-kids-setup-cats");
    if (kidsCatsBtn) {
        kidsCatsBtn.addEventListener("click", () => {
            requireCurrentPin(
                ctx,
                () => openKidsCategoriesModal(ctx, { onDone: () => renderHomeView(container, ctx) }),
                profileId,
                { title: t("kidsAllowedTitle"), prompt: t("enterPinForSettings") }
            );
        });
    }

    container.querySelectorAll("[data-home-recent]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const ch = recentLiveChannels[Number(btn.dataset.homeRecent)];
            if (!ch) return;
            const visibleChannels = channels.filter(
                (c) => !isCategoryLocked(c.categoryId) && !isItemHidden("live", c.id, c.categoryId, prefs, cfg)
            );
            ctx.playMedia({
                id: ch.id,
                streamId: ch.streamId,
                tvArchive: ch.tvArchive,
                type: "live",
                title: ch.name,
                poster: ch.logo,
                streamUrl: ch.streamUrl,
                fallbackUrl: ch.fallbackUrl,
                fallbackUrl2: ch.fallbackUrl2,
                channelList: visibleChannels,
                channelIndex: Math.max(0, visibleChannels.indexOf(ch))
            });
        });
    });

    ctx.focus.focusFirst(container);
}
