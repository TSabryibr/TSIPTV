import {
    applyCategoryPreferences,
    getCatalogPreferences,
    isItemHidden,
    toggleHiddenItem,
    unhideAllItems
} from "../api/catalog-preferences.js";
import {
    getActiveProfileId,
    getParentalConfig,
    isCategoryLocked,
    isFavorite,
    toggleCategoryLock,
    toggleFavorite
} from "../api/playlist-store.js";
import { loadXtreamShortEpg } from "../api/xtream.js";
import { getXmltvNowNext, loadXmltvEpg } from "../api/xmltv.js";
import { t } from "../i18n.js";
import { escapeHtml } from "../utils/html.js";
import { openCategoryManagerModal } from "./category-manager-modal.js";
import { guardCategoryAccess, requireCurrentPin } from "./pin-modal.js";

const WINDOW_CHUNK = 100;

export function renderLiveView(container, ctx) {
    const rawCategories = ctx.store.data.categories.live;
    const allChannels = ctx.store.data.channels;
    const cfg = ctx.store.config;
    const profileId = (cfg && cfg.id) || getActiveProfileId();
    const isKids = Boolean(cfg && cfg.isKidsMode);
    let selectedCatId = "all";
    let searchQuery = "";
    let showHidden = false;
    let visibleLimit = WINDOW_CHUNK;
    let activeChannel = null;
    let searchTimer = null;
    let previewTimer = null;
    let xmltvMapPromise = null;
    const epgCache = new Map();

    const effectiveEpgUrl = (cfg && cfg.epgUrl) || ctx.store.data.epgUrl || "";
    if (cfg && cfg.epgEnabled !== false && effectiveEpgUrl) {
        xmltvMapPromise = loadXmltvEpg(effectiveEpgUrl, fetch, 20000, profileId);
    }

    function getCategories() {
        const prefs = getCatalogPreferences(null, profileId);
        return [
            { id: "all", name: t("allChannels") },
            { id: "favorites", name: `★ ${t("favorites")}` },
            ...applyCategoryPreferences(rawCategories, "live", prefs, false, ctx.store.config)
        ];
    }

    function getFilteredChannels() {
        const q = searchQuery.trim().toLowerCase();
        const prefs = getCatalogPreferences(null, profileId);
        return allChannels.filter((ch) => {
            if (!showHidden && isItemHidden("live", ch.id, ch.categoryId, prefs, ctx.store.config)) return false;
            if (isKids && isItemHidden("live", ch.id, ch.categoryId, prefs, ctx.store.config)) return false;
            if (selectedCatId === "favorites") {
                if (!isFavorite("live", ch.id) || isCategoryLocked(ch.categoryId)) return false;
            } else if (selectedCatId === "all") {
                if (isCategoryLocked(ch.categoryId)) return false;
            } else if (ch.categoryId !== selectedCatId) {
                return false;
            }
            if (q && !ch.name.toLowerCase().includes(q)) return false;
            return true;
        });
    }

    async function loadEpgFor(ch) {
        const epgBox = container.querySelector("#live-epg-box");
        if (!epgBox || !ch) return;
        const cfg = ctx.store.config;
        if (xmltvMapPromise && (!cfg || cfg.type !== "xtream" || !ch.streamId || cfg.epgUrl)) {
            const mapRes = await xmltvMapPromise;
            const offsetHrs = cfg && cfg.epgOffsetHours !== undefined ? cfg.epgOffsetHours : null;
            const epg = getXmltvNowNext(mapRes, { tvgId: ch.tvgId, name: ch.name }, Math.floor(Date.now() / 1000), offsetHrs);
            if (activeChannel && activeChannel.id === ch.id && (epg.now || epg.next)) {
                renderEpgBox(epgBox, epg);
                return;
            }
        }
        if (!cfg || cfg.type !== "xtream" || !ch.streamId) {
            epgBox.innerHTML = `<div style="color:var(--text-muted);font-size:18px;">${escapeHtml(t("noEpg"))}</div>`;
            return;
        }
        if (epgCache.has(ch.id)) {
            renderEpgBox(epgBox, epgCache.get(ch.id));
            return;
        }
        epgBox.innerHTML = `<div style="color:var(--text-secondary);font-size:18px;">${escapeHtml(t("loadingInfo"))}</div>`;
        try {
            const epg = await loadXtreamShortEpg(ctx.store.config, ch.streamId, 6);
            epgCache.set(ch.id, epg);
            if (activeChannel && activeChannel.id === ch.id) {
                renderEpgBox(epgBox, epg);
            }
        } catch {
            epgBox.innerHTML = `<div style="color:var(--text-muted);font-size:18px;">${escapeHtml(t("noEpg"))}</div>`;
        }
    }

    function renderEpgBox(el, epg) {
        if (!epg || (!epg.now && !epg.next)) {
            el.innerHTML = `<div style="color:var(--text-muted);font-size:18px;">${escapeHtml(t("noEpg"))}</div>`;
            return;
        }
        let nowPct = 0;
        if (epg.now && epg.now.startTimestamp && epg.now.stopTimestamp > epg.now.startTimestamp) {
            const nowSec = Math.floor(Date.now() / 1000);
            nowPct = Math.min(
                100,
                Math.max(
                    0,
                    Math.round(
                        ((nowSec - epg.now.startTimestamp) /
                            (epg.now.stopTimestamp - epg.now.startTimestamp)) *
                            100
                    )
                )
            );
        }
        el.innerHTML = `
            ${epg.stale ? `<div style="color:var(--accent);font-size:15px;margin-bottom:4px;">${escapeHtml(t("epgStaleNotice"))}</div>` : ""}
            ${epg.now ? `<div class="epg-row"><span class="epg-tag">${escapeHtml(t("nowPlaying"))}</span><span>${escapeHtml(epg.now.title)} <small style="color:var(--text-muted);">${escapeHtml(epg.now.start)} - ${escapeHtml(epg.now.end)}</small></span></div>` : ""}
            ${nowPct > 0 ? `<div class="progress-bar-track" style="height:5px;border-radius:999px;overflow:hidden;"><div class="progress-bar-fill" style="width:${nowPct}%"></div></div>` : ""}
            ${epg.next ? `<div class="epg-row"><span class="epg-tag">${escapeHtml(t("nextUp"))}</span><span style="color:var(--text-secondary);">${escapeHtml(epg.next.title)} <small style="color:var(--text-muted);">${escapeHtml(epg.next.start)} - ${escapeHtml(epg.next.end)}</small></span></div>` : ""}
        `;
    }

    function updateFavoriteBadgeInPlace(channelId, isFav) {
        const row = container.querySelector(`[data-ch-id="${CSS.escape(channelId)}"]`);
        if (!row) return;
        const existing = row.querySelector(".fav-badge");
        if (isFav && !existing) {
            const badge = document.createElement("span");
            badge.className = "fav-badge";
            badge.textContent = "★";
            row.appendChild(badge);
        } else if (!isFav && existing) {
            existing.remove();
        }
    }

    function startMiniPreview(ch) {
        if (previewTimer) clearTimeout(previewTimer);
        if (!ch) {
            ctx.player.close();
            document.body.classList.remove("preview-active");
            return;
        }
        previewTimer = setTimeout(() => {
            const box = container.querySelector("#live-preview-box");
            if (!box || !document.contains(box)) return;
            const r = box.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) return;
            const rect = {
                x: Math.round(r.left),
                y: Math.round(r.top),
                width: Math.round(r.width),
                height: Math.round(r.height)
            };
            let triedFallback = false;
            let triedFallback2 = false;
            document.body.classList.add("preview-active");
            ctx.player.setCallbacks({
                onError: () => {
                    if (!triedFallback && ch.fallbackUrl) {
                        triedFallback = true;
                        ctx.player.openAndPlay(ch.fallbackUrl, 0, rect);
                        return;
                    }
                    if (!triedFallback2 && ch.fallbackUrl2) {
                        triedFallback2 = true;
                        ctx.player.openAndPlay(ch.fallbackUrl2, 0, rect);
                        return;
                    }
                    ctx.player.close();
                    document.body.classList.remove("preview-active");
                }
            });
            ctx.player.openAndPlay(ch.streamUrl, 0, rect);
        }, 450);
    }

    function updateDetailPanel() {
        const detail = container.querySelector("#live-detail-pane");
        if (!detail) return;
        if (!activeChannel) {
            startMiniPreview(null);
            detail.innerHTML = `<div style="color:var(--text-secondary);">${escapeHtml(t("noChannels"))}</div>`;
            return;
        }
        const fav = isFavorite("live", activeChannel.id);
        detail.innerHTML = `
            <div id="live-preview-box" class="live-preview-box">${escapeHtml(t("previewLive"))}</div>
            <div style="display:flex;align-items:center;gap:16px;">
                <img style="width:72px;height:54px;object-fit:contain;background:#0b0d12;border-radius:8px;padding:4px;" src="${escapeHtml(activeChannel.logo || "")}" alt="" onerror="this.style.display='none'" />
                <h2 style="font-size:32px;font-weight:700;">${escapeHtml(activeChannel.name)}</h2>
            </div>
            <div id="live-epg-box" class="epg-box"></div>
            <div style="display:flex;gap:14px;flex-wrap:wrap;">
                <button id="btn-watch-live" class="btn btn-primary" data-focusable>${escapeHtml(t("watchFullscreen"))}</button>
                <button id="btn-preview-live" class="btn btn-secondary" data-focusable>${escapeHtml(t("previewLive"))}</button>
                <button id="btn-fav-live" class="btn btn-secondary" data-focusable>${escapeHtml(fav ? t("removeFavorite") : t("addFavorite"))}</button>
                ${!isKids ? `<button id="btn-hide-live" class="btn btn-secondary" data-focusable>${escapeHtml(t("hideChannel"))}</button>` : ""}
            </div>
        `;
        const filtered = getFilteredChannels();
        detail.querySelector("#btn-watch-live").addEventListener("click", () => {
            startMiniPreview(null);
            const idx = Math.max(0, filtered.indexOf(activeChannel));
            ctx.playMedia({
                id: activeChannel.id,
                streamId: activeChannel.streamId,
                tvArchive: activeChannel.tvArchive,
                type: "live",
                title: activeChannel.name,
                poster: activeChannel.logo,
                streamUrl: activeChannel.streamUrl,
                fallbackUrl: activeChannel.fallbackUrl,
                fallbackUrl2: activeChannel.fallbackUrl2,
                channelList: filtered,
                channelIndex: idx,
                tvgId: activeChannel.tvgId
            });
        });
        detail.querySelector("#btn-preview-live").addEventListener("click", () => {
            startMiniPreview(activeChannel);
        });
        const hideBtn = detail.querySelector("#btn-hide-live");
        if (hideBtn) {
            hideBtn.addEventListener("click", () => {
                try {
                    toggleHiddenItem("live", activeChannel.id, null, profileId);
                    activeChannel = null;
                    render();
                } catch {
                    ctx.showToast(t("storageFull"));
                }
            });
        }
        const favBtn = detail.querySelector("#btn-fav-live");
        favBtn.addEventListener("click", () => {
            try {
                const added = toggleFavorite("live", activeChannel.id);
                favBtn.textContent = added ? t("removeFavorite") : t("addFavorite");
                updateFavoriteBadgeInPlace(activeChannel.id, added);
                if (selectedCatId === "favorites" && !added) {
                    activeChannel = null;
                    renderChannelListOnly(false);
                }
            } catch {
                ctx.showToast(t("storageFull"));
            }
        });
        loadEpgFor(activeChannel);
    }

    function bindChannelRows(pane, filtered, startIdx) {
        pane.querySelectorAll("[data-ch-idx]").forEach((btn) => {
            const idx = Number(btn.dataset.chIdx);
            if (idx < startIdx) return;
            const ch = filtered[idx];
            btn.addEventListener("focus", () => {
                if (activeChannel !== ch) {
                    activeChannel = ch;
                    updateDetailPanel();
                }
                if (idx >= visibleLimit - 12 && visibleLimit < filtered.length) {
                    appendMoreChannels(filtered);
                }
            });
            btn.addEventListener("click", () => {
                startMiniPreview(null);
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
                    channelList: filtered,
                    channelIndex: idx,
                    tvgId: ch.tvgId
                });
            });
        });
    }

    function buildRowHtml(ch, idx) {
        return `
            <button class="channel-row" data-ch-idx="${idx}" data-ch-id="${escapeHtml(ch.id)}" data-focusable ${idx === 0 ? 'data-autofocus="true"' : ""}>
                <img class="channel-logo" src="${escapeHtml(ch.logo || "")}" alt="" onerror="this.style.visibility='hidden'" />
                <span class="channel-name">${idx + 1}. ${escapeHtml(ch.name)}</span>
                ${isFavorite("live", ch.id) ? `<span class="fav-badge">★</span>` : ""}
            </button>
        `;
    }

    function appendMoreChannels(filtered) {
        const pane = container.querySelector("#live-channels");
        if (!pane || visibleLimit >= filtered.length) return;
        const prev = visibleLimit;
        visibleLimit = Math.min(filtered.length, visibleLimit + WINDOW_CHUNK);
        const frag = document.createElement("div");
        frag.innerHTML = filtered.slice(prev, visibleLimit).map((ch, i) => buildRowHtml(ch, prev + i)).join("");
        while (frag.firstElementChild) {
            pane.appendChild(frag.firstElementChild);
        }
        bindChannelRows(pane, filtered, prev);
    }

    function renderChannelListOnly(preserveInputFocus = true) {
        const filtered = getFilteredChannels();
        const slice = filtered.slice(0, visibleLimit);
        const badge = container.querySelector("#live-count-badge");
        if (badge) badge.textContent = String(filtered.length);

        const pane = container.querySelector("#live-channels");
        if (!pane) return;
        if (!activeChannel || !filtered.includes(activeChannel)) {
            activeChannel = slice[0] || null;
        }
        pane.innerHTML =
            slice.length === 0
                ? `<div style="color:var(--text-secondary);padding:20px;">${escapeHtml(t("noChannels"))}</div>`
                : slice.map((ch, idx) => buildRowHtml(ch, idx)).join("");

        bindChannelRows(pane, filtered, 0);
        updateDetailPanel();
        if (!preserveInputFocus) {
            ctx.focus.focusFirst(container);
        }
    }

    function render() {
        const categories = getCategories();
        const filtered = getFilteredChannels();
        const prefs = getCatalogPreferences(null, profileId);
        const hiddenCount = Object.keys(prefs.hiddenItems.live || {}).length;
        const hasPin = Boolean(getParentalConfig().pin);
        const canLock = hasPin && selectedCatId !== "all" && selectedCatId !== "favorites";
        const locked = isCategoryLocked(selectedCatId);

        container.innerHTML = `
            <div class="top-bar">
                <div class="brand">
                    <button id="btn-back" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("back"))}</button>
                    <span>${escapeHtml(t("liveTv"))}</span>
                    <span id="live-count-badge" class="brand-badge">${filtered.length}</span>
                </div>
                <div class="top-actions">
                    ${!isKids ? `<button id="btn-manage-cats" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("manageCategories"))}</button>` : ""}
                    ${!isKids && hiddenCount > 0 ? `<button id="btn-toggle-hidden" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(showHidden ? t("hideHidden") : t("showHiddenCount", { n: hiddenCount }))}</button>` : ""}
                    ${!isKids && showHidden && hiddenCount > 0 ? `<button id="btn-unhide-all" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("unhideAll"))}</button>` : ""}
                    ${canLock ? `<button id="btn-lock-cat" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(locked ? t("unlockCategory") : t("lockCategory"))}</button>` : ""}
                    <input id="inp-live-search" class="tv-input" style="width:320px;padding:10px 16px;" type="text" placeholder="${escapeHtml(t("searchChannels"))}" value="${escapeHtml(searchQuery)}" data-focusable />
                </div>
            </div>
            <div class="browse-shell">
                <div class="cat-rail" id="live-cats">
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
                <div class="channel-pane" id="live-channels"></div>
                <div class="live-detail-pane" id="live-detail-pane"></div>
            </div>
        `;

        container.querySelector("#btn-back").addEventListener("click", () => ctx.navigate("home"));

        const manageBtn = container.querySelector("#btn-manage-cats");
        if (manageBtn) {
            manageBtn.addEventListener("click", () => {
                openCategoryManagerModal(ctx, {
                    type: "live",
                    categories: rawCategories,
                    profileId,
                    onChanged: () => render()
                });
            });
        }

        const hiddenBtn = container.querySelector("#btn-toggle-hidden");
        if (hiddenBtn) {
            hiddenBtn.addEventListener("click", () => {
                showHidden = !showHidden;
                render();
            });
        }

        const unhideAllBtn = container.querySelector("#btn-unhide-all");
        if (unhideAllBtn) {
            unhideAllBtn.addEventListener("click", () => {
                try {
                    unhideAllItems("live", null, profileId);
                    showHidden = false;
                    ctx.showToast(t("unhideAllDone"));
                } catch {
                    ctx.showToast(t("storageFull"));
                }
                render();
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

        const searchEl = container.querySelector("#inp-live-search");
        searchEl.addEventListener("input", (e) => {
            searchQuery = e.target.value;
            visibleLimit = WINDOW_CHUNK;
            if (searchTimer) clearTimeout(searchTimer);
            searchTimer = setTimeout(() => renderChannelListOnly(true), 160);
        });

        const pane = container.querySelector("#live-channels");
        pane.addEventListener("scroll", () => {
            if (pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 240) {
                appendMoreChannels(getFilteredChannels());
            }
        });

        container.querySelectorAll("[data-cat-id]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const targetCat = btn.dataset.catId;
                guardCategoryAccess(targetCat, ctx, () => {
                    selectedCatId = targetCat;
                    visibleLimit = WINDOW_CHUNK;
                    activeChannel = null;
                    render();
                });
            });
        });

        renderChannelListOnly(false);
    }

    let digitBuffer = "";
    let digitTimer = null;
    ctx.onLiveDigit = (digit) => {
        digitBuffer = (digitBuffer + digit).slice(0, 4);
        ctx.showToast(`CH ${digitBuffer}`);
        if (digitTimer) clearTimeout(digitTimer);
        digitTimer = setTimeout(() => {
            const num = Number(digitBuffer);
            digitBuffer = "";
            const filtered = getFilteredChannels();
            if (num >= 1 && num <= filtered.length) {
                const targetCh = filtered[num - 1];
                while (visibleLimit < num && visibleLimit < filtered.length) {
                    appendMoreChannels(filtered);
                }
                const row = container.querySelector(`[data-ch-idx="${num - 1}"]`);
                if (row) ctx.focus.setFocus(row);
                activeChannel = targetCh;
                updateDetailPanel();
            }
        }, 1200);
    };

    render();

    return () => {
        ctx.onLiveDigit = null;
        if (digitTimer) clearTimeout(digitTimer);
        if (previewTimer) clearTimeout(previewTimer);
        ctx.player.close();
        document.body.classList.remove("preview-active");
    };
}
