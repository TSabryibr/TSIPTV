import {
    getCatalogPreferences,
    setKidsAllowedCategories,
    toggleKidsAllowedCategory
} from "../api/catalog-preferences.js";
import { t } from "../i18n.js";
import { escapeHtml } from "../utils/html.js";

const KIDS_REGEX = /\b(kids|children|cartoon|anime|junior|nick|disney|mbc3|spacetoon|اطفال|أطفال|كرتون)\b/i;

export function openKidsCategoriesModal(ctx, { onDone } = {}) {
    const profileId = (ctx.store.config && ctx.store.config.id) || null;
    if (!profileId) return;

    let activeTab = "live";

    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.setAttribute("data-focus-scope", "true");

    const close = () => {
        backdrop.remove();
        ctx.focus.popScope();
        if (onDone) onDone();
    };
    backdrop._onCancel = () => {
        if (onDone) onDone();
    };

    function getCategoriesForTab(tab) {
        const categories = (ctx.store.data && ctx.store.data.categories) || {};
        if (tab === "vod") return categories.vod || [];
        if (tab === "series") return categories.series || [];
        return categories.live || [];
    }

    function render(focusSel = null) {
        const prefs = getCatalogPreferences(null, profileId);
        const allowed = new Set((prefs.kidsAllowedCategories && prefs.kidsAllowedCategories[activeTab]) || []);
        const cats = getCategoriesForTab(activeTab);

        backdrop.innerHTML = `
            <div class="modal-card" style="width:1080px;max-height:880px;flex-direction:column;gap:18px;">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                    <div>
                        <h2 style="font-size:30px;font-weight:700;">${escapeHtml(t("kidsAllowedTitle"))}</h2>
                        <p style="font-size:17px;color:var(--text-secondary);margin-top:4px;">${escapeHtml(t("kidsAllowedHint"))}</p>
                    </div>
                    <div style="display:flex;gap:10px;">
                        <button id="btn-kids-auto" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("kidsAutoSelect"))}</button>
                        <button id="btn-kids-close" class="btn btn-primary btn-sm" data-focusable data-autofocus="true">${escapeHtml(t("close"))}</button>
                    </div>
                </div>

                <div style="display:flex;gap:10px;">
                    <button class="btn btn-sm ${activeTab === "live" ? "btn-primary" : "btn-secondary"}" data-kids-tab="live" data-focusable>${escapeHtml(t("liveTv"))}</button>
                    <button class="btn btn-sm ${activeTab === "vod" ? "btn-primary" : "btn-secondary"}" data-kids-tab="vod" data-focusable>${escapeHtml(t("movies"))}</button>
                    <button class="btn btn-sm ${activeTab === "series" ? "btn-primary" : "btn-secondary"}" data-kids-tab="series" data-focusable>${escapeHtml(t("series"))}</button>
                </div>

                <div style="display:flex;flex-direction:column;gap:10px;overflow-y:auto;padding-right:6px;">
                    ${
                        cats.length === 0
                            ? `<div style="color:var(--text-muted);font-size:20px;padding:18px;">${escapeHtml(t("noItemsFound"))}</div>`
                            : cats
                                  .map((c, idx) => {
                                      const on = allowed.has(String(c.id));
                                      return `
                                        <button class="btn ${on ? "btn-primary" : "btn-secondary"}" style="justify-content:space-between;padding:14px 20px;" data-kids-cat="${idx}" data-focusable>
                                            <span>${escapeHtml(c.name)}</span>
                                            <span>${on ? escapeHtml(t("allowedBadge")) : escapeHtml(t("blockedBadge"))}</span>
                                        </button>
                                      `;
                                  })
                                  .join("")
                    }
                </div>
            </div>
        `;

        backdrop.querySelector("#btn-kids-close").addEventListener("click", close);

        backdrop.querySelector("#btn-kids-auto").addEventListener("click", () => {
            try {
                const matched = cats.filter((c) => KIDS_REGEX.test(c.name || "")).map((c) => String(c.id));
                setKidsAllowedCategories(activeTab, matched, null, profileId);
                ctx.showToast(t("kidsAutoMatched", { count: matched.length }));
            } catch {
                ctx.showToast(t("storageFull"));
            }
            render("#btn-kids-auto");
        });

        backdrop.querySelectorAll("[data-kids-tab]").forEach((btn) => {
            btn.addEventListener("click", () => {
                activeTab = btn.dataset.kidsTab;
                render(`[data-kids-tab="${activeTab}"]`);
            });
        });

        backdrop.querySelectorAll("[data-kids-cat]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const idx = Number(btn.dataset.kidsCat);
                const cat = cats[idx];
                if (!cat) return;
                try {
                    toggleKidsAllowedCategory(activeTab, String(cat.id), null, profileId);
                } catch {
                    ctx.showToast(t("storageFull"));
                }
                render(`[data-kids-cat="${idx}"]`);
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
