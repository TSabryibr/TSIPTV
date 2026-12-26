import {
    getParentalConfig,
    setParentalPin,
    getActiveProfileId
} from "../api/playlist-store.js";
import { t } from "../i18n.js";
import { QrPairingSession } from "../pairing/qr-pairing.js";
import { escapeHtml } from "../utils/html.js";
import { renderBrandLogo } from "../utils/logo.js";
import { requireCurrentPin, openPinModal } from "./pin-modal.js";
import { openKidsCategoriesModal } from "./kids-categories-modal.js";
import { openSourcesModal } from "./sources-modal.js";
import { getCatalogPreferences } from "../api/catalog-preferences.js";

export function renderSetupView(container, ctx, params = {}) {
    const isNew = Boolean(params && params.createNew);
    const editProfile = params && params.editProfile ? params.editProfile : null;
    const saved = !isNew ? editProfile || ctx.store.config || {} : {};
    const draftProfileId = saved.id || `prof-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let mode = saved.type === "m3u" ? "m3u" : "xtream";
    let epgEnabled = saved.epgEnabled !== false;
    let epgOffsetHours = Number(saved.epgOffsetHours) || 0;
    let isKidsMode = Boolean(saved.isKidsMode);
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
            const targetId = config.id || draftProfileId;
            if (isKidsMode && !getParentalConfig(null, targetId).pin) {
                loading = false;
                errorMsg = t("kidsPinRequired");
                render();
                return;
            }
            const editingNonActive = Boolean(editProfile && editProfile.id && editProfile.id !== getActiveProfileId());
            const enriched = {
                ...config,
                id: targetId,
                epgUrl: config.epgUrl !== undefined ? config.epgUrl : (container.querySelector("#inp-epg-url") ? container.querySelector("#inp-epg-url").value.trim() : ""),
                epgEnabled,
                epgOffsetHours,
                isKidsMode
            };
            const savedTarget = await ctx.connectPlaylist(enriched, { activate: !editingNonActive });
            if (pairing) pairing.stop();
            if (editingNonActive) {
                ctx.showToast(t("sourceSaved"));
                ctx.navigate("home");
                openSourcesModal(ctx);
                return;
            }
            ctx.navigate("home");
            if (savedTarget && savedTarget.isKidsMode) {
                const prefs = getCatalogPreferences(null, savedTarget.id);
                const allowed = prefs.kidsAllowedCategories || {};
                const totalAllowed =
                    (allowed.live ? allowed.live.length : 0) +
                    (allowed.vod ? allowed.vod.length : 0) +
                    (allowed.series ? allowed.series.length : 0);
                if (totalAllowed === 0) {
                    openKidsCategoriesModal(ctx);
                }
            }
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

                    <div class="input-group" style="margin-bottom:14px;">
                        <label class="input-label" for="inp-epg-url">${escapeHtml(t("epgUrlLabel"))}</label>
                        <input id="inp-epg-url" class="tv-input" style="padding:12px 16px;" type="text" placeholder="https://example.com/epg.xml" value="${escapeHtml(saved.epgUrl || "")}" data-focusable />
                    </div>

                    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px;">
                        <button id="btn-epg-toggle" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("epgEnabledLabel"))}: ${escapeHtml(epgEnabled ? t("enabled") : t("disabled"))}</button>
                        <button id="btn-epg-offset-minus" class="btn btn-secondary btn-sm" data-focusable>EPG ${epgOffsetHours >= 0 ? `+${epgOffsetHours}h` : `${epgOffsetHours}h`} −</button>
                        <button id="btn-epg-offset-plus" class="btn btn-secondary btn-sm" data-focusable>+</button>
                        <button id="btn-kids-toggle" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("kidsModeLabel"))}: ${escapeHtml(isKidsMode ? t("enabled") : t("disabled"))}</button>
                    </div>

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
                if (!pinVal && (isKidsMode || (saved && saved.isKidsMode))) {
                    ctx.showToast(t("kidsDisableBeforePinRemove"));
                    return;
                }
                requireCurrentPin(
                    ctx,
                    () => {
                        try {
                            setParentalPin(pinVal, null, pinProfileId);
                            ctx.showToast(pinVal ? t("pinSaved") : t("pinRemoved"));
                            render();
                        } catch (err) {
                            ctx.showToast(
                                err && err.message === "KIDS_MODE_PIN_REQUIRED"
                                    ? t("kidsDisableBeforePinRemove")
                                    : t("storageFull")
                            );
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
                if (isKidsMode || (saved && saved.isKidsMode)) {
                    ctx.showToast(t("kidsDisableBeforePinRemove"));
                    return;
                }
                requireCurrentPin(
                    ctx,
                    () => {
                        try {
                            setParentalPin("", null, pinProfileId);
                            ctx.showToast(t("pinRemoved"));
                            render();
                        } catch (err) {
                            ctx.showToast(
                                err && err.message === "KIDS_MODE_PIN_REQUIRED"
                                    ? t("kidsDisableBeforePinRemove")
                                    : t("storageFull")
                            );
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

        container.querySelector("#btn-epg-toggle").addEventListener("click", () => {
            epgEnabled = !epgEnabled;
            container.querySelector("#btn-epg-toggle").textContent = `${t("epgEnabledLabel")}: ${epgEnabled ? t("enabled") : t("disabled")}`;
        });
        container.querySelector("#btn-epg-offset-minus").addEventListener("click", () => {
            epgOffsetHours = Math.max(-12, epgOffsetHours - 1);
            container.querySelector("#btn-epg-offset-minus").textContent = `EPG ${epgOffsetHours >= 0 ? `+${epgOffsetHours}h` : `${epgOffsetHours}h`} −`;
        });
        container.querySelector("#btn-epg-offset-plus").addEventListener("click", () => {
            epgOffsetHours = Math.min(12, epgOffsetHours + 1);
            container.querySelector("#btn-epg-offset-minus").textContent = `EPG ${epgOffsetHours >= 0 ? `+${epgOffsetHours}h` : `${epgOffsetHours}h`} −`;
        });
        container.querySelector("#btn-kids-toggle").addEventListener("click", () => {
            if (!isKidsMode) {
                const hasPin = Boolean(getParentalConfig(null, draftProfileId).pin);
                if (!hasPin) {
                    openPinModal(
                        ctx,
                        () => {
                            isKidsMode = true;
                            render();
                        },
                        {
                            mode: "set",
                            profileId: draftProfileId,
                            title: t("kidsModeLabel"),
                            prompt: t("kidsPinRequired")
                        }
                    );
                    return;
                }
                isKidsMode = true;
                container.querySelector("#btn-kids-toggle").textContent = `${t("kidsModeLabel")}: ${t("enabled")}`;
            } else {
                requireCurrentPin(
                    ctx,
                    () => {
                        isKidsMode = false;
                        render();
                    },
                    draftProfileId,
                    { title: t("kidsModeLabel"), prompt: t("enterPinForSettings") }
                );
            }
        });

        container.querySelector("#btn-connect").addEventListener("click", () => {
            const name = container.querySelector("#inp-profile-name").value.trim();
            const existingId = saved.id || draftProfileId;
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
