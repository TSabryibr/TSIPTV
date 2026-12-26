import { applyBackup, exportBackup, parseAndValidateBackup } from "../api/backup.js";
import { deleteCachedCatalog } from "../api/catalog-cache.js";
import {
    clearResumeHistory,
    getActiveProfileId,
    getParentalConfig,
    setParentalPin
} from "../api/playlist-store.js";
import {
    DISPLAY_MODES,
    OSD_TIMEOUTS,
    QUALITY_MODES,
    SEEK_STEPS,
    THEMES,
    applyTheme,
    getSettings,
    updateSettings
} from "../api/settings-store.js";
import { t } from "../i18n.js";
import { escapeHtml } from "../utils/html.js";
import { requireCurrentPin } from "./pin-modal.js";
import { openKidsCategoriesModal } from "./kids-categories-modal.js";

const BUFFER_OPTIONS = [5, 10, 20];

function displayModeLabel(mode) {
    if (mode === "PLAYER_DISPLAY_MODE_FULL_SCREEN") return t("displayFill");
    if (mode === "PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO") return t("displayAuto");
    return t("displayFit");
}

function formatOffset(hours) {
    const n = Number(hours) || 0;
    return n > 0 ? `+${n}h` : `${n}h`;
}

function themeLabelText(theme) {
    if (theme === "oled") return t("themeOled");
    if (theme === "ocean") return t("themeOcean");
    if (theme === "crimson") return t("themeCrimson");
    return t("themeMidnight");
}

function qualityLabelText(q) {
    if (q === "highest") return t("qualityHighest");
    if (q === "dataSaver") return t("qualityDataSaver");
    return t("qualityAuto");
}

export function renderSettingsView(container, ctx) {
    function render(focusSelector = null) {
        const s = getSettings();
        const profileId = (ctx.store.config && ctx.store.config.id) || getActiveProfileId();
        const pinSet = Boolean(getParentalConfig(null, profileId).pin);

        container.innerHTML = `
            <div class="top-bar">
                <div class="brand">
                    <button id="btn-back" class="btn btn-secondary btn-sm" data-focusable data-autofocus="true">${escapeHtml(t("back"))}</button>
                    <span>${escapeHtml(t("settingsTitle"))}</span>
                </div>
                <div class="top-actions">
                    <button id="btn-lang" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("languageBtn"))}</button>
                </div>
            </div>
            <div class="home-content" style="gap:24px;">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;">
                    <div class="panel" style="gap:16px;padding:28px;">
                        <h2 class="panel-title" style="font-size:26px;">${escapeHtml(t("settingsPlayback"))}</h2>

                        <button id="btn-display-mode" class="channel-row" style="justify-content:space-between;" data-focusable>
                            <span>${escapeHtml(t("displayMode"))}</span>
                            <span class="brand-badge">${escapeHtml(displayModeLabel(ctx.player ? ctx.player.getDisplayMode() : s.displayMode))}</span>
                        </button>

                        <button id="btn-live-format" class="channel-row" style="justify-content:space-between;" data-focusable>
                            <span>${escapeHtml(t("preferredLiveFormat"))}</span>
                            <span class="brand-badge">${escapeHtml(s.liveFormat === "ts" ? "MPEG-TS (.ts)" : "HLS (.m3u8)")}</span>
                        </button>

                        <button id="btn-buffer-timeout" class="channel-row" style="justify-content:space-between;" data-focusable>
                            <span>${escapeHtml(t("bufferTimeout"))}</span>
                            <span class="brand-badge">${escapeHtml(`${s.bufferTimeoutSec}s`)}</span>
                        </button>

                        <button id="btn-theme" class="channel-row" style="justify-content:space-between;" data-focusable>
                            <span>${escapeHtml(t("themeLabel"))}</span>
                            <span class="brand-badge">${escapeHtml(themeLabelText(s.theme))}</span>
                        </button>

                        <button id="btn-seek-step" class="channel-row" style="justify-content:space-between;" data-focusable>
                            <span>${escapeHtml(t("seekStep"))}</span>
                            <span class="brand-badge">${escapeHtml(`${s.seekStepSec}s`)}</span>
                        </button>

                        <button id="btn-quality-mode" class="channel-row" style="justify-content:space-between;" data-focusable>
                            <span>${escapeHtml(t("sectionQuality"))}</span>
                            <span class="brand-badge">${escapeHtml(qualityLabelText(s.qualityMode))}</span>
                        </button>
                    </div>

                    <div class="panel" style="gap:16px;padding:28px;">
                        <h2 class="panel-title" style="font-size:26px;">${escapeHtml(t("settingsStartupEpg"))}</h2>

                        <button id="btn-auto-load" class="channel-row" style="justify-content:space-between;" data-focusable>
                            <span>${escapeHtml(t("autoLoadLast"))}</span>
                            <span class="brand-badge">${escapeHtml(s.autoLoadLast ? t("enabled") : t("disabled"))}</span>
                        </button>

                        <button id="btn-osd-timeout" class="channel-row" style="justify-content:space-between;" data-focusable>
                            <span>${escapeHtml(t("osdTimeout"))}</span>
                            <span class="brand-badge">${escapeHtml(s.osdTimeoutSec === 0 ? t("osdWhilePaused") : `${s.osdTimeoutSec}s`)}</span>
                        </button>

                        <button id="btn-auto-next" class="channel-row" style="justify-content:space-between;" data-focusable>
                            <span>${escapeHtml(t("autoPlayNext"))}</span>
                            <span class="brand-badge">${escapeHtml(s.autoPlayNextEpisode ? t("enabled") : t("disabled"))}</span>
                        </button>

                        <div class="channel-row" style="justify-content:space-between;">
                            <span>${escapeHtml(t("epgOffset"))}</span>
                            <div style="display:flex;align-items:center;gap:10px;">
                                <button id="btn-epg-minus" class="btn btn-secondary btn-sm" data-focusable>−</button>
                                <span class="brand-badge" style="min-width:68px;text-align:center;">${escapeHtml(formatOffset(s.epgOffsetHours))}</span>
                                <button id="btn-epg-plus" class="btn btn-secondary btn-sm" data-focusable>+</button>
                            </div>
                        </div>

                        <div class="channel-row" style="justify-content:space-between;">
                            <span>${escapeHtml(t("parentalPin"))}</span>
                            <div style="display:flex;align-items:center;gap:10px;">
                                <span style="color:${pinSet ? "var(--accent)" : "var(--text-muted)"};font-size:18px;">${escapeHtml(pinSet ? t("pinIsSet") : t("pinNotSet"))}</span>
                                <button id="btn-pin-action" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(pinSet ? t("changePinTitle") : t("setPinTitle"))}</button>
                                ${pinSet ? `<button id="btn-pin-remove" class="btn btn-secondary btn-sm" data-focusable>${escapeHtml(t("removePin"))}</button>` : ""}
                            </div>
                        </div>

                        ${
                            ctx.store.config
                                ? `
                        <button id="btn-kids-categories" class="channel-row" style="justify-content:space-between;" data-focusable>
                            <span>${escapeHtml(t("kidsAllowedBtn"))}</span>
                            <span class="brand-badge">${escapeHtml(ctx.store.config.isKidsMode ? t("enabled") : t("configure"))}</span>
                        </button>
                        `
                                : ""
                        }
                    </div>
                </div>

                <div class="panel" style="gap:16px;padding:28px;">
                    <h2 class="panel-title" style="font-size:26px;">${escapeHtml(t("settingsStoragePrivacy"))}</h2>
                    <div style="display:flex;gap:16px;flex-wrap:wrap;">
                        <button id="btn-clear-cache" class="btn btn-secondary" data-focusable>${escapeHtml(t("clearCache"))}</button>
                        <button id="btn-clear-history" class="btn btn-secondary" data-focusable>${escapeHtml(t("clearHistory"))}</button>
                        <button id="btn-export-backup" class="btn btn-secondary" data-focusable>${escapeHtml(t("exportBackup"))}</button>
                        <button id="btn-import-backup" class="btn btn-secondary" data-focusable>${escapeHtml(t("importBackup"))}</button>
                    </div>
                    <p style="color:var(--text-secondary);font-size:19px;line-height:1.5;">${escapeHtml(t("aboutPrivacy"))}</p>
                </div>
            </div>
        `;

        container.querySelector("#btn-back").addEventListener("click", () => ctx.navigate("home"));
        container.querySelector("#btn-lang").addEventListener("click", () => {
            ctx.toggleLanguage();
            render("#btn-lang");
        });

        container.querySelector("#btn-display-mode").addEventListener("click", () => {
            if (ctx.player && typeof ctx.player.cycleDisplayMode === "function") {
                const res = ctx.player.cycleDisplayMode();
                if (res && res.saved === false) {
                    ctx.showToast(t("storageFull"));
                }
            } else {
                const idx = DISPLAY_MODES.indexOf(s.displayMode);
                const next = DISPLAY_MODES[(idx + 1) % DISPLAY_MODES.length];
                try {
                    updateSettings({ displayMode: next });
                } catch {
                    ctx.showToast(t("storageFull"));
                }
            }
            render("#btn-display-mode");
        });

        container.querySelector("#btn-live-format").addEventListener("click", () => {
            const next = s.liveFormat === "ts" ? "m3u8" : "ts";
            updateSettings({ liveFormat: next });
            render("#btn-live-format");
        });

        container.querySelector("#btn-buffer-timeout").addEventListener("click", () => {
            const idx = BUFFER_OPTIONS.indexOf(Number(s.bufferTimeoutSec));
            const next = BUFFER_OPTIONS[(idx + 1) % BUFFER_OPTIONS.length];
            updateSettings({ bufferTimeoutSec: next });
            render("#btn-buffer-timeout");
        });

        container.querySelector("#btn-theme").addEventListener("click", () => {
            const idx = THEMES.indexOf(s.theme);
            const next = THEMES[(idx + 1) % THEMES.length];
            updateSettings({ theme: next });
            applyTheme(next);
            render("#btn-theme");
        });

        container.querySelector("#btn-seek-step").addEventListener("click", () => {
            const idx = SEEK_STEPS.indexOf(Number(s.seekStepSec));
            const next = SEEK_STEPS[(idx + 1) % SEEK_STEPS.length];
            updateSettings({ seekStepSec: next });
            render("#btn-seek-step");
        });

        container.querySelector("#btn-quality-mode").addEventListener("click", () => {
            const idx = QUALITY_MODES.indexOf(s.qualityMode);
            const next = QUALITY_MODES[(idx + 1) % QUALITY_MODES.length];
            updateSettings({ qualityMode: next });
            render("#btn-quality-mode");
        });

        container.querySelector("#btn-osd-timeout").addEventListener("click", () => {
            const idx = OSD_TIMEOUTS.indexOf(Number(s.osdTimeoutSec));
            const next = OSD_TIMEOUTS[(idx + 1) % OSD_TIMEOUTS.length];
            updateSettings({ osdTimeoutSec: next });
            render("#btn-osd-timeout");
        });

        container.querySelector("#btn-auto-next").addEventListener("click", () => {
            updateSettings({ autoPlayNextEpisode: !s.autoPlayNextEpisode });
            render("#btn-auto-next");
        });

        container.querySelector("#btn-auto-load").addEventListener("click", () => {
            updateSettings({ autoLoadLast: !s.autoLoadLast });
            render("#btn-auto-load");
        });

        container.querySelector("#btn-epg-minus").addEventListener("click", () => {
            const next = Math.max(-12, (Number(s.epgOffsetHours) || 0) - 1);
            updateSettings({ epgOffsetHours: next });
            render("#btn-epg-minus");
        });

        container.querySelector("#btn-epg-plus").addEventListener("click", () => {
            const next = Math.min(12, (Number(s.epgOffsetHours) || 0) + 1);
            updateSettings({ epgOffsetHours: next });
            render("#btn-epg-plus");
        });

        container.querySelector("#btn-pin-action").addEventListener("click", () => {
            requireCurrentPin(
                ctx,
                () => {
                    ctx.showToast(t("pinSaved"));
                    render("#btn-pin-action");
                },
                profileId,
                { mode: pinSet ? "change" : "set" }
            );
        });

        const removeBtn = container.querySelector("#btn-pin-remove");
        if (removeBtn) {
            removeBtn.addEventListener("click", () => {
                if (ctx.store.config && ctx.store.config.isKidsMode) {
                    ctx.showToast(t("kidsDisableBeforePinRemove"));
                    return;
                }
                requireCurrentPin(
                    ctx,
                    () => {
                        try {
                            setParentalPin("", null, profileId);
                            ctx.showToast(t("pinRemoved"));
                            render("#btn-pin-action");
                        } catch (err) {
                            ctx.showToast(
                                err && err.message === "KIDS_MODE_PIN_REQUIRED"
                                    ? t("kidsDisableBeforePinRemove")
                                    : t("storageFull")
                            );
                        }
                    },
                    profileId,
                    { title: t("removePinTitle"), prompt: t("removePinPrompt") }
                );
            });
        }

        const kidsCatsBtn = container.querySelector("#btn-kids-categories");
        if (kidsCatsBtn) {
            kidsCatsBtn.addEventListener("click", () => {
                requireCurrentPin(
                    ctx,
                    () => openKidsCategoriesModal(ctx),
                    profileId,
                    { title: t("kidsAllowedTitle"), prompt: t("enterPinForSettings") }
                );
            });
        }

        container.querySelector("#btn-clear-cache").addEventListener("click", async () => {
            if (profileId) {
                await deleteCachedCatalog(profileId).catch(() => {});
            }
            ctx.showToast(t("cacheCleared"));
        });

        container.querySelector("#btn-clear-history").addEventListener("click", () => {
            clearResumeHistory(null, profileId);
            ctx.showToast(t("historyCleared"));
        });

        container.querySelector("#btn-export-backup").addEventListener("click", () => {
            const json = exportBackup();
            const bd = document.createElement("div");
            bd.className = "modal-backdrop";
            bd.setAttribute("data-focus-scope", "true");
            bd.innerHTML = `
                <div class="modal-card" style="width:920px;flex-direction:column;gap:16px;">
                    <h2 style="font-size:28px;font-weight:700;">${escapeHtml(t("exportBackup"))}</h2>
                    <p id="bkp-copy-status" style="color:var(--text-secondary);font-size:18px;">${escapeHtml(t("backupManualFallback"))}</p>
                    <textarea id="txt-backup-out" class="tv-input" style="height:260px;font-size:15px;" readonly data-focusable>${escapeHtml(json)}</textarea>
                    <div><button id="btn-bkp-close" class="btn btn-primary" data-focusable data-autofocus="true">${escapeHtml(t("close"))}</button></div>
                </div>
            `;
            bd.querySelector("#btn-bkp-close").addEventListener("click", () => {
                bd.remove();
                ctx.focus.popScope();
            });
            document.body.appendChild(bd);
            ctx.focus.pushScope(bd);
            if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                navigator.clipboard
                    .writeText(json)
                    .then(() => {
                        const st = bd.querySelector("#bkp-copy-status");
                        if (st) st.textContent = t("backupCopied");
                    })
                    .catch(() => {});
            }
        });

        container.querySelector("#btn-import-backup").addEventListener("click", () => {
            const bd = document.createElement("div");
            bd.className = "modal-backdrop";
            bd.setAttribute("data-focus-scope", "true");
            bd.innerHTML = `
                <div class="modal-card" style="width:920px;flex-direction:column;gap:16px;">
                    <h2 style="font-size:28px;font-weight:700;">${escapeHtml(t("importBackup"))}</h2>
                    <p style="color:var(--text-secondary);font-size:17px;">${escapeHtml(t("backupManualFallback"))}</p>
                    <textarea id="txt-backup-in" class="tv-input" style="height:220px;font-size:15px;" placeholder="{ ... }" data-focusable data-autofocus="true"></textarea>
                    <div id="bkp-err" class="error-banner" style="display:none;margin-top:0;"></div>
                    <div style="display:flex;gap:12px;">
                        <button id="btn-bkp-merge" class="btn btn-primary" data-focusable>${escapeHtml(t("importMerge"))}</button>
                        <button id="btn-bkp-replace" class="btn btn-secondary" data-focusable>${escapeHtml(t("importReplace"))}</button>
                        <button id="btn-bkp-cancel" class="btn btn-secondary" data-focusable>${escapeHtml(t("cancel"))}</button>
                    </div>
                </div>
            `;
            const closeBd = () => {
                bd.remove();
                ctx.focus.popScope();
            };
            const openSummaryConfirm = (parsed, mode) => {
                const { summary, data } = parsed;
                const dateStr = summary.exportedAt ? new Date(summary.exportedAt).toLocaleString() : "-";
                const sumBd = document.createElement("div");
                sumBd.className = "modal-backdrop";
                sumBd.setAttribute("data-focus-scope", "true");
                sumBd.innerHTML = `
                    <div class="modal-card" style="width:780px;flex-direction:column;gap:16px;">
                        <h2 style="font-size:28px;font-weight:700;">${escapeHtml(t("backupSummaryTitle"))}</h2>
                        <div style="font-size:19px;color:var(--text-secondary);line-height:1.6;">
                            <div>${escapeHtml(t("backupSummaryMeta", { version: summary.version, date: dateStr }))}</div>
                            <div>${escapeHtml(t("backupSummaryCounts", { profiles: summary.profilesCount, favs: summary.favoritesCount, resume: summary.resumeCount, prefs: summary.prefsCount }))}</div>
                        </div>
                        <div class="error-banner" style="margin-top:0;background:rgba(245,158,11,0.14);border-color:rgba(245,158,11,0.4);color:#fde68a;">
                            ${escapeHtml(t("backupNoSecretsNote"))}
                        </div>
                        ${
                            mode === "replace"
                                ? `<div class="error-banner" style="margin-top:0;">${escapeHtml(t("backupReplaceWarning"))}</div>`
                                : ""
                        }
                        <div style="display:flex;gap:12px;">
                            <button id="btn-sum-confirm" class="btn btn-primary" data-focusable data-autofocus="true">${escapeHtml(mode === "replace" ? t("importReplace") : t("importMerge"))}</button>
                            <button id="btn-sum-cancel" class="btn btn-secondary" data-focusable>${escapeHtml(t("cancel"))}</button>
                        </div>
                    </div>
                `;
                const closeSum = () => {
                    sumBd.remove();
                    ctx.focus.popScope();
                };
                sumBd.querySelector("#btn-sum-cancel").addEventListener("click", closeSum);
                sumBd.querySelector("#btn-sum-confirm").addEventListener("click", () => {
                    try {
                        applyBackup(data, { mode });
                        closeSum();
                        closeBd();
                        ctx.showToast(t("backupImported"));
                        render("#btn-import-backup");
                    } catch {
                        closeSum();
                        ctx.showToast(t("storageFull"));
                    }
                });
                document.body.appendChild(sumBd);
                ctx.focus.pushScope(sumBd);
            };
            const runImport = (mode) => {
                const raw = bd.querySelector("#txt-backup-in").value;
                try {
                    const parsed = parseAndValidateBackup(raw);
                    openSummaryConfirm(parsed, mode);
                } catch {
                    const errEl = bd.querySelector("#bkp-err");
                    errEl.textContent = t("backupInvalid");
                    errEl.style.display = "block";
                }
            };
            bd.querySelector("#btn-bkp-merge").addEventListener("click", () => runImport("merge"));
            bd.querySelector("#btn-bkp-replace").addEventListener("click", () => runImport("replace"));
            bd.querySelector("#btn-bkp-cancel").addEventListener("click", closeBd);
            document.body.appendChild(bd);
            ctx.focus.pushScope(bd);
        });

        const targetEl = focusSelector ? container.querySelector(focusSelector) : null;
        if (targetEl) {
            ctx.focus.setFocus(targetEl);
        } else {
            ctx.focus.focusFirst(container);
        }
    }

    render();
}
