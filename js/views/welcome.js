import {
    PlaylistStore,
    deleteProfile,
    getActiveProfileId,
    getProfiles,
    setActiveProfileId
} from "../api/playlist-store.js";
import { t } from "../i18n.js";
import { escapeHtml } from "../utils/html.js";
import { renderBrandLogo } from "../utils/logo.js";
import { requireCurrentPin } from "./pin-modal.js";

export function renderWelcomeView(container, ctx) {
    let loadingId = null;
    let errorMsg = "";

    function confirmDeleteProfile(profile) {
        requireCurrentPin(
            ctx,
            () => {
                const backdrop = document.createElement("div");
                backdrop.className = "modal-backdrop";
                backdrop.setAttribute("data-focus-scope", "true");
                backdrop.innerHTML = `
                    <div class="modal-card" style="width:640px;flex-direction:column;gap:20px;">
                        <h2 style="font-size:32px;font-weight:700;">${escapeHtml(t("deleteProfile"))}?</h2>
                        <p style="color:var(--text-secondary);font-size:22px;">
                            ${escapeHtml(t("deleteConfirmPrompt", { name: profile.name }))}
                        </p>
                        <div style="display:flex;gap:14px;">
                            <button id="btn-del-yes" class="btn btn-primary" style="background:var(--danger);color:#fff;" data-focusable>${escapeHtml(t("deleteProfile"))}</button>
                            <button id="btn-del-no" class="btn btn-secondary" data-focusable data-autofocus="true">${escapeHtml(t("close"))}</button>
                        </div>
                    </div>
                `;
                const close = () => {
                    backdrop.remove();
                    ctx.focus.popScope();
                };
                backdrop.querySelector("#btn-del-yes").addEventListener("click", () => {
                    backdrop.remove();
                    ctx.focus.popScope();
                    deleteProfile(profile.id);
                    if (ctx.store.config && ctx.store.config.id === profile.id) {
                        ctx.store.config = null;
                    }
                    render();
                });
                backdrop.querySelector("#btn-del-no").addEventListener("click", close);
                document.body.appendChild(backdrop);
                ctx.focus.pushScope(backdrop);
            },
            profile.id,
            { title: t("deleteProfile"), prompt: t("enterPinForDelete") }
        );
    }

    async function openProfile(profile) {
        if (loadingId) return;
        loadingId = profile.id;
        errorMsg = "";
        render();

        try {
            // Validate/load first; only set active profile on success
            const cached = await ctx.store.loadCached(profile);
            if (cached) {
                setActiveProfileId(profile.id);
                ctx.store.config = profile;
                ctx.navigate("home");
                const openedId = profile.id;
                const bgStore = new PlaylistStore();
                bgStore
                    .loadFromConfig(profile)
                    .then((fresh) => {
                        if (getActiveProfileId() !== openedId) return;
                        ctx.store.data = fresh;
                        ctx.store.config = profile;
                        if (ctx.currentView === "home") {
                            ctx.navigate("home");
                        }
                    })
                    .catch(() => {
                        if (getActiveProfileId() === openedId) {
                            ctx.showToast(t("offlineCached"));
                        }
                    });
                return;
            }
            await ctx.store.loadFromConfig(profile);
            setActiveProfileId(profile.id);
            ctx.store.config = profile;
            ctx.navigate("home");
        } catch (err) {
            loadingId = null;
            errorMsg = err.message || t("failedToLoadPlaylist");
            render();
        }
    }

    function render() {
        const profiles = getProfiles();
        const activeId = getActiveProfileId();

        container.innerHTML = `
            <div class="top-bar">
                <div class="brand">
                    ${renderBrandLogo(42)}
                    <span>${escapeHtml(t("appName"))}</span>
                </div>
                <div class="top-actions">
                    <button class="btn btn-secondary btn-sm" id="btn-lang" data-focusable>${escapeHtml(t("languageBtn"))}</button>
                </div>
            </div>
            <div class="home-content" style="justify-content:center;align-items:center;text-align:center;gap:32px;">
                <div style="display:flex;flex-direction:column;align-items:center;gap:14px;max-width:840px;">
                    ${renderBrandLogo(88)}
                    <h1 style="font-size:48px;font-weight:800;letter-spacing:0.02em;">${escapeHtml(t("welcomeTitle"))}</h1>
                    <p style="font-size:24px;color:var(--text-secondary);">${escapeHtml(t("welcomeSubtitle"))}</p>
                </div>

                ${errorMsg ? `<div class="error-banner" style="max-width:720px;">${escapeHtml(errorMsg)}</div>` : ""}

                <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:24px;width:100%;max-width:1400px;">
                    ${profiles
                        .map((p, idx) => {
                            const isLoading = loadingId === p.id;
                            const isActive = p.id === activeId;
                            return `
                            <div class="panel" style="width:360px;padding:28px;gap:18px;text-align:left;${isActive ? "border-color:var(--accent);" : ""}">
                                <div style="display:flex;justify-content:space-between;align-items:center;">
                                    <span class="brand-badge">${escapeHtml(p.type.toUpperCase())}</span>
                                    ${isActive ? `<span style="color:var(--accent);font-size:16px;font-weight:700;">${escapeHtml(t("activeBadge"))}</span>` : ""}
                                </div>
                                <div style="font-size:26px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                                    ${escapeHtml(p.name)}
                                </div>
                                <div style="display:flex;gap:12px;margin-top:auto;">
                                    <button class="btn btn-primary" style="flex:1;" data-open-idx="${idx}" data-focusable ${idx === 0 ? 'data-autofocus="true"' : ""} ${loadingId ? "disabled" : ""}>
                                        ${isLoading ? escapeHtml(t("connecting")) : escapeHtml(t("openPlaylist"))}
                                    </button>
                                    <button class="btn btn-secondary btn-sm" data-del-idx="${idx}" data-focusable ${loadingId ? "disabled" : ""}>
                                        ${escapeHtml(t("deleteProfile"))}
                                    </button>
                                </div>
                            </div>
                        `;
                        })
                        .join("")}

                    <button id="btn-add-playlist" class="hub-card" style="width:360px;min-height:210px;align-items:center;justify-content:center;text-align:center;border:2px dashed var(--accent);" data-focusable ${profiles.length === 0 ? 'data-autofocus="true"' : ""}>
                        <div style="font-size:44px;color:var(--accent);margin-bottom:8px;">+</div>
                        <div class="hub-card-title" style="font-size:26px;">${escapeHtml(t("addNewPlaylist"))}</div>
                    </button>

                    <button id="btn-try-demo" class="hub-card" style="width:360px;min-height:210px;align-items:center;justify-content:center;text-align:center;" data-focusable>
                        <div style="font-size:40px;margin-bottom:8px;">▶</div>
                        <div class="hub-card-title" style="font-size:26px;">${escapeHtml(t("tryDemo"))}</div>
                        <div class="hub-card-meta">${escapeHtml(t("demoSubtitle"))}</div>
                    </button>
                </div>
            </div>
        `;

        container.querySelector("#btn-lang").addEventListener("click", () => {
            ctx.toggleLanguage();
            render();
        });

        container.querySelector("#btn-add-playlist").addEventListener("click", () => {
            ctx.navigate("setup", { createNew: true });
        });

        container.querySelector("#btn-try-demo").addEventListener("click", async () => {
            try {
                await ctx.connectPlaylist({
                    id: "demo-fta-profile",
                    type: "demo",
                    name: "Free Demo"
                });
                ctx.navigate("home");
            } catch (err) {
                errorMsg = err.message || "Failed to load demo";
                render();
            }
        });

        container.querySelectorAll("[data-open-idx]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const p = profiles[Number(btn.dataset.openIdx)];
                if (p) openProfile(p);
            });
        });

        container.querySelectorAll("[data-del-idx]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const p = profiles[Number(btn.dataset.delIdx)];
                if (p) confirmDeleteProfile(p);
            });
        });

        ctx.focus.focusFirst(container);
    }

    render();
}