import { getParentalConfig, isCategoryLocked, verifyParentalPin } from "../api/playlist-store.js";
import { t } from "../i18n.js";
import { escapeHtml } from "../utils/html.js";

function openPinModal(ctx, onUnlocked, profileId = null) {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.setAttribute("data-focus-scope", "true");
    backdrop.innerHTML = `
        <div class="modal-card" style="width:620px;flex-direction:column;gap:20px;">
            <h2 style="font-size:32px;font-weight:700;">${escapeHtml(t("enterPinTitle"))}</h2>
            <p style="color:var(--text-secondary);font-size:20px;">${escapeHtml(t("enterPinPrompt"))}</p>
            <input id="inp-pin-check" class="tv-input" type="password" maxlength="8" placeholder="••••" data-focusable data-autofocus="true" />
            <div id="pin-err" class="error-banner" style="display:none;margin-top:0;">${escapeHtml(t("wrongPin"))}</div>
            <div style="display:flex;gap:14px;">
                <button id="btn-pin-ok" class="btn btn-primary" data-focusable>${escapeHtml(t("unlock"))}</button>
                <button id="btn-pin-cancel" class="btn btn-secondary" data-focusable>${escapeHtml(t("close"))}</button>
            </div>
        </div>
    `;

    const close = () => {
        backdrop.remove();
        ctx.focus.popScope();
    };

    const submit = () => {
        const val = backdrop.querySelector("#inp-pin-check").value;
        if (verifyParentalPin(val, null, profileId)) {
            backdrop.remove();
            ctx.focus.popScope();
            onUnlocked();
        } else {
            backdrop.querySelector("#pin-err").style.display = "block";
        }
    };

    backdrop.querySelector("#btn-pin-ok").addEventListener("click", submit);
    backdrop.querySelector("#btn-pin-cancel").addEventListener("click", close);
    document.body.appendChild(backdrop);
    ctx.focus.pushScope(backdrop);
}

export function guardCategoryAccess(catId, ctx, onUnlocked) {
    if (!isCategoryLocked(catId)) {
        onUnlocked();
        return;
    }
    openPinModal(ctx, onUnlocked);
}

export function requireCurrentPin(ctx, onUnlocked, profileId = null) {
    const cfg = getParentalConfig(null, profileId);
    if (!cfg.pin) {
        onUnlocked();
        return;
    }
    openPinModal(ctx, onUnlocked, profileId);
}
