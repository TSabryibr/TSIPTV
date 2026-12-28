import test from "node:test";
import assert from "node:assert/strict";
import { loadM3UPlaylist, parseM3U } from "../js/api/m3u.js";
import { loadXtreamPlaylist, loadXtreamSeriesInfo } from "../js/api/xtream.js";
import {
    getPlaylistConfig,
    getResumeList,
    savePlaylistConfig,
    saveResumeProgress
} from "../js/api/playlist-store.js";
import { PairingAccumulator, parsePairingPayload } from "../js/pairing/qr-pairing.js";
import { renderQrSvg } from "../js/pairing/qr.js";

function createMemoryStorage() {
    const map = new Map();
    return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => map.set(k, String(v)),
        removeItem: (k) => map.delete(k)
    };
}

test("parseM3U separates live channels and VOD movies", () => {
    const sample = `#EXTM3U
#EXTINF:-1 tvg-id="bbc1" tvg-logo="https://img/bbc.png" group-title="UK News",BBC One
http://stream.example.com/live/101.ts
#EXTINF:-1 tvg-logo="https://img/mov.jpg" group-title="Action",The Matrix (1999)
http://stream.example.com/movie/202.mp4
`;
    const result = parseM3U(sample);
    assert.equal(result.channels.length, 1);
    assert.equal(result.channels[0].name, "BBC One");
    assert.equal(result.channels[0].logo, "https://img/bbc.png");
    assert.equal(result.categories.live[0].name, "UK News");

    assert.equal(result.movies.length, 1);
    assert.equal(result.movies[0].name, "The Matrix (1999)");
    assert.equal(result.categories.vod[0].name, "Action");
});

test("loadXtreamPlaylist normalizes live, vod, and series", async () => {
    const mockResponses = {
        "": { user_info: { auth: 1, status: "Active" } },
        get_live_categories: [{ category_id: "1", category_name: "Sports" }],
        get_live_streams: [{ stream_id: 55, name: "beIN 1", stream_icon: "", category_id: "1" }],
        get_vod_categories: [{ category_id: "2", category_name: "Sci-Fi" }],
        get_vod_streams: [{ stream_id: 77, name: "Dune", container_extension: "mkv", category_id: "2" }],
        get_series_categories: [{ category_id: "3", category_name: "Drama" }],
        get_series: [{ series_id: 99, name: "Severance", category_id: "3", cover: "https://img/s.jpg" }]
    };

    const fakeFetch = async (url) => {
        const u = new URL(url);
        const action = u.searchParams.get("action") || "";
        return {
            ok: true,
            json: async () => mockResponses[action]
        };
    };

    const data = await loadXtreamPlaylist(
        { serverUrl: "http://tv.example.com:8080/", username: "ali", password: "123" },
        fakeFetch
    );
    assert.equal(data.channels[0].streamUrl, "http://tv.example.com:8080/live/ali/123/55.m3u8");
    assert.equal(data.movies[0].streamUrl, "http://tv.example.com:8080/movie/ali/123/77.mkv");
    assert.equal(data.series[0].name, "Severance");

    const seriesFetch = async () => ({
        ok: true,
        json: async () => ({
            info: { name: "Severance" },
            episodes: {
                "1": [{ id: 501, episode_num: 1, title: "Good News", container_extension: "mp4" }]
            }
        })
    });
    const info = await loadXtreamSeriesInfo(
        { serverUrl: "http://tv.example.com:8080", username: "ali", password: "123" },
        99,
        seriesFetch
    );
    assert.equal(info.seasons["1"][0].streamUrl, "http://tv.example.com:8080/series/ali/123/501.mp4");
});

test("playlist-store persists config and caps resume list at 200", () => {
    const storage = createMemoryStorage();
    savePlaylistConfig({ type: "m3u", m3uUrl: "http://example.com/list.m3u" }, storage);
    const loaded = getPlaylistConfig(storage);
    assert.equal(loaded.m3uUrl, "http://example.com/list.m3u");

    for (let i = 0; i < 205; i++) {
        saveResumeProgress(`item-${i}`, { title: `Movie ${i}`, positionMs: 5000, durationMs: 10000 }, storage);
    }
    const list = getResumeList(storage);
    assert.equal(list.length, 200);
});

test("parsePairingPayload and renderQrSvg handle M3U and Xtream payloads", () => {
    const m3u = parsePairingPayload("http://example.com/list.m3u8");
    assert.deepEqual(m3u, { type: "m3u", m3uUrl: "http://example.com/list.m3u8" });

    const xt = parsePairingPayload(
        JSON.stringify({ type: "xtream", name: "My TV", serverUrl: "http://s:80", username: "u", password: "p" })
    );
    assert.equal(xt.type, "xtream");
    assert.equal(xt.name, "My TV");
    assert.equal(xt.username, "u");

    const svg = renderQrSvg("https://ntfy.sh/tsiptv-abc123", 200);
    assert.match(svg, /^<svg[^>]*viewBox="0 0 \d+ \d+"/);
});

test("PairingAccumulator accepts 3 separate messages for Xtream login", () => {
    const acc = new PairingAccumulator();
    assert.equal(acc.push("tv.example.com:8080").status, "need_username");
    assert.equal(acc.push("myuser").status, "need_password");
    const done = acc.push("mypass");
    assert.equal(done.status, "complete");
    assert.deepEqual(done.payload, {
        type: "xtream",
        serverUrl: "http://tv.example.com:8080",
        username: "myuser",
        password: "mypass"
    });
});

import {
    deleteProfile,
    getProfiles,
    getRecentChannelIds,
    isCategoryLocked,
    isFavorite,
    isItemWatched,
    recordRecentChannel,
    saveProfile,
    setActiveProfileId,
    setParentalPin,
    toggleCategoryLock,
    toggleFavorite,
    verifyParentalPin
} from "../js/api/playlist-store.js";
import { loadXtreamShortEpg, loadXtreamVodInfo } from "../js/api/xtream.js";
import { setLanguage, t } from "../js/i18n.js";

test("loadXtreamVodInfo and loadXtreamShortEpg decode metadata and EPG", async () => {
    const fakeFetch = async (url) => {
        const action = new URL(url).searchParams.get("action");
        if (action === "get_vod_info") {
            return {
                ok: true,
                json: async () => ({
                    info: {
                        plot: "A mind-bending heist.",
                        cast: "Leonardo DiCaprio",
                        director: "Christopher Nolan",
                        duration: "02:28:00"
                    }
                })
            };
        }
        return {
            ok: true,
            json: async () => ({
                epg_listings: [
                    { title: Buffer.from("News at Ten").toString("base64"), start: "22:00", end: "23:00" },
                    { title: Buffer.from("Late Show").toString("base64"), start: "23:00", end: "00:00" }
                ]
            })
        };
    };

    const vod = await loadXtreamVodInfo(
        { serverUrl: "http://tv.test", username: "u", password: "p" },
        10,
        fakeFetch
    );
    assert.equal(vod.director, "Christopher Nolan");
    assert.equal(vod.cast, "Leonardo DiCaprio");

    const epg = await loadXtreamShortEpg(
        { serverUrl: "http://tv.test", username: "u", password: "p" },
        55,
        2,
        fakeFetch
    );
    assert.equal(epg.now.title, "News at Ten");
    assert.equal(epg.next.title, "Late Show");
});

test("multi-playlist profiles, favorites, watched, and i18n work cleanly", () => {
    const storage = createMemoryStorage();
    const p1 = saveProfile({ type: "m3u", name: "Home", m3uUrl: "http://a/1.m3u" }, storage);
    const p2 = saveProfile({ type: "m3u", name: "Sports", m3uUrl: "http://a/2.m3u" }, storage);
    assert.equal(getProfiles(storage).length, 2);

    setActiveProfileId(p1.id, storage);
    assert.equal(getPlaylistConfig(storage).id, p1.id);

    deleteProfile(p1.id, storage);
    assert.equal(getProfiles(storage).length, 1);
    assert.equal(getPlaylistConfig(storage).id, p2.id);

    assert.equal(toggleFavorite("live", "ch-1", storage), true);
    assert.equal(isFavorite("live", "ch-1", storage), true);
    assert.equal(toggleFavorite("live", "ch-1", storage), false);
    assert.equal(isFavorite("live", "ch-1", storage), false);

    saveResumeProgress("ep-1", { positionMs: 9500, durationMs: 10000 }, storage);
    assert.equal(isItemWatched("ep-1", storage), true);

    setLanguage("ar", storage);
    assert.equal(t("liveTv", {}, "ar"), "البث المباشر");
});

import { decryptPairingEnvelope, generateHighEntropyTopic, QrPairingSession } from "../js/pairing/qr-pairing.js";
import { escapeHtml } from "../js/utils/html.js";
import { getXmltvNowNext, parseXmltv } from "../js/api/xmltv.js";

test("escapeHtml neutralizes XSS characters", () => {
    assert.equal(
        escapeHtml('<img src=x onerror="alert(1)">\'&'),
        "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;"
    );
});

test("parseM3U assigns deterministic content-hashed IDs across reorders", () => {
    const chA = `#EXTINF:-1 group-title="News",Channel A\nhttp://tv.test/a.ts`;
    const chB = `#EXTINF:-1 group-title="Sports",Channel B\nhttp://tv.test/b.ts`;
    const order1 = parseM3U(`#EXTM3U\n${chA}\n${chB}`);
    const order2 = parseM3U(`#EXTM3U\n${chB}\n${chA}`);

    assert.equal(order1.channels[0].id, order2.channels[1].id);
    assert.equal(order1.channels[1].id, order2.channels[0].id);
});

test("resume does not persist streamUrl and deleteProfile purges scoped state", () => {
    const storage = createMemoryStorage();
    const p1 = saveProfile({ type: "xtream", name: "P1", serverUrl: "http://tv.test", username: "u1", password: "secret" }, storage);
    const p2 = saveProfile({ type: "m3u", name: "P2", m3uUrl: "http://tv.test/p2.m3u" }, storage);

    toggleFavorite("live", "ch-1", storage, p1.id);
    saveResumeProgress("vod-1", {
        type: "vod",
        title: "Test Movie",
        streamUrl: "http://tv.test/movie/u1/secret/1.mp4",
        positionMs: 12000,
        durationMs: 60000
    }, storage, p1.id);

    const rawResume = storage.getItem("tsiptv.resume");
    assert.equal(rawResume.includes("secret"), false);
    assert.equal(isFavorite("live", "ch-1", storage, p2.id), false);

    deleteProfile(p1.id, storage);
    assert.equal(isFavorite("live", "ch-1", storage, p1.id), false);
    assert.equal(getResumeList(storage, p1.id).length, 0);
});

test("QrPairingSession uses high-entropy topic, HTTPS web form, and expiry", () => {
    const t1 = generateHighEntropyTopic(8);
    assert.equal(t1.topic.length, 7 + 16);
    const session = new QrPairingSession(() => {}, null, 1000);
    assert.equal(session.requireEncrypted, true);
    assert.match(session.url, /^https:\/\/tsabryibr\.github\.io\/TSIPTV\/pairing-web\/\?topic=tsiptv-.*#key=/);
    assert.equal(session.isExpired(Date.now() + 2000), true);
});

test("loadXtreamShortEpg falls back to get_simple_data_table and picks current program", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const fakeFetch = async (url) => {
        const action = new URL(url).searchParams.get("action");
        if (action === "get_short_epg") {
            return { ok: true, json: async () => ({ epg_listings: [] }) };
        }
        return {
            ok: true,
            json: async () => ({
                epg_listings: [
                    { title: "Earlier Show", start_timestamp: nowSec - 7200, stop_timestamp: nowSec - 3600 },
                    { title: Buffer.from("Current Match").toString("base64"), start_timestamp: nowSec - 600, stop_timestamp: nowSec + 3000, start: "2026-12-25 23:00:00", end: "2026-12-25 23:59:00" },
                    { title: "Post-Match Studio", start_timestamp: nowSec + 3000, stop_timestamp: nowSec + 6600 }
                ]
            })
        };
    };

    const epg = await loadXtreamShortEpg({ serverUrl: "http://tv.test", username: "u", password: "p" }, 55, 6, fakeFetch);
    assert.equal(epg.now.title, "Current Match");
    assert.equal(epg.now.start, "23:00");
    assert.equal(epg.next.title, "Post-Match Studio");
});

test("recent channels and parental PIN are profile-scoped", () => {
    const storage = createMemoryStorage();
    const p1 = saveProfile({ type: "m3u", name: "P1", m3uUrl: "http://a/1.m3u" }, storage);

    recordRecentChannel("ch-1", storage, p1.id);
    recordRecentChannel("ch-2", storage, p1.id);
    recordRecentChannel("ch-1", storage, p1.id);
    assert.deepEqual(getRecentChannelIds(storage, p1.id), ["ch-1", "ch-2"]);

    setParentalPin("1234", storage, p1.id);
    toggleCategoryLock("cat-adult", storage, p1.id);
    assert.equal(isCategoryLocked("cat-adult", storage, p1.id), true);
    assert.equal(verifyParentalPin("0000", storage, p1.id), false);
    assert.equal(verifyParentalPin("1234", storage, p1.id), true);
});

test("parseM3U extracts url-tvg and parseXmltv resolves Now/Next", () => {
    const m3u = `#EXTM3U url-tvg="http://tv.test/epg.xml"\n#EXTINF:-1 tvg-id="ch1",News 1\nhttp://tv.test/1.ts`;
    const parsed = parseM3U(m3u);
    assert.equal(parsed.epgUrl, "http://tv.test/epg.xml");

    const nowSec = Math.floor(Date.UTC(2026, 11, 26, 12, 30, 0) / 1000);
    const xml = `
        <tv>
            <programme start="20261226120000 +0000" stop="20261226130000 +0000" channel="ch1">
                <title>Midday &amp; News</title>
            </programme>
            <programme start="20261226130000 +0000" stop="20261226140000 +0000" channel="ch1">
                <title>Weather</title>
            </programme>
        </tv>
    `;
    const map = parseXmltv(xml, nowSec);
    const epg = getXmltvNowNext(map, "ch1", nowSec);
    assert.equal(epg.now.title, "Midday & News");
    assert.equal(epg.next.title, "Weather");
});

test("decryptPairingEnvelope decrypts AES-GCM payload", async () => {
    const keyBytes = new Uint8Array(32).fill(7);
    const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
    const iv = new Uint8Array(12).fill(3);
    const plain = JSON.stringify({ type: "m3u", m3uUrl: "http://tv.test/list.m3u" });
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain)));

    const env = JSON.stringify({
        v: 1,
        iv: Buffer.from(iv).toString("base64"),
        ct: Buffer.from(ct).toString("base64")
    });
    const out = await decryptPairingEnvelope(env, keyBytes);
    assert.equal(out, plain);
});

test("decryptPairingEnvelope fails closed when requireEncrypted is true", async () => {
    const keyBytes = new Uint8Array(32).fill(7);
    assert.equal(await decryptPairingEnvelope("http://plain.test/list.m3u", keyBytes, true), "");
    assert.equal(await decryptPairingEnvelope('{"type":"m3u"}', keyBytes, true), "");
});

test("AvPlayAdapter.openAndPlay preserves callbacks set beforehand", async () => {
    globalThis.window = { innerWidth: 1920, innerHeight: 1080 };
    globalThis.document = { getElementById: () => null };
    const { AvPlayAdapter } = await import("../js/player/avplay-adapter.js");

    const adapter = new AvPlayAdapter();
    let errorCalled = false;
    adapter.setCallbacks({ onError: () => { errorCalled = true; } });
    adapter.openAndPlay("http://tv.test/live.ts", 0);

    assert.equal(typeof adapter.callbacks.onError, "function");
    adapter.callbacks.onError("test");
    assert.equal(errorCalled, true);
});

import { resolveStreamUrl } from "../js/player/stream-resolver.js";

test("resolveStreamUrl follows redirect and aborts body download", async () => {
    let aborted = false;
    const fakeFetch = async (_url, opts) => {
        opts.signal.addEventListener("abort", () => { aborted = true; });
        return { ok: true, url: "http://edge02.tv.test:8080/live/u/p/1.ts" };
    };
    const finalUrl = await resolveStreamUrl("http://lb.tv.test:8080/live/u/p/1.ts", fakeFetch);
    assert.equal(finalUrl, "http://edge02.tv.test:8080/live/u/p/1.ts");
    assert.equal(aborted, true);
});

import { buildCatchupStreamUrl } from "../js/api/xtream.js";
import { getDemoCatalog, getParentalConfig, PlaylistStore } from "../js/api/playlist-store.js";

test("renderQrSvg scales to Version 7+ for 128-bit pairing URLs", () => {
    const longUrl = "https://tsabryibr.github.io/TSIPTV/pairing-web/?topic=tsiptv-0123456789abcdef0123456789abcdef#key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const svg = renderQrSvg(longUrl, 254);
    assert.ok(svg.includes('viewBox="0 0 45 45"') || svg.includes('viewBox="0 0 49 49"'), "Expected QR v7 (45x45) or v8 (49x49)");
});

test("parental PIN is stored as salted SHA-256 hash, never cleartext", () => {
    const storage = createMemoryStorage();
    const p1 = saveProfile({ type: "m3u", name: "Kids", m3uUrl: "http://a/1.m3u" }, storage);
    setParentalPin("4321", storage, p1.id);
    const cfg = getParentalConfig(storage, p1.id);
    assert.ok(cfg.pin.startsWith("sha256:"));
    assert.ok(!cfg.pin.includes("4321"));
    assert.equal(verifyParentalPin("4321", storage, p1.id), true);
    assert.equal(verifyParentalPin("0000", storage, p1.id), false);
});

test("buildCatchupStreamUrl formats Xtream timeshift URL and getDemoCatalog loads", async () => {
    const startSec = Math.floor(Date.UTC(2026, 11, 26, 14, 30, 0) / 1000);
    const stopSec = startSec + 3600;
    const url = buildCatchupStreamUrl(
        { serverUrl: "http://tv.test:8080", username: "u", password: "p" },
        99,
        startSec,
        stopSec
    );
    assert.equal(url, "http://tv.test:8080/timeshift/u/p/60/2026-12-26:14-30/99.ts");

    const store = new PlaylistStore();
    const demo = await store.loadFromConfig({ type: "demo" });
    assert.ok(demo.channels.length >= 2);
    assert.ok(demo.movies.length >= 2);
    assert.deepEqual(demo, getDemoCatalog());
});

import { DEFAULT_SETTINGS, getSettings, updateSettings } from "../js/api/settings-store.js";

test("settings-store persists and merges defaults", () => {
    const storage = createMemoryStorage();
    assert.deepEqual(getSettings(storage), DEFAULT_SETTINGS);

    const updated = updateSettings({ autoLoadLast: true, liveFormat: "ts", epgOffsetHours: 2 }, storage);
    assert.equal(updated.autoLoadLast, true);
    assert.equal(updated.liveFormat, "ts");
    assert.equal(updated.epgOffsetHours, 2);
    assert.equal(updated.bufferTimeoutSec, 10);
    assert.deepEqual(getSettings(storage), updated);
});

test("parseM3U handles commas inside quoted attributes and relative URLs", () => {
    const sample = `#EXTM3U
#EXTINF:-1 tvg-logo="https://img/a,b.png" group-title="News, Sports",Channel One
live/ch1.m3u8
`;
    const parsed = parseM3U(sample, "http://cdn.example.com/list/main.m3u");
    assert.equal(parsed.channels.length, 1);
    assert.equal(parsed.channels[0].name, "Channel One");
    assert.equal(parsed.channels[0].logo, "https://img/a,b.png");
    assert.equal(parsed.categories.live[0].name, "News, Sports");
    assert.equal(parsed.channels[0].streamUrl, "http://cdn.example.com/list/live/ch1.m3u8");
});

test("AvPlayAdapter stale prepareAsync callback does not close active stream", async () => {
    let closeCalls = 0;
    let firstSuccessCb = null;
    globalThis.window = {
        innerWidth: 1920,
        innerHeight: 1080,
        webapis: {
            avplay: {
                open() {},
                setDisplayRect() {},
                setDisplayMethod() {},
                setTimeoutForBuffering() {},
                setStreamingProperty() {},
                setListener() {},
                getState() { return "IDLE"; },
                stop() {},
                close() { closeCalls += 1; },
                play() {},
                getDuration() { return 0; },
                prepareAsync(onSuccess) {
                    if (!firstSuccessCb) firstSuccessCb = onSuccess;
                }
            }
        }
    };
    globalThis.document = { getElementById: () => null };
    const { AvPlayAdapter } = await import("../js/player/avplay-adapter.js");
    const adapter = new AvPlayAdapter();
    adapter.openAndPlay("http://tv.test/ch1.ts", 0);
    const closeAfterFirst = closeCalls;
    adapter.openAndPlay("http://tv.test/ch2.ts", 0);
    const closeAfterSecond = closeCalls;
    firstSuccessCb();
    assert.equal(closeCalls, closeAfterSecond, "Stale prepareAsync must not close the new stream");
    assert.ok(closeAfterFirst >= 1);
});

test("parseM3U rejects non-HTTP/HTTPS protocols", () => {
    const sample = `#EXTM3U
#EXTINF:-1,Local File
file:///etc/passwd
#EXTINF:-1,FTP Stream
ftp://example.com/live.ts
#EXTINF:-1,Valid Stream
https://example.com/live.m3u8
`;
    const parsed = parseM3U(sample, "https://example.com/list.m3u");
    assert.equal(parsed.channels.length, 1);
    assert.equal(parsed.channels[0].name, "Valid Stream");
    assert.equal(parsed.movies.length, 0);
});

test("loadM3UPlaylist resolves relative URLs against final redirected res.url", async () => {
    const fakeFetch = async () => ({
        ok: true,
        url: "https://cdn.final.test/playlists/sub/main.m3u",
        text: async () => "#EXTM3U\n#EXTINF:-1,News\n../streams/news.m3u8\n"
    });
    const parsed = await loadM3UPlaylist("https://short.test/p", fakeFetch);
    assert.equal(parsed.channels.length, 1);
    assert.equal(parsed.channels[0].streamUrl, "https://cdn.final.test/playlists/streams/news.m3u8");
});

test("QrPairingSession rejects payload arriving after TTL expires during a long poll", async () => {
    let received = null;
    let statusMsg = "";
    let session = null;
    const fakeFetch = async () => {
        // Force session expiry while poll is in flight
        session.expiresAt = Date.now() - 10;
        const key = await crypto.subtle.importKey("raw", session.keyBytes, "AES-GCM", false, ["encrypt"]);
        const iv = new Uint8Array(12).fill(5);
        const plain = JSON.stringify({ type: "m3u", m3uUrl: "http://tv.test/list.m3u" });
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain)));
        const body = JSON.stringify({
            v: 1,
            iv: Buffer.from(iv).toString("base64"),
            ct: Buffer.from(ct).toString("base64")
        });
        return { ok: true, text: async () => body };
    };
    session = new QrPairingSession(
        (p) => { received = p; },
        (msg) => { statusMsg = msg; },
        60000,
        fakeFetch
    );
    session.start();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(received, null);
    assert.ok(statusMsg.toLowerCase().includes("expired"));
});

test("storage cache invalidates on write and avoids phantom state when setItem throws", () => {
    const map = new Map();
    let failWrites = false;
    const storage = {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => {
            if (failWrites) throw new Error("QuotaExceededError");
            map.set(k, String(v));
        },
        removeItem: (k) => map.delete(k)
    };
    const p1 = saveProfile({ type: "m3u", name: "Test", m3uUrl: "http://a/1.m3u" }, storage);
    assert.equal(isFavorite("live", "ch-1", storage, p1.id), false);
    toggleFavorite("live", "ch-1", storage, p1.id);
    assert.equal(isFavorite("live", "ch-1", storage, p1.id), true);

    failWrites = true;
    assert.throws(() => toggleFavorite("live", "ch-2", storage, p1.id), /QuotaExceededError/);
    assert.equal(isFavorite("live", "ch-2", storage, p1.id), false);
});

test("deleteProfile avoids phantom cache state if setItem throws mid-delete", () => {
    const map = new Map();
    let failWrites = false;
    const storage = {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => {
            if (failWrites) throw new Error("QuotaExceededError");
            map.set(k, String(v));
        },
        removeItem: (k) => map.delete(k)
    };
    const p1 = saveProfile({ type: "m3u", name: "KeepOrFail", m3uUrl: "http://a/1.m3u" }, storage);
    toggleFavorite("live", "ch-99", storage, p1.id);
    assert.equal(isFavorite("live", "ch-99", storage, p1.id), true);

    failWrites = true;
    assert.throws(() => deleteProfile(p1.id, storage), /QuotaExceededError/);
    assert.equal(isFavorite("live", "ch-99", storage, p1.id), true);
    assert.equal(getProfiles(storage).length, 1);
});

import {
    clampSeekTarget,
    formatDelta,
    formatRemaining,
    nextScrubTarget,
    parseTrackLabel
} from "../js/player/player-helpers.js";
import { validateSettingsPatch } from "../js/api/settings-store.js";

test("player-helpers clampSeekTarget, formatRemaining, and formatDelta behave accurately", () => {
    assert.equal(clampSeekTarget(-5000, 120000), 0);
    assert.equal(clampSeekTarget(125000, 120000), 119000);
    assert.equal(clampSeekTarget(45000, 120000), 45000);
    assert.equal(formatRemaining(30000, 120000), "-1:30");
    assert.equal(formatDelta(150000), "+2:30");
    assert.equal(formatDelta(-45000), "-0:45");
});

test("nextScrubTarget accelerates steps, caps short content, and resets on reversal or pause", () => {
    let s = { startMs: 0, targetMs: 0, repeatCount: 0, lastDirection: null, lastMoveAt: 0 };
    const durLong = 2 * 3600 * 1000; // 2 hours
    let t0 = 1000;

    // First press: +10s
    s = nextScrubTarget(s, "right", { durationMs: durLong, nowMs: t0, repeat: false });
    assert.equal(s.targetMs, 10000);

    // Accelerate through 30s at repeatCount >= 3
    for (let i = 0; i < 3; i++) {
        t0 += 150;
        s = nextScrubTarget(s, "right", { durationMs: durLong, nowMs: t0, repeat: true });
    }
    assert.equal(s.repeatCount, 3);
    assert.equal(s.targetMs, 10000 + 10000 + 10000 + 30000);

    // Direction reversal resets step to 10s
    t0 += 150;
    s = nextScrubTarget(s, "left", { durationMs: durLong, nowMs: t0, repeat: false });
    assert.equal(s.repeatCount, 0);
    assert.equal(s.targetMs, 50000);

    // Pause > 1s resets step to 10s
    t0 += 1500;
    s = nextScrubTarget(s, "left", { durationMs: durLong, nowMs: t0, repeat: false });
    assert.equal(s.repeatCount, 0);
    assert.equal(s.targetMs, 40000);

    // Short episode (60s): max step capped at 10% (6000ms)
    let shortState = { startMs: 0, targetMs: 0, repeatCount: 10, lastDirection: "right", lastMoveAt: 1000 };
    shortState = nextScrubTarget(shortState, "right", { durationMs: 60000, nowMs: 1100, repeat: true });
    assert.equal(shortState.targetMs, 6000);
});

test("validateSettingsPatch rejects invalid playback values", () => {
    const clean = validateSettingsPatch({
        seekStepSec: 999,
        osdTimeoutSec: 5,
        displayMode: "BAD_MODE",
        subtitleSize: "large",
        qualityMode: "invalid"
    });
    assert.equal("seekStepSec" in clean, false);
    assert.equal(clean.osdTimeoutSec, 5);
    assert.equal("displayMode" in clean, false);
    assert.equal(clean.subtitleSize, "large");
    assert.equal("qualityMode" in clean, false);
});

test("parseTrackLabel handles valid, malformed, and empty extra_info", () => {
    assert.equal(parseTrackLabel({ extra_info: '{"language":"ara","codec":"aac"}' }, 0, "Audio"), "ara (aac)");
    assert.equal(parseTrackLabel({ extra_info: "{bad json" }, 1, "Audio"), "Audio 2");
    assert.equal(parseTrackLabel({}, 2, "Subtitle"), "Subtitle 3");
});

test("AvPlayAdapter.seekTo clamps target, reports error, and ignores stale seek callbacks", async () => {
    let lastSeekTarget = null;
    let pendingSuccess = null;
    globalThis.window = {
        innerWidth: 1920,
        innerHeight: 1080,
        webapis: {
            avplay: {
                open() {},
                setDisplayRect() {},
                setDisplayMethod() {},
                setTimeoutForBuffering() {},
                setStreamingProperty() {},
                setListener() {},
                getState() { return "PLAYING"; },
                getDuration() { return 100000; },
                stop() {},
                close() {},
                play() {},
                prepareAsync() {},
                seekTo(ms, onOk) {
                    lastSeekTarget = ms;
                    pendingSuccess = onOk;
                }
            }
        }
    };
    globalThis.document = { getElementById: () => null };
    const { AvPlayAdapter } = await import("../js/player/avplay-adapter.js");
    const adapter = new AvPlayAdapter();

    let okCount = 0;
    let okVal = null;
    adapter.seekTo(120000, {
        onSuccess: (ms) => { okCount += 1; okVal = ms; }
    });
    assert.equal(lastSeekTarget, 99000);
    // Simulate closing/changing media before seek callback fires
    const staleCb = pendingSuccess;
    adapter.close();
    staleCb();
    assert.equal(okCount, 0, "Stale seek callback after close must be ignored");

    // Normal seek success
    adapter.seekTo(25000, {
        onSuccess: (ms) => { okCount += 1; okVal = ms; }
    });
    pendingSuccess();
    assert.equal(okCount, 1);
    assert.equal(okVal, 25000);
});

test("AvPlayAdapter.seekTo times out when AVPlay never invokes callback and ignores late callback", async () => {
    let lateCb = null;
    globalThis.window = {
        innerWidth: 1920,
        innerHeight: 1080,
        webapis: {
            avplay: {
                open() {},
                setDisplayRect() {},
                setDisplayMethod() {},
                setTimeoutForBuffering() {},
                setStreamingProperty() {},
                setListener() {},
                getState() { return "PLAYING"; },
                getDuration() { return 100000; },
                stop() {},
                close() {},
                play() {},
                prepareAsync() {},
                seekTo(_ms, onOk) {
                    lateCb = onOk;
                }
            }
        }
    };
    globalThis.document = { getElementById: () => null };
    const { AvPlayAdapter } = await import("../js/player/avplay-adapter.js");
    const adapter = new AvPlayAdapter();

    let okCount = 0;
    let errCount = 0;
    adapter.seekTo(30000, {
        timeoutMs: 40,
        onSuccess: () => { okCount += 1; },
        onError: () => { errCount += 1; }
    });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(errCount, 1);
    assert.equal(okCount, 0);

    // Late callback after timeout must be ignored
    lateCb();
    assert.equal(okCount, 0);
});

test("AvPlayAdapter.getVideoSize uses stream dimensions instead of display rect and setDisplayMode handles storage failure", async () => {
    let appliedMethod = null;
    let streamInfo = [];
    globalThis.localStorage = {
        getItem: () => null,
        setItem: () => { throw new Error("QuotaExceededError"); }
    };
    globalThis.window = {
        innerWidth: 1920,
        innerHeight: 1080,
        webapis: {
            avplay: {
                setDisplayRect() {},
                setDisplayMethod(m) { appliedMethod = m; },
                getCurrentStreamInfo() { return streamInfo; },
                getTotalTrackInfo() { return []; }
            }
        }
    };
    globalThis.document = { getElementById: () => ({ clientWidth: 1920, clientHeight: 1080 }) };
    const { AvPlayAdapter } = await import("../js/player/avplay-adapter.js");
    const adapter = new AvPlayAdapter();

    // No dimensions in stream info -> returns null instead of display rect 1920x1080
    assert.equal(adapter.getVideoSize(), null);

    // Stream info has 1280x720 -> returns actual video dimensions
    streamInfo = [{ type: "VIDEO", extra_info: '{"Width":1280,"Height":720}' }];
    assert.deepEqual(adapter.getVideoSize(), { width: 1280, height: 720 });

    // Storage failure still applies display mode to AVPlay and reports saved: false
    const res = adapter.setDisplayMode("PLAYER_DISPLAY_MODE_FULL_SCREEN");
    assert.equal(appliedMethod, "PLAYER_DISPLAY_MODE_FULL_SCREEN");
    assert.deepEqual(res, { mode: "PLAYER_DISPLAY_MODE_FULL_SCREEN", saved: false });
    assert.equal(adapter.getDisplayMode(), "PLAYER_DISPLAY_MODE_FULL_SCREEN");

    // Re-applying display rect uses sessionDisplayMode rather than old saved/default setting
    appliedMethod = null;
    adapter._applyDisplayRect();
    assert.equal(appliedMethod, "PLAYER_DISPLAY_MODE_FULL_SCREEN");

    // Cycling rotates from current sessionDisplayMode (FULL_SCREEN -> AUTO_ASPECT_RATIO)
    const cycled = adapter.cycleDisplayMode();
    assert.equal(appliedMethod, "PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO");
    assert.deepEqual(cycled, { mode: "PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO", saved: false });

    // When storage works, getDisplayMode() and saved setting match
    const mem = new Map();
    globalThis.localStorage = {
        getItem: (k) => (mem.has(k) ? mem.get(k) : null),
        setItem: (k, v) => mem.set(k, String(v))
    };
    const okRes = adapter.setDisplayMode("PLAYER_DISPLAY_MODE_LETTER_BOX");
    assert.deepEqual(okRes, { mode: "PLAYER_DISPLAY_MODE_LETTER_BOX", saved: true });
    assert.equal(adapter.getDisplayMode(), "PLAYER_DISPLAY_MODE_LETTER_BOX");
    assert.equal(JSON.parse(mem.get("tsiptv.settings")).displayMode, "PLAYER_DISPLAY_MODE_LETTER_BOX");
    delete globalThis.localStorage;
});

import {
    renameProfile,
    moveProfileOrder,
    recordProfileStatus,
    sanitizeErrorMessage,
    sanitizeHost
} from "../js/api/playlist-store.js";
import {
    applyCategoryPreferences,
    getCatalogPreferences,
    isItemHidden,
    moveCategoryOrder,
    resetCatalogPreferences,
    toggleHiddenCategory,
    toggleHiddenItem,
    togglePinnedCategory
} from "../js/api/catalog-preferences.js";
import { applyBackup, exportBackup, parseAndValidateBackup } from "../js/api/backup.js";

test("profile rename, reorder, and sanitized status preserve IDs and hide secrets", () => {
    const storage = createMemoryStorage();
    const p1 = saveProfile({ type: "xtream", name: "Main", serverUrl: "http://secret.tv:8080", username: "u1", password: "p1" }, storage);
    const p2 = saveProfile({ type: "m3u", name: "Second", m3uUrl: "https://m3u.test/list?token=abc" }, storage);
    toggleFavorite("live", "ch-1", storage, p1.id);

    const renamed = renameProfile(p1.id, "Living Room", storage);
    assert.equal(renamed.id, p1.id);
    assert.equal(isFavorite("live", "ch-1", storage, p1.id), true);

    const reordered = moveProfileOrder(p2.id, -1, storage);
    assert.equal(reordered[0].id, p2.id);

    const status = recordProfileStatus(p1.id, { ok: false, error: new Error("Failed http://u1:p1@secret.tv:8080/get.php") }, storage);
    assert.equal(status.lastError.includes("secret.tv"), false);
    assert.equal(sanitizeHost("https://example.com:8443/path?tok=1"), "example.com");
    assert.equal(sanitizeErrorMessage("Error at http://user:pass@host/x"), "Error at [server]");
});

test("catalog-preferences handles hide, pin, order, corrupt JSON, and reset without deleting favorites", () => {
    const storage = createMemoryStorage();
    const p1 = saveProfile({ type: "m3u", name: "P1", m3uUrl: "http://a/1.m3u" }, storage);
    toggleFavorite("live", "ch-1", storage, p1.id);

    // Corrupt JSON returns safe defaults
    storage.setItem("tsiptv.catalogPrefs", "{corrupt");
    const empty = getCatalogPreferences(storage, p1.id);
    assert.deepEqual(empty.pinnedCategories.live, []);

    const cats = [{ id: "c1", name: "News" }, { id: "c2", name: "Sports" }, { id: "c3", name: "Kids" }];
    toggleHiddenCategory("live", "c1", storage, p1.id);
    togglePinnedCategory("live", "c3", storage, p1.id);
    moveCategoryOrder("live", "c2", -1, ["c1", "c2", "c3"], storage, p1.id);
    toggleHiddenItem("live", "ch-2", storage, p1.id);

    const prefs = getCatalogPreferences(storage, p1.id);
    const ordered = applyCategoryPreferences(cats, "live", prefs, false);
    assert.deepEqual(ordered.map((c) => c.id), ["c3", "c2"]);
    assert.equal(isItemHidden("live", "ch-1", "c1", prefs), true);
    assert.equal(isItemHidden("live", "ch-2", "c2", prefs), true);
    assert.equal(isItemHidden("live", "ch-3", "c2", prefs), false);

    resetCatalogPreferences("live", storage, p1.id);
    assert.equal(isFavorite("live", "ch-1", storage, p1.id), true);
    assert.equal(applyCategoryPreferences(cats, "live", getCatalogPreferences(storage, p1.id), false).length, 3);
});

test("xmltv matches by normalized channel name, applies per-source offset, and handles timezone", () => {
    const nowSec = Math.floor(Date.UTC(2026, 11, 26, 12, 30, 0) / 1000);
    const xml = `
        <tv>
            <channel id="bbc-one-uk"><display-name>BBC One HD</display-name></channel>
            <programme start="20261226120000 +0000" stop="20261226130000 +0000" channel="bbc-one-uk">
                <title>News at Twelve</title>
            </programme>
        </tv>
    `;
    const map = parseXmltv(xml, nowSec);
    // Match by name without tvgId
    const res = getXmltvNowNext(map, { tvgId: "", name: "BBC One 4K" }, nowSec, 0);
    assert.equal(res.now.title, "News at Twelve");

    // Offset shifts displayed start time without mutating source
    const shifted = getXmltvNowNext(map, { tvgId: "bbc-one-uk", name: "BBC One" }, nowSec, 2);
    assert.ok(shifted.listings[0].start !== res.listings[0].start);
});

test("backup export omits secrets and import validates and restores preferences", () => {
    const srcStorage = createMemoryStorage();
    const p1 = saveProfile({ type: "xtream", name: "Family", serverUrl: "http://tv.test:8080", username: "u", password: "secret_password_123" }, srcStorage);
    toggleFavorite("vod", "mov-7", srcStorage, p1.id);
    setParentalPin("9999", srcStorage, p1.id);

    const json = exportBackup(srcStorage);
    assert.equal(json.includes("secret_password_123"), false);
    assert.equal(json.includes("9999"), false);

    const { summary, data } = parseAndValidateBackup(json);
    assert.equal(summary.profilesCount, 1);
    assert.equal(summary.favoritesCount, 1);

    const dstStorage = createMemoryStorage();
    applyBackup(data, { mode: "replace", storage: dstStorage });
    assert.equal(isFavorite("vod", "mov-7", dstStorage, p1.id), true);

    assert.throws(() => parseAndValidateBackup('{"version": 999}'), /Unsupported backup version/);
});

test("getDefaultProfile resolves default over active, cleans missing default, and saveProfile supports activate=false", async () => {
    const mod = await import("../js/api/playlist-store.js");
    const storage = createMemoryStorage();
    const pA = mod.saveProfile({ type: "m3u", name: "Source A", m3uUrl: "http://a.test/1.m3u" }, storage);
    const pB = mod.saveProfile({ type: "m3u", name: "Source B", m3uUrl: "http://b.test/2.m3u" }, storage);
    // Active is pB; set Active to pA and Default to pB
    mod.setActiveProfileId(pA.id, storage);
    mod.setDefaultProfileId(pB.id, storage);

    assert.equal(mod.getDefaultProfile(storage).id, pB.id);
    assert.equal(mod.getPlaylistConfig(storage).id, pA.id);

    // Editing non-active pB with activate=false keeps pA active
    mod.saveProfile({ ...pB, name: "Source B Edited" }, storage, { activate: false });
    assert.equal(mod.getActiveProfileId(storage), pA.id);
    assert.equal(mod.getProfileById(pB.id, storage).name, "Source B Edited");

    // Deleting pB clears default and falls back to pA
    mod.deleteProfile(pB.id, storage);
    assert.equal(mod.getDefaultProfile(storage).id, pA.id);

    // Corrupt/missing defaultProfileId is cleaned up
    storage.setItem("tsiptv.defaultProfileId", "missing-id");
    assert.equal(mod.getDefaultProfile(storage).id, pA.id);
    assert.equal(storage.getItem("tsiptv.defaultProfileId"), null);

    // Secret redaction in sanitizeErrorMessage
    assert.equal(mod.sanitizeErrorMessage("Auth failed for myUser / myPass123", ["myUser", "myPass123"]), "Auth failed for [redacted] / [redacted]");
});

test("kids mode enforces kidsAllowedCategories across categories and items", async () => {
    const prefsMod = await import("../js/api/catalog-preferences.js");
    const storage = createMemoryStorage();
    const kidsProfile = { id: "kids-1", isKidsMode: true };
    const cats = [{ id: "c-news", name: "News" }, { id: "c-kids", name: "Kids" }, { id: "c-sports", name: "Sports" }];

    // Default safe state: nothing allowed until parent selects
    let prefs = prefsMod.getCatalogPreferences(storage, kidsProfile.id);
    assert.equal(prefsMod.applyCategoryPreferences(cats, "live", prefs, false, kidsProfile).length, 0);
    assert.equal(prefsMod.isItemHidden("live", "ch-1", "c-kids", prefs, kidsProfile), true);

    // Allow c-kids
    prefsMod.setKidsAllowedCategories("live", ["c-kids"], storage, kidsProfile.id);
    prefs = prefsMod.getCatalogPreferences(storage, kidsProfile.id);
    const allowedCats = prefsMod.applyCategoryPreferences(cats, "live", prefs, false, kidsProfile);
    assert.deepEqual(allowedCats.map((c) => c.id), ["c-kids"]);
    assert.equal(prefsMod.isItemHidden("live", "ch-1", "c-kids", prefs, kidsProfile), false);
    assert.equal(prefsMod.isItemHidden("live", "ch-2", "c-news", prefs, kidsProfile), true);
});

test("backup deep merge preserves existing favorites/newer resume and replace removes stale prefs", async () => {
    const prefsMod = await import("../js/api/catalog-preferences.js");
    const storage = createMemoryStorage();
    const p1 = saveProfile({ type: "m3u", name: "P1", m3uUrl: "http://a.test/1.m3u" }, storage);
    toggleFavorite("live", "ch-existing", storage, p1.id);
    saveResumeProgress("vod-1", { type: "vod", title: "Movie", positionMs: 50000, durationMs: 100000 }, storage, p1.id);
    // Extra profile prefs that should be removed on replace
    prefsMod.toggleHiddenCategory("live", "cat-x", storage, "old-profile");

    const incoming = {
        version: 1,
        exportedAt: Date.now(),
        settings: { seekStepSec: 30 },
        profiles: [{ id: p1.id, name: "P1", type: "m3u", host: "a.test" }],
        favorites: { [p1.id]: { live: { "ch-new": true }, vod: { "mov-1": true } } },
        resume: { [p1.id]: { "vod-1": { id: "vod-1", type: "vod", title: "Movie", positionMs: 10000, durationMs: 100000, updatedAt: 100 } } },
        recents: { [p1.id]: ["ch-new", "ch-existing"] },
        catalogPreferences: { [p1.id]: prefsMod.createEmptyPreferences() }
    };

    const { data, summary } = parseAndValidateBackup(JSON.stringify(incoming));
    assert.equal(summary.favoritesCount, 2);
    applyBackup(data, { mode: "merge", storage });

    // Merge keeps both ch-existing and ch-new in live favorites, and keeps newer resume (50000ms)
    assert.equal(isFavorite("live", "ch-existing", storage, p1.id), true);
    assert.equal(isFavorite("live", "ch-new", storage, p1.id), true);
    assert.equal(isFavorite("vod", "mov-1", storage, p1.id), true);
    const resList = getResumeList(storage, p1.id);
    assert.equal(resList.find((r) => r.id === "vod-1").positionMs, 50000);
    assert.equal(prefsMod.getCatalogPreferences(storage, "old-profile").hiddenCategories.live["cat-x"], true);

    // Replace removes old-profile prefs and replaces favorites with incoming only
    applyBackup(data, { mode: "replace", storage });
    assert.equal(isFavorite("live", "ch-existing", storage, p1.id), false);
    assert.equal(isFavorite("live", "ch-new", storage, p1.id), true);
    assert.equal(Boolean(prefsMod.getCatalogPreferences(storage, "old-profile").hiddenCategories.live["cat-x"]), false);
});

test("xmltv handles CDATA, past-only programmes returning null now/next, and URL-matched stale TTL", async () => {
    const xmltvMod = await import("../js/api/xmltv.js");
    const nowSec = Math.floor(Date.UTC(2026, 11, 26, 15, 0, 0) / 1000);
    const xml = `
        <tv>
            <programme start="20261226100000 +0000" stop="20261226110000 +0000" channel="ch1">
                <title><![CDATA[<b>Old Show</b>]]></title>
                <desc><![CDATA[Past <i>episode</i>]]></desc>
            </programme>
        </tv>
    `;
    const map = xmltvMod.parseXmltv(xml, nowSec);
    const entry = map.get("ch1")[0];
    assert.equal(entry.title, "Old Show");
    assert.equal(entry.description, "Past episode");

    // All programmes in past -> now: null, next: null
    const nowNext = xmltvMod.getXmltvNowNext(map, "ch1", nowSec, 0);
    assert.equal(nowNext.now, null);
    assert.equal(nowNext.next, null);

    // Stale cache: matching urlHash & within TTL succeeds; mismatched URL or expired TTL fails
    const url1 = "https://epg.example.com/guide1.xml?token=secret1";
    const url2 = "https://epg.example.com/guide2.xml?token=secret2";
    const staleStore = {
        getCachedEpg: async () => ({
            urlHash: xmltvMod.hashEpgUrl(url1),
            cachedAt: Date.now() - 2 * 3600 * 1000,
            entries: [["ch1", [entry]]],
            nameIndex: []
        }),
        setCachedEpg: async () => {}
    };
    const failFetch = async () => { throw new Error("offline"); };

    const hit = await xmltvMod.loadXmltvEpg(url1, failFetch, 5000, "p1", staleStore);
    assert.equal(hit.stale, true);
    assert.equal(hit.map.get("ch1").length, 1);

    const mismatch = await xmltvMod.loadXmltvEpg(url2, failFetch, 5000, "p1", staleStore);
    assert.equal(mismatch.size, 0);
});

test("backup preserves episode season and episodeNum in resume", () => {
    const srcStorage = createMemoryStorage();
    const p1 = saveProfile({ type: "xtream", name: "Series", serverUrl: "http://tv.test", username: "u", password: "p" }, srcStorage);
    saveResumeProgress(
        "ep-42",
        { type: "episode", title: "Show • S2E5", seriesId: "ser-1", categoryId: "cat-1", season: "2", episodeNum: 5, positionMs: 120000, durationMs: 2400000 },
        srcStorage,
        p1.id
    );

    const json = exportBackup(srcStorage);
    const { data } = parseAndValidateBackup(json);
    const dstStorage = createMemoryStorage();
    applyBackup(data, { mode: "replace", storage: dstStorage });

    const restored = getResumeList(dstStorage, p1.id).find((r) => r.id === "ep-42");
    assert.equal(restored.season, "2");
    assert.equal(restored.episodeNum, 5);
});

test("applyBackup rolls back earlier writes when a later setItem fails", () => {
    const map = new Map();
    map.set("tsiptv.settings", JSON.stringify({ seekStepSec: 15 }));
    map.set("tsiptv.favorites", JSON.stringify({ p1: { live: { "ch-orig": true } } }));
    const failingStorage = {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => {
            if (k === "tsiptv.resume") throw new Error("QuotaExceededError");
            map.set(k, String(v));
        },
        removeItem: (k) => map.delete(k)
    };

    const incoming = {
        version: 1,
        exportedAt: Date.now(),
        settings: { seekStepSec: 30 },
        profiles: [],
        favorites: { p1: { live: { "ch-new": true } } },
        resume: { p1: { "vod-1": { id: "vod-1", type: "vod", title: "M", positionMs: 1000, durationMs: 5000, updatedAt: 10 } } },
        recents: {},
        catalogPreferences: {}
    };
    const { data } = parseAndValidateBackup(JSON.stringify(incoming));
    assert.throws(() => applyBackup(data, { mode: "replace", storage: failingStorage }), /QuotaExceededError/);

    assert.equal(JSON.parse(map.get("tsiptv.settings")).seekStepSec, 15);
    assert.equal(JSON.parse(map.get("tsiptv.favorites")).p1.live["ch-orig"], true);
    assert.equal(Boolean(JSON.parse(map.get("tsiptv.favorites")).p1.live["ch-new"]), false);
    assert.equal(map.has("tsiptv.resume"), false);
});

test("setParentalPin refuses to clear PIN while profile is in Kids Mode", async () => {
    const mod = await import("../js/api/playlist-store.js");
    const storage = createMemoryStorage();
    const p1 = mod.saveProfile({ type: "m3u", name: "Kids", m3uUrl: "http://a.test/1.m3u", isKidsMode: true }, storage);
    mod.setParentalPin("1234", storage, p1.id);
    assert.throws(() => mod.setParentalPin("", storage, p1.id), /KIDS_MODE_PIN_REQUIRED/);

    // Once Kids Mode is turned off, clearing PIN succeeds
    mod.saveProfile({ ...p1, isKidsMode: false }, storage);
    mod.setParentalPin("", storage, p1.id);
    assert.equal(mod.getParentalConfig(storage, p1.id).pin, "");
});

test("clearResumeHistory with typeFilter clears vod and episode histories independently", async () => {
    const mod = await import("../js/api/playlist-store.js");
    const storage = createMemoryStorage();
    const p1 = mod.saveProfile({ type: "m3u", name: "P1", m3uUrl: "http://a.test/1.m3u" }, storage);
    saveResumeProgress("mov-1", { type: "vod", title: "Movie 1", positionMs: 20000, durationMs: 100000 }, storage, p1.id);
    saveResumeProgress("ep-1", { type: "episode", title: "Show • S1E1", seriesId: "ser-1", positionMs: 30000, durationMs: 90000 }, storage, p1.id);

    mod.clearResumeHistory(storage, p1.id, "vod");
    let list = getResumeList(storage, p1.id);
    assert.equal(list.some((x) => x.id === "mov-1"), false);
    assert.equal(list.some((x) => x.id === "ep-1"), true);

    mod.clearResumeHistory(storage, p1.id, "episode");
    list = getResumeList(storage, p1.id);
    assert.equal(list.length, 0);
});
