import {
    PlaylistStore,
    deleteProfile,
    getActiveProfileId,
    getDefaultProfileId,
    getPlaylistConfig,
    getProfiles,
    moveProfileOrder,
    recordProfileStatus,
    renameProfile,
    sanitizeErrorMessage,
    sanitizeHost,
    setActiveProfileId,
    setDefaultProfileId
} from "../api/playlist-store.js";
import { t } from "../i18n.js";
import { escapeHtml } from "../utils/html.js";
import { requireCurrentPin } from "./pin-modal.js";

function formatSyncTime(ts) {
    if (!ts) return t("neverSynced");
    try {
        const d = new Date(ts);
        return `${d.toLocaleDateString()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    } catch {
        return String(ts);
    }
}

export function openSourcesModal(ctx, { onSwitched } = {}) {
    let busyId = null;
    let statusError = "";

    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.setAttribute("data-focus-scope", "true");

    const close = () => {
        backdrop.remove();
        ctx.focus.popScope();
    };

    function openRenamePrompt(profile) {
        const promptBd = document.createElement("div");
        promptBd.className = "modal-backdrop";
        promptBd.setAttribute("data-focus-scope", "true");
        promptBd.innerHTML = `
            <div class="modal-card" style="width:620px;flex-direction:column;gap:20px;">
                <h2 style="font-size:30px;font-weight:700;">${escapeHtml(t("renameSource"))}</h2>
                <input id="inp-rename-src" class="tv-input" type="text" value="${escapeHtml(profile.name || "")}" placeholder="${escapeHtml(t("enterNewName"))}" data-focusable data-autofocus="true" />
                <div style="display:flex;gap:14px;">
                    <button id="btn-ren-ok" class="btn btn-primary" data-focusable>${escapeHtml(t("saveName"))}</button>
                    <button id="btn-ren-cancel" class="btn btn-secondary" data-focusable>${escapeHtml(t("cancel"))}</button>
                </div>
            </div>
        `;
        const closePrompt = () => {
            promptBd.remove();
            ctx.focus.popScope();
        };
        promptBd.querySelector("#btn-ren-cancel").addEventListener("click", closePrompt);
        promptBd.querySelector("#btn-ren-ok").addEventListener("click", () => {
            const val = promptBd.querySelector("#inp-rename-src").value.trim();
            if (val) {
                try {
                    renameProfile(profile.id, val);
                    if (ctx.store.config && ctx.store.config.id === profile.id) {
                        ctx.store.config = { ...ctx.store.config, name: val };
                    }
                } catch {
                    ctx.showToast(t("storageFull"));
                }
            }
            closePrompt();
            render();
        });
        document.body.appendChild(promptBd);
        ctx.focus.pushScope(promptBd);
    }

    async function switchToProfile(profile, forceRefresh = false) {
        if (busyId) return;
        const currentCfg = ctx.store.config;
        const switchCore = async () => {
            busyId = profile.id;
            statusError = "";
            render();
            try {
                if (!forceRefresh) {
                    const cached = await ctx.store.loadCached(profile);
                    if (cached) {
                        setActiveProfileId(profile.id);
                        ctx.store.config = profile;
                        close();
                        ctx.showToast(t("sourceSwitched", { name: profile.name }));
                        if (onSwitched) onSwitched();
                        else ctx.navigate("home");

                        const openedId = profile.id;
                        const bgStore = new PlaylistStore();
                        bgStore
                            .loadFromConfig(profile)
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
                                ctx.store.data = fresh;
                                ctx.store.config = profile;
                                if (ctx.currentView === "home") ctx.navigate("home");
                            })
                            .catch((err) => {
                                recordProfileStatus(openedId, { ok: false, error: err });
                                if (getActiveProfileId() === openedId) {
                                    ctx.showToast(t("offlineCached"));
                                }
                            });
                        return;
                    }
                }

                const tempStore = new PlaylistStore();
                const fresh = await tempStore.loadFromConfig(profile);
                setActiveProfileId(profile.id);
                ctx.store.data = fresh;
                ctx.store.config = profile;
                recordProfileStatus(profile.id, {
                    ok: true,
                    counts: {
                        channels: fresh.channels.length,
                        movies: fresh.movies.length,
                        series: fresh.series.length
                    }
                });
                close();
                ctx.showToast(forceRefresh ? t("sourceRefreshed") : t("sourceSwitched", { name: profile.name }));
                if (onSwitched) onSwitched();
                else ctx.navigate("home");
            } catch (err) {
                busyId = null;
                const msg = sanitizeErrorMessage(err);
                recordProfileStatus(profile.id, { ok: false, error: msg });
                statusError = msg;
                render();
            }
        };

        if (currentCfg && currentCfg.isKidsMode && currentCfg.id !== profile.id) {
            requireCurrentPin(ctx, switchCore, currentCfg.id, {
                title: t("kidsModeLabel"),
                prompt: t("enterPinForSettings")
            });
            return;
        }
        await switchCore();
    }

    function render(focusSel = null) {
        const profiles = getProfiles();
        const activeId = getActiveProfileId();
        const defaultId = getDefaultProfileId();
        const activeProf = profiles.find((p) => p.id === activeId);
        const isKids = Boolean(activeProf && activeProf.isKidsMode);

        backdrop.innerHTML = `
            <div class="modal-card" style="width:1280px;max-height:900px;flex-direction:column;gap:20px;">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                    <h2 style="font-size:32px;font-weight:700;">${escapeHtml(t("sourcesTitle"))}</h2>
                    <div style="display:flex;gap:12px;">
                        ${!isKids ? `<button id="btn-src-add" class="btn btn-primary btn-sm" data-focusable>${escapeHtml(t("addSource"))}</button>` : ""}
                        <button id="btn-src-close" class="btn btn-secondary btn-sm" data-focusable data-autofocus="true">${escapeHtml(t("close"))}</button>
                    </div>
                </div>

                ${statusError ? `<div class="error-banner" style="margin-top:0;">${escapeHtml(statusError)}</div>` : ""}

                <div style="display:flex;flex-direction:column;gap:14px;overflow-y:auto;padding-right:6px;">
                    ${profiles
                        .map((p, idx) => {
                            const isActive = p.id === activeId;
                            const isDefault = p.id === defaultId;
                            const isBusy = busyId === p.id;
                            const host = sanitizeHost(p.type === "xtream" ? p.serverUrl : p.m3uUrl);
                            const counts = p.counts
                                ? `${p.counts.channels} ch • ${p.counts.movies} mov • ${p.counts.series} ser`
                                : "";
                            return `
                            <div class="panel" style="padding:20px 24px;gap:12px;${isActive ? "border-color:var(--accent);" : ""}">
                                <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
                                    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                                        <span class="brand-badge">${escapeHtml((p.type || "m3u").toUpperCase())}</span>
                                        <span style="font-size:24px;font-weight:700;">${escapeHtml(p.name)}</span>
                                        ${host ? `<span style="color:var(--text-secondary);font-size:18px;">(${escapeHtml(host)})</span>` : ""}
                                        ${isActive ? `<span style="color:var(--accent);font-size:15px;font-weight:700;">● ${escapeHtml(t("activeBadge"))}</span>` : ""}
                                        ${isDefault ? `<span class="epg-tag">${escapeHtml(t("defaultBadge"))}</span>` : ""}
                                        ${p.isKidsMode ? `<span class="epg-tag">${escapeHtml(t("kidsBadge"))}</span>` : ""}
                                    </div>
                                    <div style="color:var(--text-muted);font-size:16px;">
                                        ${escapeHtml(t("lastUpdated"))}: ${escapeHtml(formatSyncTime(p.lastSyncAt))}
                                        ${counts ? ` • ${escapeHtml(counts)}` : ""}
                                    </div>
                                </div>
                                ${p.lastError ? `<div style="color:#fca5a5;font-size:16px;">${escapeHtml(p.lastError)}</div>` : ""}
                                <div style="display:flex;gap:10px;flex-wrap:wrap;">
                                    <button class="btn btn-primary btn-sm" data-src-open="${idx}" data-focusable ${busyId ? "disabled" : ""}>${escapeHtml(isBusy ? t("connecting") : t("openPlaylist"))}</button>
                                    <button class="btn btn-secondary btn-sm" data-src-refresh="${idx}" data-focusable ${busyId ? "disabled" : ""}>${escapeHtml(t("refreshNow"))}</button>
                                    ${
                                        !isKids
                                            ? `
                                        <button class="btn btn-secondary btn-sm" data-src-rename="${idx}" data-focusable>${escapeHtml(t("renameSource"))}</button>
                                        <button class="btn btn-secondary btn-sm" data-src-edit="${idx}" data-focusable>${escapeHtml(t("editSource"))}</button>
                                        <button class="btn btn-secondary btn-sm" data-src-default="${idx}" data-focusable>${escapeHtml(t("setDefault"))}</button>
                                        ${idx > 0 ? `<button class="btn btn-secondary btn-sm" data-src-up="${idx}" data-focusable>${escapeHtml(t("moveUp"))}</button>` : ""}
                                        ${idx < profiles.length - 1 ? `<button class="btn btn-secondary btn-sm" data-src-down="${idx}" data-focusable>${escapeHtml(t("moveDown"))}</button>` : ""}
                                        <button class="btn btn-secondary btn-sm" data-src-del="${idx}" data-focusable>${escapeHtml(t("deleteProfile"))}</button>
                                    `
                                            : ""
                                    }
                                </div>
                            </div>
                        `;
                        })
                        .join("")}
                </div>
            </div>
        `;

        backdrop.querySelector("#btn-src-close").addEventListener("click", close);
        const addBtn = backdrop.querySelector("#btn-src-add");
        if (addBtn) {
            addBtn.addEventListener("click", () => {
                close();
                ctx.navigate("setup", { createNew: true });
            });
        }

        backdrop.querySelectorAll("[data-src-open]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const p = profiles[Number(btn.dataset.srcOpen)];
                if (p) switchToProfile(p, false);
            });
        });

        backdrop.querySelectorAll("[data-src-refresh]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const p = profiles[Number(btn.dataset.srcRefresh)];
                if (p) switchToProfile(p, true);
            });
        });

        backdrop.querySelectorAll("[data-src-rename]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const p = profiles[Number(btn.dataset.srcRename)];
                if (p) openRenamePrompt(p);
            });
        });

        backdrop.querySelectorAll("[data-src-edit]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const p = profiles[Number(btn.dataset.srcEdit)];
                if (!p) return;
                requireCurrentPin(
                    ctx,
                    () => {
                        close();
                        ctx.navigate("setup", { editProfile: p });
                    },
                    p.id,
                    { title: t("editSource"), prompt: t("enterPinForSettings") }
                );
            });
        });

        backdrop.querySelectorAll("[data-src-default]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const idx = Number(btn.dataset.srcDefault);
                const p = profiles[idx];
                if (!p) return;
                try {
                    setDefaultProfileId(p.id);
                } catch {
                    ctx.showToast(t("storageFull"));
                }
                render(`[data-src-default="${idx}"]`);
            });
        });

        backdrop.querySelectorAll("[data-src-up]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const idx = Number(btn.dataset.srcUp);
                const p = profiles[idx];
                if (p) moveProfileOrder(p.id, -1);
                render(`[data-src-up="${Math.max(1, idx - 1)}"]`);
            });
        });

        backdrop.querySelectorAll("[data-src-down]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const idx = Number(btn.dataset.srcDown);
                const p = profiles[idx];
                if (p) moveProfileOrder(p.id, 1);
                render();
            });
        });

        backdrop.querySelectorAll("[data-src-del]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const p = profiles[Number(btn.dataset.srcDel)];
                if (!p) return;
                requireCurrentPin(
                    ctx,
                    async () => {
                        const wasActive = getActiveProfileId() === p.id;
                        let remaining = [];
                        try {
                            remaining = deleteProfile(p.id);
                        } catch {
                            ctx.showToast(t("storageFull"));
                            return;
                        }
                        if (!wasActive) {
                            render();
                            return;
                        }
                        if (remaining.length === 0) {
                            if (ctx.clearActiveStore) ctx.clearActiveStore();
                            close();
                            ctx.navigate("welcome");
                            return;
                        }
                        const nextActive = getPlaylistConfig() || remaining[0];
                        busyId = nextActive.id;
                        render();
                        try {
                            const cached = await ctx.store.loadCached(nextActive);
                            if (cached) {
                                ctx.store.config = nextActive;
                                close();
                                ctx.showToast(t("sourceSwitched", { name: nextActive.name }));
                                if (onSwitched) onSwitched();
                                else ctx.navigate("home");
                                const bgStore = new PlaylistStore();
                                bgStore
                                    .loadFromConfig(nextActive)
                                    .then((fresh) => {
                                        recordProfileStatus(nextActive.id, {
                                            ok: true,
                                            counts: {
                                                channels: fresh.channels.length,
                                                movies: fresh.movies.length,
                                                series: fresh.series.length
                                            }
                                        });
                                        if (getActiveProfileId() !== nextActive.id) return;
                                        ctx.store.data = fresh;
                                        ctx.store.config = nextActive;
                                        if (ctx.currentView === "home") ctx.navigate("home");
                                    })
                                    .catch((err) => {
                                        recordProfileStatus(nextActive.id, { ok: false, error: err });
                                    });
                                return;
                            }
                            await ctx.store.loadFromConfig(nextActive);
                            ctx.store.config = nextActive;
                            close();
                            ctx.showToast(t("sourceSwitched", { name: nextActive.name }));
                            if (onSwitched) onSwitched();
                            else ctx.navigate("home");
                        } catch (err) {
                            recordProfileStatus(nextActive.id, { ok: false, error: err });
                            if (ctx.clearActiveStore) ctx.clearActiveStore();
                            ctx.showToast(sanitizeErrorMessage(err));
                            close();
                            ctx.navigate("welcome");
                        }
                    },
                    p.id,
                    { title: t("deleteProfile"), prompt: t("enterPinForDelete") }
                );
            });
        });

        const el = focusSel ? backdrop.querySelector(focusSel) : null;
        if (el) ctx.focus.setFocus(el);
        else ctx.focus.focusFirst(backdrop);
    }

    document.body.appendChild(backdrop);
    ctx.focus.pushScope(backdrop);
    render();
}
