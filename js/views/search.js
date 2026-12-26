import { getCatalogPreferences, isItemHidden } from "../api/catalog-preferences.js";
import { getActiveProfileId, isCategoryLocked } from "../api/playlist-store.js";
import { loadXtreamSeriesInfo } from "../api/xtream.js";
import { t } from "../i18n.js";
import { escapeHtml } from "../utils/html.js";

const MAX_RESULTS_PER_GROUP = 24;

export function renderSearchView(container, ctx) {
    let query = "";
    let timer = null;

    function renderResults() {
        const resultsEl = container.querySelector("#search-results");
        if (!resultsEl) return;

        const q = query.trim().toLowerCase();
        if (q.length < 2) {
            resultsEl.innerHTML = `<div style="color:var(--text-secondary);font-size:24px;">${escapeHtml(t("typeToSearch"))}</div>`;
            return;
        }

        const cfg = ctx.store.config;
        const profileId = (cfg && cfg.id) || getActiveProfileId();
        const prefs = getCatalogPreferences(null, profileId);
        const chMatches = ctx.store.data.channels
            .filter((c) => !isCategoryLocked(c.categoryId) && !isItemHidden("live", c.id, c.categoryId, prefs, cfg) && c.name.toLowerCase().includes(q))
            .slice(0, MAX_RESULTS_PER_GROUP);
        const vodMatches = ctx.store.data.movies
            .filter((m) => !isCategoryLocked(m.categoryId) && !isItemHidden("vod", m.id, m.categoryId, prefs, cfg) && m.name.toLowerCase().includes(q))
            .slice(0, MAX_RESULTS_PER_GROUP);
        const serMatches = ctx.store.data.series
            .filter((s) => !isCategoryLocked(s.categoryId) && !isItemHidden("series", s.id, s.categoryId, prefs, cfg) && s.name.toLowerCase().includes(q))
            .slice(0, MAX_RESULTS_PER_GROUP);

        if (chMatches.length === 0 && vodMatches.length === 0 && serMatches.length === 0) {
            resultsEl.innerHTML = `<div style="color:var(--text-secondary);font-size:24px;">${escapeHtml(t("noResultsFor", { q: query }))}</div>`;
            return;
        }

        resultsEl.innerHTML = `
            ${
                chMatches.length > 0
                    ? `
                <div>
                    <h2 class="section-title">${escapeHtml(t("liveTv"))} (${chMatches.length})</h2>
                    <div class="poster-grid" style="grid-template-columns:repeat(4,1fr);">
                        ${chMatches
                            .map(
                                (ch, idx) => `
                            <button class="channel-row" data-gs-ch="${idx}" data-focusable>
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
                vodMatches.length > 0
                    ? `
                <div>
                    <h2 class="section-title">${escapeHtml(t("movies"))} (${vodMatches.length})</h2>
                    <div class="poster-grid">
                        ${vodMatches
                            .map(
                                (m, idx) => `
                            <button class="poster-card" data-gs-vod="${idx}" data-focusable>
                                <img class="poster-img" src="${escapeHtml(m.poster || "")}" alt="" loading="lazy" onerror="this.style.visibility='hidden'" />
                                <div class="poster-title">${escapeHtml(m.name)}</div>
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
                serMatches.length > 0
                    ? `
                <div>
                    <h2 class="section-title">${escapeHtml(t("series"))} (${serMatches.length})</h2>
                    <div class="poster-grid">
                        ${serMatches
                            .map(
                                (s, idx) => `
                            <button class="poster-card" data-gs-ser="${idx}" data-focusable>
                                <img class="poster-img" src="${escapeHtml(s.poster || "")}" alt="" loading="lazy" onerror="this.style.visibility='hidden'" />
                                <div class="poster-title">${escapeHtml(s.name)}</div>
                            </button>
                        `
                            )
                            .join("")}
                    </div>
                </div>
            `
                    : ""
            }
        `;

        resultsEl.querySelectorAll("[data-gs-ch]").forEach((btn) => {
            const ch = chMatches[Number(btn.dataset.gsCh)];
            btn.addEventListener("click", () => {
                ctx.playMedia({
                    id: ch.id,
                    type: "live",
                    title: ch.name,
                    poster: ch.logo,
                    streamUrl: ch.streamUrl,
                    fallbackUrl: ch.fallbackUrl,
                    fallbackUrl2: ch.fallbackUrl2,
                    channelList: chMatches,
                    channelIndex: chMatches.indexOf(ch)
                });
            });
        });

        resultsEl.querySelectorAll("[data-gs-vod]").forEach((btn) => {
            const m = vodMatches[Number(btn.dataset.gsVod)];
            btn.addEventListener("click", () => {
                ctx.playMedia({
                    id: m.id,
                    type: "vod",
                    title: m.name,
                    poster: m.poster,
                    streamUrl: m.streamUrl,
                    startPositionMs: 0
                });
            });
        });

        resultsEl.querySelectorAll("[data-gs-ser]").forEach((btn) => {
            const s = serMatches[Number(btn.dataset.gsSer)];
            btn.addEventListener("click", async () => {
                if (!ctx.store.config || ctx.store.config.type !== "xtream" || !s.seriesId) return;
                ctx.showToast(t("loadingEpisodes"));
                try {
                    const detail = await loadXtreamSeriesInfo(ctx.store.config, s.seriesId);
                    const seasonKeys = Object.keys(detail.seasons).sort((a, b) => Number(a) - Number(b));
                    const episodeList = seasonKeys.flatMap((sk) =>
                        (detail.seasons[sk] || []).map((ep) => ({
                            id: ep.id,
                            type: "episode",
                            title: `${s.name} • S${sk}E${ep.episodeNum}`,
                            poster: s.poster,
                            seriesId: s.seriesId,
                            season: sk,
                            episodeNum: ep.episodeNum,
                            streamUrl: ep.streamUrl
                        }))
                    );
                    if (episodeList.length > 0) {
                        ctx.playMedia({
                            ...episodeList[0],
                            startPositionMs: 0,
                            episodeList,
                            episodeIndex: 0
                        });
                    }
                } catch {
                    ctx.showToast(t("failedToLoadSeries"));
                }
            });
        });
    }

    container.innerHTML = `
        <div class="top-bar">
            <div class="brand">
                <button id="btn-back" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("back"))}</button>
                <span>${escapeHtml(t("globalSearch"))}</span>
            </div>
            <div class="top-actions">
                <input id="inp-global-search" class="tv-input" style="width:560px;padding:10px 18px;" type="text" placeholder="${escapeHtml(t("searchAllPlaceholder"))}" value="" data-focusable data-autofocus="true" />
            </div>
        </div>
        <div id="search-results" class="home-content"></div>
    `;

    container.querySelector("#btn-back").addEventListener("click", () => ctx.navigate("home"));
    container.querySelector("#inp-global-search").addEventListener("input", (e) => {
        query = e.target.value;
        if (timer) clearTimeout(timer);
        timer = setTimeout(renderResults, 180);
    });

    renderResults();
    ctx.focus.focusFirst(container);
}
