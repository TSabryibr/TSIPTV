import {
    getParentalConfig,
    setParentalPin,
    getActiveProfileId
} from "../api/playlist-store.js";
import { t } from "../i18n.js";
import { QrPairingSession } from "../pairing/qr-pairing.js";
import { escapeHtml } from "../utils/html.js";
import { renderBrandLogo } from "../utils/logo.js";
import { requireCurrentPin } from "./pin-modal.js";

export function renderSetupView(container, ctx, params = {}) {
    const isNew = Boolean(params && params.createNew);
    const saved = !isNew && ctx.store.config ? ctx.store.config : {};
    let mode = saved.type === "m3u" ? "m3u" : "xtream";
    let loading = false;
    let errorMsg = "";
    let pairingStatus = t("qrHint");

    let pairing = null;

    function extractHost(rawUrl) {
        try {
            const normalized = /^https?:\/\//i.test(rawUrl) ? rawUrl : `http://${rawUrl}`;
            return new URL(normalized).hostname || "server";
        } catch {
            return "server";
        }
    }

    function updateQrDom() {
        const frameEl = container.querySelector("#qr-frame-box");
        const codeEl = container.querySelector("#qr-code-box");
        const urlEl = container.querySelector("#qr-url-box");
        const statusEl = container.querySelector("#qr-status");
        if (frameEl && pairing) frameEl.innerHTML = pairing.getQrSvg(254);
        if (codeEl && pairing) codeEl.textContent = pairing.code;
        if (urlEl && pairing) urlEl.textContent = pairing.url.split("?")[0];
        if (statusEl) statusEl.textContent = pairingStatus;
    }

    function startNewPairingSession(updateDomOnly = false, statusMessage = null) {
        if (pairing) pairing.stop();
        pairingStatus = statusMessage || t("qrHint");
        let session = null;
        session = new QrPairingSession(
            async (payload) => {
                if (session !== pairing) return;
                ctx.showToast(t("playlistReceived"));
                confirmPairingPayload(payload);
            },
            (statusText, step) => {
                if (session !== pairing) return;
                if (step && step.expired) {
                    startNewPairingSession(true, t("qrRefreshed"));
                    return;
                }
                pairingStatus = statusText || t("qrHint");
                const statusEl = container.querySelector("#qr-status");
                if (statusEl) statusEl.textContent = pairingStatus;
                if (step && step.serverUrl) {
                    const srv = container.querySelector("#inp-server");
                    if (srv) srv.value = step.serverUrl;
                }
                if (step && step.username) {
                    const usr = container.querySelector("#inp-user");
                    if (usr) usr.value = step.username;
                }
                if (statusText) ctx.showToast(statusText);
            }
        );
        pairing = session;
        pairing.start();
        if (updateDomOnly) {
            updateQrDom();
        }
    }

    startNewPairingSession(false);

    function confirmPairingPayload(payload) {
        const rawUrl = payload.type === "xtream" ? payload.serverUrl : payload.m3uUrl;
        const host = extractHost(rawUrl);
        const displayName =
            (payload.name && payload.name.trim()) ||
            (payload.type === "xtream" ? "Xtream" : "M3U");
        const targetLabel = `${displayName} (${host})`;

        const backdrop = document.createElement("div");
        backdrop.className = "modal-backdrop";
        backdrop.setAttribute("data-focus-scope", "true");
        backdrop.innerHTML = `
            <div class="modal-card" style="width:680px;flex-direction:column;gap:20px;">
                <h2 style="font-size:32px;font-weight:700;">${escapeHtml(t("confirmPairingTitle"))}</h2>
                <p style="color:var(--text-secondary);font-size:21px;word-break:break-word;">${escapeHtml(targetLabel)}</p>
                <div style="display:flex;gap:14px;">
                    <button id="btn-pair-ok" class="btn btn-primary" data-focusable data-autofocus="true">${escapeHtml(t("confirmPairingBtn"))}</button>
                    <button id="btn-pair-cancel" class="btn btn-secondary" data-focusable>${escapeHtml(t("cancel"))}</button>
                </div>
            </div>
        `;
        const cancelAndRegenerate = () => {
            backdrop.remove();
            ctx.focus.popScope();
            startNewPairingSession(true);
        };
        backdrop._onCancel = () => {
            startNewPairingSession(true);
        };
        backdrop.querySelector("#btn-pair-ok").addEventListener("click", async () => {
            backdrop.remove();
            ctx.focus.popScope();
            await handleConnect(payload, { fromPairing: true });
        });
        backdrop.querySelector("#btn-pair-cancel").addEventListener("click", cancelAndRegenerate);
        document.body.appendChild(backdrop);
        ctx.focus.pushScope(backdrop);
    }

    async function handleConnect(config, { fromPairing = false } = {}) {
        if (loading) return;
        loading = true;
        errorMsg = "";
        if (!fromPairing) {
            render();
        } else {
            const btn = container.querySelector("#btn-connect");
            if (btn) {
                btn.disabled = true;
                btn.textContent = t("connecting");
            }
        }

        try {
            await ctx.connectPlaylist(config);
            if (pairing) pairing.stop();
            ctx.navigate("home");
        } catch (err) {
            errorMsg = err.message || t("failedToLoadPlaylist");
            loading = false;
            if (fromPairing) {
                startNewPairingSession(false);
            }
            render();
        }
    }

    function render() {
        container.innerHTML = `
            <div class="top-bar">
                <div class="brand">
                    ${renderBrandLogo(38)}
                    <span>${escapeHtml(t("appName"))}</span>
                    <span class="brand-badge">${escapeHtml(t("setupBadge"))}</span>
                </div>
                <div class="top-actions">
                    <button class="btn btn-secondary btn-sm" id="btn-lang" data-focusable>${escapeHtml(t("languageBtn"))}</button>
                    <button class="btn btn-secondary btn-sm" id="btn-back-welcome" data-focusable>${escapeHtml(t("back"))}</button>
                    ${ctx.store.config ? `<button class="btn btn-secondary btn-sm" id="btn-back-home" data-focusable>${escapeHtml(t("backToHome"))}</button>` : ""}
                </div>
            </div>
            <div class="setup-layout" style="padding:32px 64px;gap:36px;">
                <div class="panel" style="padding:28px 32px;overflow-y:auto;">
                    <h1 class="panel-title" style="font-size:28px;">${escapeHtml(t("connectTitle"))}</h1>
                    <p class="panel-subtitle" style="margin-bottom:18px;">${escapeHtml(t("connectSubtitle"))}</p>

                    <div class="tab-row" style="margin-bottom:18px;">
                        <button class="tab-pill ${mode === "xtream" ? "is-active" : ""}" id="tab-xtream" data-focusable>${escapeHtml(t("accountLogin"))}</button>
                        <button class="tab-pill ${mode === "m3u" ? "is-active" : ""}" id="tab-m3u" data-focusable>${escapeHtml(t("playlistLink"))}</button>
                    </div>

                    <div class="input-group" style="margin-bottom:14px;">
                        <label class="input-label" for="inp-profile-name">${escapeHtml(t("profileName"))}</label>
                        <input id="inp-profile-name" class="tv-input" style="padding:12px 16px;" type="text" placeholder="Living Room IPTV" value="${escapeHtml(saved.name || "")}" data-focusable />
                    </div>

                    ${
                        mode === "xtream"
                            ? `
                        <div class="input-group" style="margin-bottom:14px;">
                            <label class="input-label" for="inp-server">${escapeHtml(t("serverUrl"))}</label>
                            <input id="inp-server" class="tv-input" style="padding:12px 16px;" type="text" placeholder="http://example.com:8080" value="${escapeHtml(saved.serverUrl || "")}" data-focusable data-autofocus="true" />
                        </div>
                        <div class="input-group" style="margin-bottom:14px;">
                            <label class="input-label" for="inp-user">${escapeHtml(t("username"))}</label>
                            <input id="inp-user" class="tv-input" style="padding:12px 16px;" type="text" placeholder="${escapeHtml(t("username"))}" value="${escapeHtml(saved.username || "")}" data-focusable />
                        </div>
                        <div class="input-group" style="margin-bottom:18px;">
                            <label class="input-label" for="inp-pass">${escapeHtml(t("password"))}</label>
                            <input id="inp-pass" class="tv-input" style="padding:12px 16px;" type="password" placeholder="${escapeHtml(t("password"))}" value="${escapeHtml(saved.password || "")}" data-focusable />
                        </div>
                    `
                            : `
                        <div class="input-group" style="margin-bottom:18px;">
                            <label class="input-label" for="inp-m3u">${escapeHtml(t("m3uUrl"))}</label>
                            <input id="inp-m3u" class="tv-input" style="padding:12px 16px;" type="text" placeholder="http://example.com/playlist.m3u8" value="${escapeHtml(saved.m3uUrl || "")}" data-focusable data-autofocus="true" />
                        </div>
                    `
                    }

                    <div>
                        <button id="btn-connect" class="btn btn-primary" data-focusable ${loading ? "disabled" : ""}>
                            ${loading ? escapeHtml(t("connecting")) : escapeHtml(t("connectLoad"))}
                        </button>
                    </div>

                    ${errorMsg ? `<div class="error-banner">${escapeHtml(errorMsg)}</div>` : ""}

                    ${
                        ctx.store.config && !isNew
                            ? (() => {
                                  const pinProfileId = saved.id || getActiveProfileId();
                                  const pinSet = Boolean(getParentalConfig(null, pinProfileId).pin);
                                  return `
                        <div style="margin-top:20px;border-top:1px solid var(--border-subtle);padding-top:16px;display:flex;align-items:flex-end;gap:14px;">
                            <div class="input-group" style="margin-bottom:0;flex:1;">
                                <label class="input-label" for="inp-parental-pin">${escapeHtml(t("parentalPin"))} <span style="color:${pinSet ? "var(--accent)" : "var(--text-muted)"};font-weight:400;">(${escapeHtml(pinSet ? t("pinIsSet") : t("pinNotSet"))})</span></label>
                                <input id="inp-parental-pin" class="tv-input" style="padding:12px 16px;" type="password" maxlength="8" placeholder="••••" value="" data-focusable />
                            </div>
                            <button id="btn-save-pin" class="btn btn-secondary" data-focusable>${escapeHtml(t("savePin"))}</button>
                            ${pinSet ? `<button id="btn-remove-pin" class="btn btn-secondary" data-focusable>${escapeHtml(t("removePin"))}</button>` : ""}
                        </div>
                    `;
                              })()
                            : ""
                    }
                </div>

                <div class="panel" style="padding:28px 32px;">
                    <h2 class="panel-title" style="font-size:28px;">${escapeHtml(t("sendFromPhone"))}</h2>
                    <p class="panel-subtitle" style="margin-bottom:16px;">${escapeHtml(t("qrSubtitle"))}</p>
                    <div class="qr-box">
                        <div id="qr-frame-box" class="qr-frame" style="width:290px;height:290px;">${pairing.getQrSvg(254)}</div>
                        <div id="qr-code-box" class="pairing-code">${escapeHtml(pairing.code)}</div>
                        <div id="qr-url-box" style="font-size:16px;color:var(--accent);word-break:break-all;">${escapeHtml(pairing.url.split("?")[0])}</div>
                        <div id="qr-status" style="font-size:18px;color:var(--text-secondary);max-width:480px;">
                            ${escapeHtml(pairingStatus)}
                        </div>
                    </div>
                </div>
            </div>
        `;

        container.querySelector("#btn-lang").addEventListener("click", () => {
            ctx.toggleLanguage();
            render();
        });

        container.querySelector("#btn-back-welcome").addEventListener("click", () => {
            pairing.stop();
            ctx.navigate("welcome");
        });

        const backBtn = container.querySelector("#btn-back-home");
        if (backBtn) {
            backBtn.addEventListener("click", () => {
                pairing.stop();
                ctx.navigate("home");
            });
        }

        const pinBtn = container.querySelector("#btn-save-pin");
        if (pinBtn) {
            pinBtn.addEventListener("click", () => {
                const pinVal = container.querySelector("#inp-parental-pin").value.trim();
                const pinProfileId = saved.id || getActiveProfileId();
                requireCurrentPin(
                    ctx,
                    () => {
                        try {
                            setParentalPin(pinVal, null, pinProfileId);
                            ctx.showToast(pinVal ? t("pinSaved") : t("pinRemoved"));
                            render();
                        } catch {
                            ctx.showToast(t("storageFull"));
                        }
                    },
                    pinProfileId,
                    { title: t("parentalPin"), prompt: t("enterPinForPinChange") }
                );
            });
        }

        const removePinBtn = container.querySelector("#btn-remove-pin");
        if (removePinBtn) {
            removePinBtn.addEventListener("click", () => {
                const pinProfileId = saved.id || getActiveProfileId();
                requireCurrentPin(
                    ctx,
                    () => {
                        try {
                            setParentalPin("", null, pinProfileId);
                            ctx.showToast(t("pinRemoved"));
                            render();
                        } catch {
                            ctx.showToast(t("storageFull"));
                        }
                    },
                    pinProfileId,
                    { title: t("removePinTitle"), prompt: t("removePinPrompt") }
                );
            });
        }

        container.querySelector("#tab-xtream").addEventListener("click", () => {
            mode = "xtream";
            errorMsg = "";
            render();
        });
        container.querySelector("#tab-m3u").addEventListener("click", () => {
            mode = "m3u";
            errorMsg = "";
            render();
        });

        container.querySelector("#btn-connect").addEventListener("click", () => {
            const name = container.querySelector("#inp-profile-name").value.trim();
            const existingId = saved.id || undefined;
            if (mode === "xtream") {
                const serverUrl = container.querySelector("#inp-server").value.trim();
                const username = container.querySelector("#inp-user").value.trim();
                const password = container.querySelector("#inp-pass").value.trim();
                handleConnect({ id: existingId, type: "xtream", name, serverUrl, username, password });
            } else {
                const m3uUrl = container.querySelector("#inp-m3u").value.trim();
                handleConnect({ id: existingId, type: "m3u", name, m3uUrl });
            }
        });

        ctx.focus.focusFirst(container);
    }

    render();

    return () => {
        pairing.stop();
    };
}
