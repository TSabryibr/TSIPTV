import { getSettings } from "./settings-store.js";

/**
 * Normalize an Xtream server base URL (trim trailing slashes).
 * @param {string} serverUrl
 */
export function normalizeServerUrl(serverUrl) {
    let trimmed = String(serverUrl || "").trim().replace(/\/+$/, "");
    if (!trimmed) {
        throw new Error("Server URL is required");
    }
    if (!/^https?:\/\//i.test(trimmed)) {
        trimmed = `http://${trimmed}`;
    }
    return trimmed;
}

function upgradePosterUrl(url) {
    if (!url || typeof url !== "string") return "";
    return url.replace(/(\/image\.tmdb\.org\/t\/p\/)(w92|w154|w185|w300|w342)(\/)/i, "$1w500$3");
}

function buildApiUrl(config, action = "", extraParams = {}) {
    const base = normalizeServerUrl(config.serverUrl);
    const params = new URLSearchParams({
        username: config.username,
        password: config.password
    });
    if (action) {
        params.set("action", action);
    }
    for (const [key, val] of Object.entries(extraParams)) {
        if (val !== undefined && val !== null && val !== "") {
            params.set(key, String(val));
        }
    }
    return `${base}/player_api.php?${params.toString()}`;
}

async function fetchJson(url, fetchImpl = fetch, timeoutMs = 15000) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        const res = await fetchImpl(url, controller ? { signal: controller.signal } : undefined);
        if (!res.ok) {
            throw new Error(`Xtream API error (${res.status})`);
        }
        return await res.json();
    } catch (err) {
        if (err && err.name === "AbortError") {
            throw new Error("Xtream server request timed out");
        }
        throw err;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

export function buildLiveStreamUrl(config, streamId, ext = "ts") {
    const base = normalizeServerUrl(config.serverUrl);
    const suffix = ext ? `.${ext}` : "";
    return `${base}/live/${encodeURIComponent(config.username)}/${encodeURIComponent(config.password)}/${streamId}${suffix}`;
}

export function buildVodStreamUrl(config, streamId, ext = "mp4") {
    const base = normalizeServerUrl(config.serverUrl);
    return `${base}/movie/${encodeURIComponent(config.username)}/${encodeURIComponent(config.password)}/${streamId}.${ext}`;
}

export function buildSeriesStreamUrl(config, episodeId, ext = "mp4") {
    const base = normalizeServerUrl(config.serverUrl);
    return `${base}/series/${encodeURIComponent(config.username)}/${encodeURIComponent(config.password)}/${episodeId}.${ext}`;
}

export function buildCatchupStreamUrl(config, streamId, startTimestamp, stopTimestamp) {
    const base = normalizeServerUrl(config.serverUrl);
    const d = new Date(Number(startTimestamp) * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    const startStr = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}:${pad(d.getUTCHours())}-${pad(d.getUTCMinutes())}`;
    const durationMins = Math.max(1, Math.round((Number(stopTimestamp) - Number(startTimestamp)) / 60));
    return `${base}/timeshift/${encodeURIComponent(config.username)}/${encodeURIComponent(config.password)}/${durationMins}/${startStr}/${streamId}.ts`;
}

/**
 * Authenticate and fetch Live, VOD, and Series catalogs from an Xtream Codes server.
 */
export async function loadXtreamPlaylist(config, fetchImpl = fetch) {
    const authUrl = buildApiUrl(config);
    const authData = await fetchJson(authUrl, fetchImpl);
    const userInfo = authData && authData.user_info;

    if (!userInfo || String(userInfo.auth) === "0") {
        throw new Error("Invalid Xtream username or password");
    }
    if (userInfo.status && userInfo.status !== "Active") {
        throw new Error(`Xtream account status: ${userInfo.status}`);
    }

    const results = await Promise.allSettled([
        fetchJson(buildApiUrl(config, "get_live_categories"), fetchImpl),
        fetchJson(buildApiUrl(config, "get_live_streams"), fetchImpl),
        fetchJson(buildApiUrl(config, "get_vod_categories"), fetchImpl),
        fetchJson(buildApiUrl(config, "get_vod_streams"), fetchImpl),
        fetchJson(buildApiUrl(config, "get_series_categories"), fetchImpl),
        fetchJson(buildApiUrl(config, "get_series"), fetchImpl)
    ]);

    const streamResults = [results[1], results[3], results[5]];
    if (streamResults.every((r) => r.status === "rejected")) {
        const firstErr = streamResults[0].reason;
        throw new Error((firstErr && firstErr.message) || "Failed to load Xtream catalog");
    }

    const val = (idx) => (results[idx].status === "fulfilled" ? results[idx].value : []);
    const liveCatsRaw = val(0);
    const liveStreamsRaw = val(1);
    const vodCatsRaw = val(2);
    const vodStreamsRaw = val(3);
    const seriesCatsRaw = val(4);
    const seriesRaw = val(5);

    const mapCat = (c) => ({
        id: String(c.category_id),
        name: c.category_name || "Uncategorized"
    });

    return {
        categories: {
            live: Array.isArray(liveCatsRaw) ? liveCatsRaw.map(mapCat) : [],
            vod: Array.isArray(vodCatsRaw) ? vodCatsRaw.map(mapCat) : [],
            series: Array.isArray(seriesCatsRaw) ? seriesCatsRaw.map(mapCat) : []
        },
        channels: Array.isArray(liveStreamsRaw)
            ? liveStreamsRaw.map((ch) => {
                  const preferTs = getSettings().liveFormat === "ts";
                  const primaryExt = preferTs ? "ts" : "m3u8";
                  const fallbackExt = preferTs ? "m3u8" : "ts";
                  return {
                      id: `xt-live-${ch.stream_id}`,
                      streamId: ch.stream_id,
                      name: ch.name || "Channel",
                      logo: ch.stream_icon || "",
                      categoryId: String(ch.category_id || ""),
                      tvArchive: Number(ch.tv_archive || 0) === 1,
                      tvArchiveDuration: Number(ch.tv_archive_duration || 0),
                      streamUrl: buildLiveStreamUrl(config, ch.stream_id, primaryExt),
                      fallbackUrl: buildLiveStreamUrl(config, ch.stream_id, fallbackExt),
                      fallbackUrl2: buildLiveStreamUrl(config, ch.stream_id, "")
                  };
              })
            : [],
        movies: Array.isArray(vodStreamsRaw)
            ? vodStreamsRaw.map((m) => {
                  const ext = m.container_extension || "mp4";
                  return {
                      id: `xt-vod-${m.stream_id}`,
                      streamId: m.stream_id,
                      name: m.name || "Movie",
                      poster: upgradePosterUrl(m.stream_icon),
                      categoryId: String(m.category_id || ""),
                      streamUrl: buildVodStreamUrl(config, m.stream_id, ext),
                      ext,
                      plot: "",
                      rating: m.rating || "",
                      year: ""
                  };
              })
            : [],
        series: Array.isArray(seriesRaw)
            ? seriesRaw.map((s) => ({
                  id: `xt-series-${s.series_id}`,
                  seriesId: s.series_id,
                  name: s.name || "Series",
                  poster: upgradePosterUrl(s.cover),
                  categoryId: String(s.category_id || ""),
                  plot: s.plot || "",
                  rating: s.rating || "",
                  year: s.releaseDate || ""
              }))
            : []
    };
}

/**
 * Fetch seasons and episodes for an Xtream series item.
 */
export async function loadXtreamSeriesInfo(config, seriesId, fetchImpl = fetch) {
    const data = await fetchJson(
        buildApiUrl(config, "get_series_info", { series_id: seriesId }),
        fetchImpl
    );

    const seasons = {};
    const rawEpisodes = (data && data.episodes) || {};
    for (const [seasonNum, epList] of Object.entries(rawEpisodes)) {
        if (!Array.isArray(epList)) continue;
        seasons[seasonNum] = epList.map((ep) => {
            const ext = ep.container_extension || "mp4";
            return {
                id: `xt-ep-${ep.id}`,
                episodeId: ep.id,
                episodeNum: ep.episode_num,
                season: seasonNum,
                title: ep.title || `Episode ${ep.episode_num}`,
                plot: (ep.info && ep.info.plot) || "",
                duration: (ep.info && ep.info.duration) || "",
                streamUrl: buildSeriesStreamUrl(config, ep.id, ext)
            };
        });
    }

    return {
        info: (data && data.info) || {},
        seasons
    };
}

function decodeBase64Utf8(str) {
    if (!str || typeof str !== "string") return "";
    const trimmed = str.trim();
    if (!trimmed) return "";
    if (trimmed.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
        return trimmed;
    }
    try {
        const bin = atob(trimmed);
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(decoded)) {
            return trimmed;
        }
        return decoded;
    } catch {
        return trimmed;
    }
}

/**
 * Fetch detailed metadata (cast, plot, director, duration, genre) for an Xtream VOD movie.
 */
export async function loadXtreamVodInfo(config, vodId, fetchImpl = fetch) {
    const data = await fetchJson(
        buildApiUrl(config, "get_vod_info", { vod_id: vodId }),
        fetchImpl
    );
    const info = (data && data.info) || {};
    return {
        plot: info.plot || info.description || "",
        cast: info.cast || info.actors || "",
        director: info.director || "",
        genre: info.genre || "",
        duration: info.duration || "",
        releaseDate: info.releasedate || info.releaseDate || "",
        rating: info.rating || "",
        cover: upgradePosterUrl(info.cover_big || info.movie_image || "")
    };
}

function normalizeEpgListings(raw, offsetHoursOverride = null) {
    if (!Array.isArray(raw)) return { now: null, next: null, listings: [] };
    const offsetHrs = offsetHoursOverride !== null && offsetHoursOverride !== undefined ? Number(offsetHoursOverride) || 0 : Number(getSettings().epgOffsetHours) || 0;
    const offsetSec = offsetHrs * 3600;
    const nowSec = Math.floor(Date.now() / 1000) - offsetSec;
    const listings = raw.map((item) => {
        const startTs = Number(item.start_timestamp || 0);
        const stopTs = Number(item.stop_timestamp || 0);
        const startStr = item.start
            ? String(item.start).replace(/^\d{4}-\d{2}-\d{2}\s+/, "").slice(0, 5)
            : "";
        const endStr = item.end
            ? String(item.end).replace(/^\d{4}-\d{2}-\d{2}\s+/, "").slice(0, 5)
            : "";
        return {
            id: item.id,
            title: decodeBase64Utf8(item.title),
            description: decodeBase64Utf8(item.description),
            start: startStr,
            end: endStr,
            startTimestamp: startTs,
            stopTimestamp: stopTs,
            nowPlaying: Number(item.now_playing || 0) === 1,
            hasArchive: Number(item.has_archive || 0) === 1
        };
    });

    let nowIdx = listings.findIndex((x) => x.nowPlaying);
    if (nowIdx < 0) {
        nowIdx = listings.findIndex(
            (x) => x.startTimestamp > 0 && x.stopTimestamp > 0 && x.startTimestamp <= nowSec && nowSec < x.stopTimestamp
        );
    }
    if (nowIdx < 0) nowIdx = 0;

    return {
        now: listings[nowIdx] || null,
        next: listings[nowIdx + 1] || null,
        listings
    };
}

/**
 * Fetch Now/Next EPG listings for an Xtream Live TV stream.
 * Tries get_short_epg first, then falls back to get_simple_data_table.
 */
export async function loadXtreamShortEpg(config, streamId, limit = 6, fetchImpl = fetch) {
    let raw = [];
    try {
        const shortData = await fetchJson(
            buildApiUrl(config, "get_short_epg", { stream_id: streamId, limit }),
            fetchImpl
        );
        raw = (shortData && shortData.epg_listings) || [];
    } catch {
        raw = [];
    }

    if (!Array.isArray(raw) || raw.length === 0) {
        try {
            const tableData = await fetchJson(
                buildApiUrl(config, "get_simple_data_table", { stream_id: streamId }),
                fetchImpl
            );
            raw = (tableData && tableData.epg_listings) || [];
        } catch {
            raw = [];
        }
    }

    return normalizeEpgListings(raw, config && config.epgOffsetHours);
}
