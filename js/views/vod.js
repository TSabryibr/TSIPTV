import { applyCategoryPreferences, getCatalogPreferences, isItemHidden } from "../api/catalog-preferences.js";
import {
    clearResumeHistory,
    getActiveProfileId,
    getParentalConfig,
    getResumeList,
    getResumeMap,
    isCategoryLocked,
    isFavorite,
    toggleCategoryLock,
    toggleFavorite
} from "../api/playlist-store.js";
import { loadXtreamVodInfo } from "../api/xtream.js";
import { t } from "../i18n.js";
import { escapeHtml } from "../utils/html.js";
import { openCategoryManagerModal } from "./category-manager-modal.js";
import { guardCategoryAccess, requireCurrentPin } from "./pin-modal.js";

const WINDOW_CHUNK = 50;

function formatTime(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
}

export function renderVodView(container, ctx) {
    const rawCategories = ctx.store.data.categories.vod;
    const allMovies = ctx.store.data.movies;
    const profileId = (ctx.store.config && ctx.store.config.id) || getActiveProfileId();
    const isKids = Boolean(ctx.store.config && ctx.store.config.isKidsMode);
    let selectedCatId = "all";
    let searchQuery = "";
    let visibleLimit = WINDOW_CHUNK;
    let searchTimer = null;

    function getCategories() {
        const prefs = getCatalogPreferences(null, profileId);
        return [
            { id: "all", name: t("allMovies") },
            { id: "favorites", name: `★ ${t("favorites")}` },
            { id: "history", name: `🕒 ${t("history")}` },
            ...applyCategoryPreferences(rawCategories, "vod", prefs, false, ctx.store.config)
        ];
    }

    function getFilteredMovies() {
        const q = searchQuery.trim().toLowerCase();
        const prefs = getCatalogPreferences(null, profileId);
        if (selectedCatId === "history") {
            const seen = new Set();
            const out = [];
            for (const item of getResumeList(null, profileId)) {
                if (item.type !== "vod" || seen.has(item.id)) continue;
                seen.add(item.id);
                const movie = ctx.store.resolveVodById(item.id);
                if (!movie) continue;
                if (isCategoryLocked(movie.categoryId) || isItemHidden("vod", movie.id, movie.categoryId, prefs, ctx.store.config)) continue;
                if (q && !movie.name.toLowerCase().includes(q)) continue;
                out.push(movie);
            }
            return out;
        }
        return allMovies.filter((m) => {
            if (isItemHidden("vod", m.id, m.categoryId, prefs, ctx.store.config)) return false;
            if (selectedCatId === "favorites") {
                if (!isFavorite("vod", m.id) || isCategoryLocked(m.categoryId)) return false;
            } else if (selectedCatId === "all") {
                if (isCategoryLocked(m.categoryId)) return false;
            } else if (m.categoryId !== selectedCatId) {
                return false;
            }
            if (q && !m.name.toLowerCase().includes(q)) return false;
            return true;
        });
    }

    async function openMovieModal(movie) {
        const resume = getResumeMap()[movie.id];
        let fav = isFavorite("vod", movie.id);

        const backdrop = document.createElement("div");
        backdrop.className = "modal-backdrop";
        backdrop.setAttribute("data-focus-scope", "true");
        backdrop.innerHTML = `
            <div class="modal-card">
                <img id="modal-poster" class="modal-poster" src="${escapeHtml(movie.poster || "")}" alt="" onerror="this.style.visibility='hidden'" />
                <div class="modal-body">
                    <h2 style="font-size:36px;font-weight:700;">${escapeHtml(movie.name)}</h2>
                    <div id="modal-meta" style="color:var(--text-secondary);font-size:20px;">
                        ${escapeHtml([movie.year, movie.rating ? `★ ${movie.rating}` : "", movie.ext ? movie.ext.toUpperCase() : ""].filter(Boolean).join(" • "))}
                    </div>
                    <p id="modal-plot" style="color:var(--text-secondary);font-size:22px;line-height:1.5;">
                        ${escapeHtml(movie.plot || (ctx.store.config && ctx.store.config.type === "xtream" ? t("loadingInfo") : ""))}
                    </p>
                    <div id="modal-credits" style="color:var(--text-muted);font-size:19px;"></div>
                    <div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:auto;padding-top:20px;">
                        ${
                            resume && resume.positionMs > 5000
                                ? `<button id="modal-resume" class="btn btn-primary" data-focusable data-autofocus="true">${escapeHtml(t("resumeFrom", { t: formatTime(resume.positionMs) }))}</button>`
                                : ""
                        }
                        <button id="modal-play" class="btn ${resume && resume.positionMs > 5000 ? "btn-secondary" : "btn-primary"}" data-focusable ${!resume || resume.positionMs <= 5000 ? 'data-autofocus="true"' : ""}>
                            ${escapeHtml(resume && resume.positionMs > 5000 ? t("playFromStart") : t("playMovie"))}
                        </button>
                        <button id="modal-fav" class="btn btn-secondary" data-focusable>${escapeHtml(fav ? t("removeFavorite") : t("addFavorite"))}</button>
                        <button id="modal-close" class="btn btn-secondary" data-focusable>${escapeHtml(t("close"))}</button>
                    </div>
                </div>
            </div>
        `;

        const closeModal = () => {
            backdrop.remove();
            ctx.focus.popScope();
        };

        const resumeBtn = backdrop.querySelector("#modal-resume");
        if (resumeBtn) {
            resumeBtn.addEventListener("click", () => {
                backdrop.remove();
                ctx.focus.clearScopes();
                ctx.playMedia({
                    id: movie.id,
                    type: "vod",
                    title: movie.name,
                    poster: movie.poster,
                    categoryId: movie.categoryId,
                    streamUrl: movie.streamUrl,
                    startPositionMs: resume.positionMs
                });
            });
        }

        backdrop.querySelector("#modal-play").addEventListener("click", () => {
            backdrop.remove();
            ctx.focus.clearScopes();
            ctx.playMedia({
                id: movie.id,
                type: "vod",
                title: movie.name,
                poster: movie.poster,
                categoryId: movie.categoryId,
                streamUrl: movie.streamUrl,
                startPositionMs: 0
            });
        });

        const favBtn = backdrop.querySelector("#modal-fav");
        favBtn.addEventListener("click", () => {
            try {
                fav = toggleFavorite("vod", movie.id);
                favBtn.textContent = fav ? t("removeFavorite") : t("addFavorite");
            } catch {
                ctx.showToast(t("storageFull"));
            }
        });

        backdrop.querySelector("#modal-close").addEventListener("click", closeModal);
        document.body.appendChild(backdrop);
        ctx.focus.pushScope(backdrop);

        if (ctx.store.config && ctx.store.config.type === "xtream" && movie.streamId) {
            try {
                const info = await loadXtreamVodInfo(ctx.store.config, movie.streamId);
                if (!document.contains(backdrop)) return;
                const metaEl = backdrop.querySelector("#modal-meta");
                const plotEl = backdrop.querySelector("#modal-plot");
                const creditsEl = backdrop.querySelector("#modal-credits");
                const posterEl = backdrop.querySelector("#modal-poster");
                if (posterEl && info.cover) {
                    posterEl.src = info.cover;
                    posterEl.style.visibility = "visible";
                }
                if (metaEl) {
                    metaEl.textContent = [
                        info.releaseDate || movie.year,
                        info.duration,
                        info.genre,
                        (info.rating || movie.rating) ? `★ ${info.rating || movie.rating}` : "",
                        movie.ext ? movie.ext.toUpperCase() : ""
                    ]
                        .filter(Boolean)
                        .join(" • ");
                }
                if (plotEl) plotEl.textContent = info.plot || movie.plot || "";
                if (creditsEl) {
                    creditsEl.innerHTML = [
                        info.director ? `<strong>Director:</strong> ${escapeHtml(info.director)}` : "",
                        info.cast ? `<strong>Cast:</strong> ${escapeHtml(info.cast)}` : ""
                    ]
                        .filter(Boolean)
                        .join("<br/>");
                }
            } catch {
                const plotEl = backdrop.querySelector("#modal-plot");
                if (plotEl && plotEl.textContent === t("loadingInfo")) {
                    plotEl.textContent = "";
                }
            }
        }
    }

    function buildCardHtml(m, idx, resumeMap) {
        const res = resumeMap[m.id];
        const pct =
            res && res.durationMs > 0
                ? Math.min(100, Math.round((res.positionMs / res.durationMs) * 100))
                : 0;
        const favMark = isFavorite("vod", m.id) ? "★ " : "";
        return `
            <button class="poster-card" data-vod-idx="${idx}" data-focusable ${idx === 0 ? 'data-autofocus="true"' : ""}>
                <img class="poster-img" src="${escapeHtml(m.poster || "")}" alt="" loading="lazy" onerror="this.style.visibility='hidden'" />
                ${pct > 0 ? `<div class="progress-bar-track"><div class="progress-bar-fill" style="width:${pct}%"></div></div>` : ""}
                <div class="poster-title">${escapeHtml(favMark + m.name)}</div>
            </button>
        `;
    }

    function bindCards(grid, filtered, startIdx) {
        grid.querySelectorAll("[data-vod-idx]").forEach((btn) => {
            const idx = Number(btn.dataset.vodIdx);
            if (idx < startIdx) return;
            const movie = filtered[idx];
            btn.addEventListener("focus", () => {
                if (idx >= visibleLimit - 10 && visibleLimit < filtered.length) {
                    appendMoreMovies(filtered);
                }
            });
            btn.addEventListener("click", () => openMovieModal(movie));
        });
    }

    function appendMoreMovies(filtered) {
        const grid = container.querySelector("#vod-grid");
        if (!grid || visibleLimit >= filtered.length) return;
        const prev = visibleLimit;
        visibleLimit = Math.min(filtered.length, visibleLimit + WINDOW_CHUNK);
        const resumeMap = getResumeMap();
        const frag = document.createElement("div");
        frag.innerHTML = filtered.slice(prev, visibleLimit).map((m, i) => buildCardHtml(m, prev + i, resumeMap)).join("");
        while (frag.firstElementChild) {
            grid.appendChild(frag.firstElementChild);
        }
        bindCards(grid, filtered, prev);
    }

    function renderGridOnly(preserveInputFocus = true) {
        const filtered = getFilteredMovies();
        const slice = filtered.slice(0, visibleLimit);
        const resumeMap = getResumeMap();
        const badge = container.querySelector("#vod-count-badge");
        if (badge) badge.textContent = String(filtered.length);

        const main = container.querySelector("#vod-main");
        if (!main) return;
        main.innerHTML =
            slice.length === 0
                ? `<div style="color:var(--text-secondary);">${escapeHtml(t("noMovies"))}</div>`
                : `<div id="vod-grid" class="poster-grid">${slice.map((m, idx) => buildCardHtml(m, idx, resumeMap)).join("")}</div>`;

        const grid = main.querySelector("#vod-grid");
        if (grid) bindCards(grid, filtered, 0);
        if (!preserveInputFocus) {
            ctx.focus.focusFirst(container);
        }
    }

    function render() {
        const categories = getCategories();
        const filtered = getFilteredMovies();
        const hasPin = Boolean(getParentalConfig().pin);
        const canLock = hasPin && selectedCatId !== "all" && selectedCatId !== "favorites" && selectedCatId !== "history";
        const locked = isCategoryLocked(selectedCatId);

        container.innerHTML = `
            <div class="top-bar">
                <div class="brand">
                    <button id="btn-back" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("back"))}</button>
                    <span>${escapeHtml(t("movies"))}</span>
                    <span id="vod-count-badge" class="brand-badge">${filtered.length}</span>
                </div>
                <div class="top-actions">
                    ${selectedCatId === "history" && filtered.length > 0 ? `<button id="btn-clear-vod-history" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("clearHistorySection"))}</button>` : ""}
                    ${!isKids ? `<button id="btn-manage-cats" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("manageCategories"))}</button>` : ""}
                    ${canLock ? `<button id="btn-lock-cat" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(locked ? t("unlockCategory") : t("lockCategory"))}</button>` : ""}
                    <input id="inp-vod-search" class="tv-input" style="width:380px;padding:10px 16px;" type="text" placeholder="${escapeHtml(t("searchMovies"))}" value="${escapeHtml(searchQuery)}" data-focusable />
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
                <div id="vod-main" class="media-main"></div>
            </div>
        `;

        container.querySelector("#btn-back").addEventListener("click", () => ctx.navigate("home"));
        const clearHistBtn = container.querySelector("#btn-clear-vod-history");
        if (clearHistBtn) {
            clearHistBtn.addEventListener("click", () => {
                try {
                    clearResumeHistory(null, profileId, "vod");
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
                    type: "vod",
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

        container.querySelector("#inp-vod-search").addEventListener("input", (e) => {
            searchQuery = e.target.value;
            visibleLimit = WINDOW_CHUNK;
            if (searchTimer) clearTimeout(searchTimer);
            searchTimer = setTimeout(() => renderGridOnly(true), 180);
        });

        const main = container.querySelector("#vod-main");
        main.addEventListener("scroll", () => {
            if (main.scrollTop + main.clientHeight >= main.scrollHeight - 280) {
                appendMoreMovies(getFilteredMovies());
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
