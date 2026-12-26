import { getParentalConfig, isCategoryLocked, setParentalPin, verifyParentalPin } from "../api/playlist-store.js";
import { t } from "../i18n.js";
import { escapeHtml } from "../utils/html.js";

/**
 * Open a PIN modal with a specific mode:
 *   - "verify" : verify current PIN to unlock a category / action (default)
 *   - "set"    : set a new PIN (no current PIN required)
 *   - "change" : change existing PIN (requires current PIN first)
 *   - "remove" : remove PIN (requires current PIN first)
 *
 * profileId is passed through so PINs are scoped per profile.
 */
export function openPinModal(ctx, onUnlocked, options = {}) {
    const mode = options.mode || "verify";
    const profileId = options.profileId || null;
    const cfg = getParentalConfig(null, profileId);
    const hasPin = Boolean(cfg.pin);

    let title;
    let prompt;
    if (mode === "set") {
        title = options.title || t("setPinTitle");
        prompt = options.prompt || t("setPinPrompt");
    } else if (mode === "change") {
        title = options.title || t("changePinTitle");
        prompt = options.prompt || t("changePinPrompt");
    } else if (mode === "remove") {
        title = options.title || t("removePinTitle");
        prompt = options.prompt || t("removePinPrompt");
    } else {
        title = options.title || t("enterPinTitle");
        prompt = options.prompt || t("enterPinPrompt");
    }

    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.setAttribute("data-focus-scope", "true");

    let step = mode === "change" ? "current" : "single";

    function renderPinField(stepName) {
        if (stepName === "current") {
            return `<input id="inp-pin-current" class="tv-input" type="password" maxlength="8" placeholder="${escapeHtml(t("currentPin"))}" data-focusable data-autofocus="true" />`;
        }
        const ph = stepName === "set" || stepName === "new" ? t("newPinPlaceholder") : t("enterPinPlaceholder");
        return `<input id="inp-pin-check" class="tv-input" type="password" maxlength="8" placeholder="${escapeHtml(ph)}" data-focusable data-autofocus="true" />`;
    }

    function renderPinActions(stepName) {
        if (stepName === "current") {
            return `
                <button id="btn-pin-next" class="btn btn-primary" data-focusable>${escapeHtml(t("continue"))}</button>
                <button id="btn-pin-cancel" class="btn btn-secondary" data-focusable>${escapeHtml(t("close"))}</button>
            `;
        }
        if (mode === "set" || mode === "change") {
            return `
                <button id="btn-pin-ok" class="btn btn-primary" data-focusable>${escapeHtml(t("savePin"))}</button>
                <button id="btn-pin-cancel" class="btn btn-secondary" data-focusable>${escapeHtml(t("close"))}</button>
            `;
        }
        if (mode === "remove") {
            return `
                <button id="btn-pin-ok" class="btn btn-primary" style="background:var(--danger);color:#fff;" data-focusable>${escapeHtml(t("removePin"))}</button>
                <button id="btn-pin-cancel" class="btn btn-secondary" data-focusable>${escapeHtml(t("close"))}</button>
            `;
        }
        return `
            <button id="btn-pin-ok" class="btn btn-primary" data-focusable>${escapeHtml(t("unlock"))}</button>
            <button id="btn-pin-cancel" class="btn btn-secondary" data-focusable>${escapeHtml(t("close"))}</button>
        `;
    }

    backdrop.innerHTML = `
        <div class="modal-card" style="width:620px;flex-direction:column;gap:20px;">
            <h2 id="pin-modal-title" style="font-size:32px;font-weight:700;">${escapeHtml(title)}</h2>
            <p id="pin-modal-prompt" style="color:var(--text-secondary);font-size:20px;">${escapeHtml(prompt)}</p>
            <div id="pin-modal-fields">
                ${renderPinField(step)}
            </div>
            <div id="pin-err" class="error-banner" style="display:none;margin-top:0;">${escapeHtml(t("wrongPin"))}</div>
            <div id="pin-modal-actions" style="display:flex;gap:14px;">
                ${renderPinActions(step)}
            </div>
        </div>
    `;

    const close = () => {
        backdrop.remove();
        ctx.focus.popScope();
    };

    const setErrVisible = (visible) => {
        const el = backdrop.querySelector("#pin-err");
        if (el) el.style.display = visible ? "block" : "none";
    };

    function submit() {
        if (step === "current") {
            const curInp = backdrop.querySelector("#inp-pin-current");
            const val = curInp ? curInp.value : "";
            if (!verifyParentalPin(val, null, profileId)) {
                setErrVisible(true);
                return;
            }
            step = "new";
            const fieldsEl = backdrop.querySelector("#pin-modal-fields");
            const actionsEl = backdrop.querySelector("#pin-modal-actions");
            const titleEl = backdrop.querySelector("#pin-modal-title");
            const promptEl = backdrop.querySelector("#pin-modal-prompt");
            if (fieldsEl) fieldsEl.innerHTML = renderPinField("new");
            if (actionsEl) actionsEl.innerHTML = renderPinActions("new");
            if (titleEl) titleEl.textContent = mode === "change" ? t("changePinTitle") : t("removePinTitle");
            if (promptEl) promptEl.textContent = mode === "change" ? t("changePinPrompt") : t("removePinPrompt");
            setErrVisible(false);
            bindActions();
            ctx.focus.focusFirst(backdrop);
            return;
        }

        const checkInp = backdrop.querySelector("#inp-pin-check");
        const val = checkInp ? checkInp.value : "";
        if (!val && mode !== "remove") {
            setErrVisible(true);
            return;
        }

        if (mode === "set") {
            setParentalPin(val, null, profileId);
            backdrop.remove();
            ctx.focus.popScope();
            onUnlocked({ pinSet: true });
            return;
        }

        if (mode === "change") {
            setParentalPin(val, null, profileId);
            backdrop.remove();
            ctx.focus.popScope();
            onUnlocked({ pinChanged: true });
            return;
        }

        if (mode === "remove") {
            if (hasPin && !verifyParentalPin(val, null, profileId)) {
                setErrVisible(true);
                return;
            }
            setParentalPin("", null, profileId);
            backdrop.remove();
            ctx.focus.popScope();
            onUnlocked({ pinRemoved: true });
            return;
        }

        if (verifyParentalPin(val, null, profileId)) {
            backdrop.remove();
            ctx.focus.popScope();
            onUnlocked();
        } else {
            setErrVisible(true);
        }
    }

    function bindActions() {
        const cancelBtn = backdrop.querySelector("#btn-pin-cancel");
        if (cancelBtn) cancelBtn.addEventListener("click", close);
        const okBtn = backdrop.querySelector("#btn-pin-ok") || backdrop.querySelector("#btn-pin-next");
        if (okBtn) okBtn.addEventListener("click", submit);
        backdrop.querySelectorAll("input[type=password]").forEach((inp) => {
            inp.addEventListener("keydown", (e) => {
                if (e.key === "Enter") submit();
            });
        });
    }

    bindActions();
    document.body.appendChild(backdrop);
    ctx.focus.pushScope(backdrop);
}

/**
 * Verify PIN for unlocking a category.
 */
export function guardCategoryAccess(catId, ctx, onUnlocked, profileId = null) {
    if (!isCategoryLocked(catId, null, profileId)) {
        onUnlocked();
        return;
    }
    openPinModal(ctx, onUnlocked, { mode: "verify", profileId });
}

/**
 * Require current PIN before running onUnlocked. If no PIN is set, runs immediately.
 */
export function requireCurrentPin(ctx, onUnlocked, profileId = null, options = {}) {
    const mode = options.mode || "verify";
    const cfg = getParentalConfig(null, profileId);
    if (!cfg.pin && mode !== "set") {
        onUnlocked();
        return;
    }
    openPinModal(ctx, onUnlocked, {
        mode,
        profileId,
        title: options.title,
        prompt: options.prompt
    });
}

/**
 * Check whether a PIN is currently set for the given profile scope.
 */
export function hasParentalPin(profileId = null) {
    const cfg = getParentalConfig(null, profileId);
    return Boolean(cfg.pin);
}
