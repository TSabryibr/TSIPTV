import { applyCategoryPreferences, getCatalogPreferences, isItemHidden } from "../api/catalog-preferences.js";
import {
    clearResumeHistory,
    getActiveProfileId,
    getParentalConfig,
    getResumeList,
    getResumeMap,
    isCategoryLocked,
    isFavorite,
    isItemWatched,
    toggleCategoryLock,
    toggleFavorite
} from "../api/playlist-store.js";
import { loadXtreamSeriesInfo } from "../api/xtream.js";
import { t } from "../i18n.js";
import { escapeHtml } from "../utils/html.js";
import { openCategoryManagerModal } from "./category-manager-modal.js";
import { guardCategoryAccess, requireCurrentPin } from "./pin-modal.js";

const WINDOW_CHUNK = 50;

export function renderSeriesView(container, ctx) {
    const rawCategories = ctx.store.data.categories.series;
    const allSeries = ctx.store.data.series;
    const profileId = (ctx.store.config && ctx.store.config.id) || getActiveProfileId();
    const isKids = Boolean(ctx.store.config && ctx.store.config.isKidsMode);
    let selectedCatId = "all";
    let searchQuery = "";
    let visibleLimit = WINDOW_CHUNK;
    let searchTimer = null;

    function getCategories() {
        const prefs = getCatalogPreferences(null, profileId);
        return [
            { id: "all", name: t("allSeries") },
            { id: "favorites", name: `★ ${t("favorites")}` },
            { id: "history", name: `🕒 ${t("history")}` },
            ...applyCategoryPreferences(rawCategories, "series", prefs, false, ctx.store.config)
        ];
    }

    function getFilteredSeries() {
        const q = searchQuery.trim().toLowerCase();
        const prefs = getCatalogPreferences(null, profileId);
        if (selectedCatId === "history") {
            const seenSeries = new Set();
            const out = [];
            for (const item of getResumeList(null, profileId)) {
                if (item.type !== "episode" || !item.seriesId || seenSeries.has(item.seriesId)) continue;
                seenSeries.add(item.seriesId);
                const ser = allSeries.find((s) => s.seriesId === item.seriesId);
                if (!ser) continue;
                if (isCategoryLocked(ser.categoryId) || isItemHidden("series", ser.id, ser.categoryId, prefs, ctx.store.config)) continue;
                if (q && !ser.name.toLowerCase().includes(q)) continue;
                out.push(ser);
            }
            return out;
        }
        return allSeries.filter((s) => {
            if (isItemHidden("series", s.id, s.categoryId, prefs, ctx.store.config)) return false;
            if (selectedCatId === "favorites") {
                if (!isFavorite("series", s.id) || isCategoryLocked(s.categoryId)) return false;
            } else if (selectedCatId === "all") {
                if (isCategoryLocked(s.categoryId)) return false;
            } else if (s.categoryId !== selectedCatId) {
                return false;
            }
            if (q && !s.name.toLowerCase().includes(q)) return false;
            return true;
        });
    }

    async function openSeriesModal(series) {
        let fav = isFavorite("series", series.id);
        const backdrop = document.createElement("div");
        backdrop.className = "modal-backdrop";
        backdrop.setAttribute("data-focus-scope", "true");
        backdrop.innerHTML = `
            <div class="modal-card">
                <img class="modal-poster" src="${escapeHtml(series.poster || "")}" alt="" onerror="this.style.visibility='hidden'" />
                <div class="modal-body" id="series-modal-body">
                    <h2 style="font-size:36px;font-weight:700;">${escapeHtml(series.name)}</h2>
                    <div style="color:var(--text-secondary);">${escapeHtml(t("loadingEpisodes"))}</div>
                    <div><button id="modal-close" class="btn btn-secondary" data-focusable data-autofocus="true">${escapeHtml(t("close"))}</button></div>
                </div>
            </div>
        `;
        document.body.appendChild(backdrop);
        ctx.focus.pushScope(backdrop);

        const closeModal = () => {
            backdrop.remove();
            ctx.focus.popScope();
        };
        backdrop.querySelector("#modal-close").addEventListener("click", closeModal);

        try {
            const detail = await loadXtreamSeriesInfo(ctx.store.config, series.seriesId);
            if (!document.contains(backdrop)) return;

            const seasonKeys = Object.keys(detail.seasons).sort((a, b) => Number(a) - Number(b));
            let activeSeason = seasonKeys[0] || "";
            const resumeMap = getResumeMap();

            const orderedAllEpisodes = seasonKeys.flatMap((sk) =>
                (detail.seasons[sk] || []).map((ep) => ({
                    id: ep.id,
                    type: "episode",
                    title: `${series.name} • S${sk}E${ep.episodeNum}`,
                    poster: series.poster,
                    seriesId: series.seriesId,
                    season: sk,
                    episodeNum: ep.episodeNum,
                    streamUrl: ep.streamUrl
                }))
            );

            const renderDetail = () => {
                const episodes = detail.seasons[activeSeason] || [];
                const body = backdrop.querySelector("#series-modal-body");
                body.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
                        <h2 style="font-size:34px;font-weight:700;">${escapeHtml(series.name)}</h2>
                        <div style="display:flex;gap:10px;">
                            <button id="modal-fav" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(fav ? t("removeFavorite") : t("addFavorite"))}</button>
                            <button id="modal-close" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("close"))}</button>
                        </div>
                    </div>
                    <p style="color:var(--text-secondary);font-size:20px;">${escapeHtml(series.plot || (detail.info && detail.info.plot) || "")}</p>
                    <div class="tab-row" style="margin-bottom:8px;flex-wrap:wrap;">
                        ${seasonKeys
                            .map(
                                (sk) => `
                            <button class="tab-pill ${sk === activeSeason ? "is-active" : ""}" data-season="${escapeHtml(sk)}" data-focusable>
                                ${escapeHtml(t("seasonLabel", { n: sk }))}
                            </button>
                        `
                            )
                            .join("")}
                    </div>
                    <div style="display:flex;flex-direction:column;gap:10px;overflow-y:auto;padding-right:8px;">
                        ${episodes
                            .map((ep, idx) => {
                                const res = resumeMap[ep.id];
                                const watched = isItemWatched(ep.id);
                                const pct =
                                    res && res.durationMs > 0
                                        ? Math.min(100, Math.round((res.positionMs / res.durationMs) * 100))
                                        : 0;
                                const badge = watched ? `✓ ${t("watched")}` : pct > 0 ? `${pct}%` : t("play");
                                return `
                                <button class="channel-row" style="justify-content:space-between;" data-ep-idx="${idx}" data-focusable ${idx === 0 ? 'data-autofocus="true"' : ""}>
                                    <span class="channel-name">E${escapeHtml(ep.episodeNum)} — ${escapeHtml(ep.title)}</span>
                                    <span style="color:${watched ? "var(--success)" : "var(--accent)"};font-size:18px;flex-shrink:0;">${escapeHtml(badge)}</span>
                                </button>
                            `;
                            })
                            .join("")}
                    </div>
                `;

                body.querySelector("#modal-close").addEventListener("click", closeModal);
                const favBtn = body.querySelector("#modal-fav");
                favBtn.addEventListener("click", () => {
                    try {
                        fav = toggleFavorite("series", series.id);
                        favBtn.textContent = fav ? t("removeFavorite") : t("addFavorite");
                    } catch {
                        ctx.showToast(t("storageFull"));
                    }
                });

                body.querySelectorAll("[data-season]").forEach((btn) => {
                    btn.addEventListener("click", () => {
                        activeSeason = btn.dataset.season;
                        renderDetail();
                    });
                });
                body.querySelectorAll("[data-ep-idx]").forEach((btn) => {
                    const ep = episodes[Number(btn.dataset.epIdx)];
                    const res = resumeMap[ep.id];
                    const globalIdx = orderedAllEpisodes.findIndex((item) => item.id === ep.id);
                    btn.addEventListener("click", () => {
                        backdrop.remove();
                        ctx.focus.clearScopes();
                        ctx.playMedia({
                            id: ep.id,
                            type: "episode",
                            title: `${series.name} • S${activeSeason}E${ep.episodeNum}`,
                            poster: series.poster,
                            categoryId: series.categoryId,
                            seriesId: series.seriesId,
                            season: activeSeason,
                            episodeNum: ep.episodeNum,
                            streamUrl: ep.streamUrl,
                            startPositionMs: res && !isItemWatched(ep.id) ? res.positionMs : 0,
                            episodeList: orderedAllEpisodes,
                            episodeIndex: Math.max(0, globalIdx)
                        });
                    });
                });
                ctx.focus.focusFirst(backdrop);
            };

            renderDetail();
        } catch (err) {
            if (!document.contains(backdrop)) return;
            const body = backdrop.querySelector("#series-modal-body");
            body.innerHTML = `
                <h2 style="font-size:34px;font-weight:700;">${escapeHtml(series.name)}</h2>
                <div class="error-banner">${escapeHtml(err.message || "Failed to load episodes")}</div>
                <div><button id="modal-close" class="btn btn-secondary" data-focusable data-autofocus="true">${escapeHtml(t("close"))}</button></div>
            `;
            body.querySelector("#modal-close").addEventListener("click", closeModal);
            ctx.focus.focusFirst(backdrop);
        }
    }

    function buildCardHtml(s, idx) {
        const favMark = isFavorite("series", s.id) ? "★ " : "";
        return `
            <button class="poster-card" data-series-idx="${idx}" data-focusable ${idx === 0 ? 'data-autofocus="true"' : ""}>
                <img class="poster-img" src="${escapeHtml(s.poster || "")}" alt="" loading="lazy" onerror="this.style.visibility='hidden'" />
                <div class="poster-title">${escapeHtml(favMark + s.name)}</div>
            </button>
        `;
    }

    function bindCards(grid, filtered, startIdx) {
        grid.querySelectorAll("[data-series-idx]").forEach((btn) => {
            const idx = Number(btn.dataset.seriesIdx);
            if (idx < startIdx) return;
            const s = filtered[idx];
            btn.addEventListener("focus", () => {
                if (idx >= visibleLimit - 10 && visibleLimit < filtered.length) {
                    appendMoreSeries(filtered);
                }
            });
            btn.addEventListener("click", () => openSeriesModal(s));
        });
    }

    function appendMoreSeries(filtered) {
        const grid = container.querySelector("#series-grid");
        if (!grid || visibleLimit >= filtered.length) return;
        const prev = visibleLimit;
        visibleLimit = Math.min(filtered.length, visibleLimit + WINDOW_CHUNK);
        const frag = document.createElement("div");
        frag.innerHTML = filtered.slice(prev, visibleLimit).map((s, i) => buildCardHtml(s, prev + i)).join("");
        while (frag.firstElementChild) {
            grid.appendChild(frag.firstElementChild);
        }
        bindCards(grid, filtered, prev);
    }

    function renderGridOnly(preserveInputFocus = true) {
        const filtered = getFilteredSeries();
        const slice = filtered.slice(0, visibleLimit);
        const badge = container.querySelector("#series-count-badge");
        if (badge) badge.textContent = String(filtered.length);

        const main = container.querySelector("#series-main");
        if (!main) return;
        main.innerHTML =
            slice.length === 0
                ? `<div style="color:var(--text-secondary);">${escapeHtml(t("noSeries"))}</div>`
                : `<div id="series-grid" class="poster-grid">${slice.map((s, idx) => buildCardHtml(s, idx)).join("")}</div>`;

        const grid = main.querySelector("#series-grid");
        if (grid) bindCards(grid, filtered, 0);
        if (!preserveInputFocus) {
            ctx.focus.focusFirst(container);
        }
    }

    function render() {
        const categories = getCategories();
        const filtered = getFilteredSeries();
        const hasPin = Boolean(getParentalConfig().pin);
        const canLock = hasPin && selectedCatId !== "all" && selectedCatId !== "favorites" && selectedCatId !== "history";
        const locked = isCategoryLocked(selectedCatId);

        container.innerHTML = `
            <div class="top-bar">
                <div class="brand">
                    <button id="btn-back" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("back"))}</button>
                    <span>${escapeHtml(t("series"))}</span>
                    <span id="series-count-badge" class="brand-badge">${filtered.length}</span>
                </div>
                <div class="top-actions">
                    ${selectedCatId === "history" && filtered.length > 0 ? `<button id="btn-clear-series-history" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("clearHistorySection"))}</button>` : ""}
                    ${!isKids ? `<button id="btn-manage-cats" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("manageCategories"))}</button>` : ""}
                    ${canLock ? `<button id="btn-lock-cat" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(locked ? t("unlockCategory") : t("lockCategory"))}</button>` : ""}
                    <input id="inp-series-search" class="tv-input" style="width:380px;padding:10px 16px;" type="text" placeholder="${escapeHtml(t("searchSeries"))}" value="${escapeHtml(searchQuery)}" data-focusable />
                </div>
            </div>
            <div class="browse-shell">
                <div class="cat-rail">
                    ${categories
                        .map(
                            (c) => `
                        <button class="cat-item ${c.id === selectedCatId ? "is-selected" : ""}" data-cat-id="${escapeHtml(c.id)}" data-focusable>
                            <span>${isCategoryLocked(c.id) ? "🔒 " : ""}${escapeHtml(c.name)}</span>
                        </button>
                    `
                        )
                        .join("")}
                </div>
                <div id="series-main" class="media-main"></div>
            </div>
        `;

        container.querySelector("#btn-back").addEventListener("click", () => ctx.navigate("home"));
        const clearHistBtn = container.querySelector("#btn-clear-series-history");
        if (clearHistBtn) {
            clearHistBtn.addEventListener("click", () => {
                try {
                    clearResumeHistory(null, profileId, "episode");
                    ctx.showToast(t("historyCleared"));
                } catch {
                    ctx.showToast(t("storageFull"));
                }
                render();
            });
        }
        const manageBtn = container.querySelector("#btn-manage-cats");
        if (manageBtn) {
            manageBtn.addEventListener("click", () => {
                openCategoryManagerModal(ctx, {
                    type: "series",
                    categories: rawCategories,
                    profileId,
                    onChanged: () => render()
                });
            });
        }
        const lockBtn = container.querySelector("#btn-lock-cat");
        if (lockBtn) {
            lockBtn.addEventListener("click", () => {
                requireCurrentPin(ctx, () => {
                    try {
                        toggleCategoryLock(selectedCatId);
                        render();
                    } catch {
                        ctx.showToast(t("storageFull"));
                    }
                });
            });
        }

        container.querySelector("#inp-series-search").addEventListener("input", (e) => {
            searchQuery = e.target.value;
            visibleLimit = WINDOW_CHUNK;
            if (searchTimer) clearTimeout(searchTimer);
            searchTimer = setTimeout(() => renderGridOnly(true), 180);
        });

        const main = container.querySelector("#series-main");
        main.addEventListener("scroll", () => {
            if (main.scrollTop + main.clientHeight >= main.scrollHeight - 280) {
                appendMoreSeries(getFilteredSeries());
            }
        });

        container.querySelectorAll("[data-cat-id]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const targetCat = btn.dataset.catId;
                guardCategoryAccess(targetCat, ctx, () => {
                    selectedCatId = targetCat;
                    visibleLimit = WINDOW_CHUNK;
                    render();
                });
            });
        });

        renderGridOnly(false);
    }

    render();
}
