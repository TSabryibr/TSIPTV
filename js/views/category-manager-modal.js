import {
    applyCategoryPreferences,
    getCatalogPreferences,
    moveCategoryOrder,
    resetCatalogPreferences,
    toggleHiddenCategory,
    togglePinnedCategory
} from "../api/catalog-preferences.js";
import { t } from "../i18n.js";
import { escapeHtml } from "../utils/html.js";

/**
 * Reusable modal to hide/show, pin/unpin, reorder, or reset categories for Live/VOD/Series.
 */
export function openCategoryManagerModal(ctx, { type, categories, profileId, onChanged }) {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.setAttribute("data-focus-scope", "true");

    const close = () => {
        backdrop.remove();
        ctx.focus.popScope();
        if (onChanged) onChanged();
    };

    backdrop._onCancel = () => {
        if (onChanged) onChanged();
    };

    function render(focusSel = null) {
        const prefs = getCatalogPreferences(null, profileId);
        const ordered = applyCategoryPreferences(categories, type, prefs, true);
        const allIds = ordered.map((c) => c.id);

        backdrop.innerHTML = `
            <div class="modal-card" style="width:980px;max-height:880px;flex-direction:column;gap:18px;">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                    <h2 style="font-size:30px;font-weight:700;">${escapeHtml(t("manageCategories"))}</h2>
                    <div style="display:flex;gap:12px;">
                        <button id="btn-cat-reset" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("resetCategories"))}</button>
                        <button id="btn-cat-close" class="btn btn-primary btn-sm" data-focusable data-autofocus="true">${escapeHtml(t("close"))}</button>
                    </div>
                </div>
                <div style="display:flex;flex-direction:column;gap:10px;overflow-y:auto;padding-right:6px;">
                    ${ordered
                        .map((c, idx) => {
                            const isHidden = Boolean(prefs.hiddenCategories[type][c.id]);
                            const isPinned = prefs.pinnedCategories[type].indexOf(c.id) >= 0;
                            const prevPinned = idx > 0 && prefs.pinnedCategories[type].indexOf(ordered[idx - 1].id) >= 0;
                            const nextPinned = idx < ordered.length - 1 && prefs.pinnedCategories[type].indexOf(ordered[idx + 1].id) >= 0;
                            const canUp = idx > 0 && prevPinned === isPinned;
                            const canDown = idx < ordered.length - 1 && nextPinned === isPinned;
                            return `
                            <div class="channel-row" style="justify-content:space-between;${isHidden ? "opacity:0.55;" : ""}">
                                <span class="channel-name">${isPinned ? "📌 " : ""}${escapeHtml(c.name)}</span>
                                <div style="display:flex;gap:8px;flex-shrink:0;">
                                    <button class="btn btn-secondary btn-sm" data-c-pin="${idx}" data-focusable>${escapeHtml(isPinned ? t("unpinCategory") : t("pinCategory"))}</button>
                                    <button class="btn btn-secondary btn-sm" data-c-hide="${idx}" data-focusable>${escapeHtml(isHidden ? t("showCategory") : t("hideCategory"))}</button>
                                    ${canUp ? `<button class="btn btn-secondary btn-sm" data-c-up="${idx}" data-focusable>${escapeHtml(t("moveUp"))}</button>` : ""}
                                    ${canDown ? `<button class="btn btn-secondary btn-sm" data-c-down="${idx}" data-focusable>${escapeHtml(t("moveDown"))}</button>` : ""}
                                </div>
                            </div>
                        `;
                        })
                        .join("")}
                </div>
            </div>
        `;

        backdrop.querySelector("#btn-cat-close").addEventListener("click", close);
        backdrop.querySelector("#btn-cat-reset").addEventListener("click", () => {
            try {
                resetCatalogPreferences(type, null, profileId);
            } catch {
                ctx.showToast(t("storageFull"));
            }
            render("#btn-cat-reset");
        });

        backdrop.querySelectorAll("[data-c-pin]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const idx = Number(btn.dataset.cPin);
                const c = ordered[idx];
                if (!c) return;
                try {
                    togglePinnedCategory(type, c.id, null, profileId);
                } catch {
                    ctx.showToast(t("storageFull"));
                }
                render(`[data-c-pin="${idx}"]`);
            });
        });

        backdrop.querySelectorAll("[data-c-hide]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const idx = Number(btn.dataset.cHide);
                const c = ordered[idx];
                if (!c) return;
                try {
                    toggleHiddenCategory(type, c.id, null, profileId);
                } catch {
                    ctx.showToast(t("storageFull"));
                }
                render(`[data-c-hide="${idx}"]`);
            });
        });

        backdrop.querySelectorAll("[data-c-up]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const idx = Number(btn.dataset.cUp);
                const c = ordered[idx];
                if (!c) return;
                try {
                    moveCategoryOrder(type, c.id, -1, allIds, null, profileId);
                } catch {
                    ctx.showToast(t("storageFull"));
                }
                render(`[data-c-up="${Math.max(1, idx - 1)}"]`);
            });
        });

        backdrop.querySelectorAll("[data-c-down]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const idx = Number(btn.dataset.cDown);
                const c = ordered[idx];
                if (!c) return;
                try {
                    moveCategoryOrder(type, c.id, 1, allIds, null, profileId);
                } catch {
                    ctx.showToast(t("storageFull"));
                }
                render(`[data-c-down="${Math.min(ordered.length - 2, idx + 1)}"]`);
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
