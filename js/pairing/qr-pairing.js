import { renderQrSvg } from "./qr.js";

const PAIRING_TTL_MS = 5 * 60 * 1000;
const PAIRING_WEB_URL_KEY = "tsiptv.pairingWebUrl";
const DEFAULT_PAIRING_WEB_URL = "https://tsabryibr.github.io/TSIPTV/pairing-web/";

function bytesToBase64Url(bytes) {
    const bin = String.fromCharCode(...bytes);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64ToBytes(b64) {
    const bin = atob(b64);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function decryptPairingEnvelope(rawText, keyBytes, requireEncrypted = false) {
    const text = String(rawText || "").trim();
    if (!text.startsWith("{")) {
        return requireEncrypted ? "" : text;
    }
    try {
        const env = JSON.parse(text);
        if (env && env.v === 1 && env.iv && env.ct && keyBytes && typeof crypto !== "undefined" && crypto.subtle) {
            const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["decrypt"]);
            const iv = base64ToBytes(env.iv);
            const ct = base64ToBytes(env.ct);
            const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
            return new TextDecoder().decode(plain);
        }
        return requireEncrypted ? "" : text;
    } catch {
        return requireEncrypted ? "" : text;
    }
}

/**
 * Generate a cryptographically random high-entropy pairing code/topic.
 */
export function generateHighEntropyTopic(byteLength = 16) {
    const bytes = new Uint8Array(byteLength);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
        crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < byteLength; i++) {
            bytes[i] = Math.floor(Math.random() * 256);
        }
    }
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return {
        code: hex.slice(0, 8).toUpperCase(),
        topic: `tsiptv-${hex}`
    };
}

/**
 * Parse a single complete payload pushed from a phone.
 */
export function parsePairingPayload(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return null;

    if (/^https?:\/\//i.test(text) && !/\s/.test(text)) {
        return { type: "m3u", m3uUrl: text };
    }

    const parts = text.split(/[\r\n\s]+/).filter(Boolean);
    if (parts.length === 3 && /^https?:\/\//i.test(parts[0])) {
        return {
            type: "xtream",
            serverUrl: parts[0],
            username: parts[1],
            password: parts[2]
        };
    }

    try {
        const obj = JSON.parse(text);
        if (obj.type === "xtream" && obj.serverUrl && obj.username && obj.password) {
            return {
                type: "xtream",
                name: obj.name || "",
                serverUrl: obj.serverUrl,
                username: obj.username,
                password: obj.password
            };
        }
        if (obj.m3uUrl) {
            return { type: "m3u", name: obj.name || "", m3uUrl: obj.m3uUrl };
        }
    } catch {
        return null;
    }
    return null;
}

/**
 * Accumulates either a single complete message OR 3 separate messages:
 * 1) Server URL -> 2) Username -> 3) Password
 */
export class PairingAccumulator {
    constructor() {
        this.serverUrl = "";
        this.username = "";
    }

    reset() {
        this.serverUrl = "";
        this.username = "";
    }

    push(rawText) {
        const text = String(rawText || "").trim();
        if (!text) return { status: "ignored" };

        if (text.startsWith("{") || text.split(/[\r\n\s]+/).filter(Boolean).length === 3) {
            const full = parsePairingPayload(text);
            if (full) {
                this.reset();
                return { status: "complete", payload: full };
            }
        }

        if (/^https?:\/\/.+\.(m3u8?|txt)(\?|$)/i.test(text) || /get\.php\?/i.test(text)) {
            this.reset();
            return { status: "complete", payload: { type: "m3u", m3uUrl: text } };
        }

        if (!this.serverUrl) {
            this.serverUrl = /^https?:\/\//i.test(text) ? text : `http://${text}`;
            return { status: "need_username", serverUrl: this.serverUrl };
        }

        if (!this.username) {
            this.username = text;
            return { status: "need_password", serverUrl: this.serverUrl, username: this.username };
        }

        const payload = {
            type: "xtream",
            serverUrl: this.serverUrl,
            username: this.username,
            password: text
        };
        this.reset();
        return { status: "complete", payload };
    }
}

/**
 * Manages a high-entropy, expiring pairing topic + QR code.
 * Pauses polling when the document is hidden (e.g. prelaunch or backgrounded).
 */
export class QrPairingSession {
    constructor(onPayload, onProgress = null, ttlMs = PAIRING_TTL_MS, fetchImpl = fetch) {
        const { code, topic } = generateHighEntropyTopic(16);
        this.code = code;
        this.topic = topic;
        this.keyBytes = new Uint8Array(32);
        if (typeof crypto !== "undefined" && crypto.getRandomValues) {
            crypto.getRandomValues(this.keyBytes);
        }
        const customBase =
            (typeof localStorage !== "undefined" && localStorage.getItem(PAIRING_WEB_URL_KEY)) ||
            DEFAULT_PAIRING_WEB_URL;
        this.requireEncrypted = true;
        this.url = `${customBase.replace(/\/+$/, "")}/?topic=${encodeURIComponent(this.topic)}#key=${bytesToBase64Url(this.keyBytes)}`;
        this.onPayload = onPayload;
        this.onProgress = onProgress;
        this.ttlMs = ttlMs;
        this.fetchImpl = fetchImpl || ((...args) => fetch(...args));
        this.expiresAt = Date.now() + ttlMs;
        this.timer = null;
        this.abortController = null;
        this.running = false;
        this.seenIds = new Set();
        this.accumulator = new PairingAccumulator();
    }

    isExpired(now = Date.now()) {
        return now >= this.expiresAt;
    }

    getQrSvg(size = 240) {
        return renderQrSvg(this.url, size);
    }

    start() {
        this.stop();
        this.running = true;

        const listen = async () => {
            while (this.running) {
                if (typeof document !== "undefined" && document.hidden) {
                    await new Promise((r) => setTimeout(r, 1000));
                    continue;
                }
                if (this.isExpired()) {
                    this.stop();
                    this.onProgress && this.onProgress("Pairing code expired.", { expired: true });
                    return;
                }
                const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
                this.abortController = controller;
                let timedOut = false;
                const reqTimeout = controller
                    ? setTimeout(() => {
                          timedOut = true;
                          controller.abort();
                      }, 25000)
                    : null;
                let raw = "";
                try {
                    const doFetch = this.fetchImpl;
                    const res = await doFetch(`https://ppng.io/${encodeURIComponent(this.topic)}`, {
                        signal: controller ? controller.signal : undefined
                    });
                    if (!res.ok) {
                        await new Promise((r) => setTimeout(r, 1500));
                        continue;
                    }
                    raw = await res.text();
                } catch {
                    if (!this.running) return;
                    await new Promise((r) => setTimeout(r, timedOut ? 50 : 1500));
                    continue;
                } finally {
                    if (reqTimeout) clearTimeout(reqTimeout);
                    if (this.abortController === controller) {
                        this.abortController = null;
                    }
                }

                if (!this.running) return;
                if (this.isExpired()) {
                    this.stop();
                    this.onProgress && this.onProgress("Pairing code expired.", { expired: true });
                    return;
                }
                if (!raw) continue;
                const decrypted = await decryptPairingEnvelope(raw, this.keyBytes, this.requireEncrypted);
                if (!this.running || this.isExpired()) {
                    if (this.isExpired()) {
                        this.stop();
                        this.onProgress && this.onProgress("Pairing code expired.", { expired: true });
                    }
                    return;
                }
                if (!decrypted) {
                    this.onProgress && this.onProgress("Could not decrypt pairing data. Please scan the current QR code.", { decryptError: true });
                    continue;
                }
                const step = this.accumulator.push(decrypted);
                if (step.status === "complete") {
                    if (!this.running || this.isExpired()) {
                        this.stop();
                        return;
                    }
                    this.stop();
                    this.onPayload && this.onPayload(step.payload);
                    return;
                }
            }
        };

        listen();
    }

    stop() {
        this.running = false;
        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }
}
