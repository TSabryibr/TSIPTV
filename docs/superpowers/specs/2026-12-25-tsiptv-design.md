# TSIPTV — Samsung Tizen Smart TV IPTV App Design

**Date:** 2026-12-25  
**Target Platform:** Samsung Tizen TV (`tv-samsung-10.0`, tested on `UA65U8000FUXEG`)  
**App ID:** `OxWw8X9jJA.TSIPTV`

## 1. Overview & Goals
TSIPTV is a fast, 10-foot dark-cinema IPTV player for Samsung Smart TVs supporting both **Xtream Codes API** and **M3U / M3U8** playlists, with **Live TV**, **Movies (VOD)**, and **Series** playback. Playlists can be added via an on-screen TV form or pushed from a phone using a QR code pairing flow.

## 2. Architecture & Module Structure
The app is a zero-build, native ES6+ single-page application (`1920x1080` base layout) packaged directly by `tz build` / `tz pack`.

```text
TSIPTV/
├── index.html                  # App shell, $WEBAPIS/webapis/webapis.js + js/app.js
├── config.xml                  # Tizen privileges (internet, tv.inputdevice, avplay)
├── tizen_web_project.yaml      # Includes css/, js/, index.html, icon.png
├── css/
│   ├── tokens.css              # Dark cinema palette, typography, focus ring tokens
│   ├── layout.css              # 10-foot grid/rail layouts & overlays
│   └── player.css              # Fullscreen player OSD & track picker styles
└── js/
    ├── app.js                  # Bootstrap, router, remote key registration, lifecycle
    ├── nav/
    │   └── focus-manager.js    # Zone/spatial D-pad navigation & focus history
    ├── api/
    │   ├── xtream.js           # Xtream Codes player_api.php client & URL builder
    │   ├── m3u.js              # M3U/M3U8 parser (#EXTINF, tvg-logo, group-title)
    │   └── playlist-store.js   # Normalized store + localStorage persistence
    ├── player/
    │   └── avplay-adapter.js   # Samsung webapis.avplay wrapper + HTML5 <video> fallback
    ├── pairing/
    │   ├── qr.js               # Lightweight QR matrix/SVG generator (zero external CDN)
    │   └── qr-pairing.js       # Pairing room listener (ntfy.sh JSON topic)
    └── views/
        ├── setup.js            # First-run / Settings playlist form + QR pairing panel
        ├── home.js             # Hub: Live TV, Movies, Series, Continue Watching, Settings
        ├── live.js             # 3-pane Live TV: categories, channels, mini-preview/info
        ├── vod.js              # Movies: category rail, search, poster grid, detail modal
        ├── series.js           # Series: category rail, search, seasons & episodes
        └── player.js           # Fullscreen player OSD, seek, channel switch, tracks
```

### Tizen Configuration (`config.xml`)
- Privileges:
  - `http://tizen.org/privilege/internet`
  - `http://tizen.org/privilege/tv.inputdevice`
  - `http://developer.samsung.com/tizen/privilege/avplay`
- Remote key registration in `app.js` via `tizen.tvinputdevice.registerKeyBatch(...)` for `MediaPlay`, `MediaPause`, `MediaPlayPause`, `MediaStop`, `MediaFastForward`, `MediaRewind`, `ChannelUp`, `ChannelDown`, `ColorF0Red`, `ColorF1Green`, `ColorF2Yellow`, `ColorF3Blue`.

## 3. Data Layer & Persistence
Both Xtream Codes and M3U normalize into a unified in-memory structure:
- `categories`: `{ live: Category[], vod: Category[], series: Category[] }`
- `channels`: `Channel[]` (`id`, `name`, `logo`, `categoryId`, `streamUrl`)
- `movies`: `Movie[]` (`id`, `name`, `poster`, `categoryId`, `streamUrl`, `ext`, `plot`, `rating`, `year`)
- `series`: `SeriesItem[]` (`id`, `name`, `poster`, `categoryId`, `plot`, `rating`, `year`)

### Persistence (`localStorage`)
- `tsiptv.playlist`: `{ type: 'xtream' | 'm3u', serverUrl?, username?, password?, m3uUrl?, name?, updatedAt }`
- `tsiptv.resume`: Map of `itemId -> { type: 'vod' | 'episode', title, poster, streamUrl, positionMs, durationMs, updatedAt }` (LRU capped at 200 entries).

### Large Playlist Performance
- Render category lists immediately; render channel/poster grids in chunked/windowed slices (`100` items per batch or virtualized window) so 10,000+ item playlists remain responsive on TV hardware.

## 4. 10-Foot UI & Navigation
- **Focus Manager (`focus-manager.js`):** Tracks focusable elements (`[data-focusable]`) within active zones/modals, supports directional `ArrowUp/Down/Left/Right` movement, `Enter` activation, `Back` (`10009` on Tizen, `Escape`/`Backspace` in browser) stack navigation, and `scrollIntoView({ block: 'nearest' })`.
- **Views:**
  1. **Setup / Playlist:** Two-column layout — manual Xtream/M3U form on the left, QR code + 6-character pairing code on the right.
  2. **Home:** Navigation cards for Live TV, Movies, Series, and Settings, plus a Continue Watching strip when resume items exist.
  3. **Live TV:** Categories column + Channel list column + Preview/Now-Playing info panel. `Enter` opens Fullscreen Player; `ChannelUp`/`ChannelDown` switches channels.
  4. **Movies (VOD):** Category rail + search input + poster grid + detail modal with **Play** / **Resume from MM:SS**.
  5. **Series:** Category rail + search input + poster grid → Series detail view with Season tabs and Episode list with resume progress bars.
  6. **Fullscreen Player:** Auto-hiding OSD (`4s` timeout) showing title, live badge or seek bar, Play/Pause, ±15s seek (VOD/Series), Audio/Subtitle track cycling, and Channel Up/Down (Live).

## 5. Playback (`AVPlay`) & QR Pairing
- **`avplay-adapter.js`:**
  - Uses `webapis.avplay` when available on Samsung TV (`open`, `setDisplayRect(0, 0, 1920, 1080)`, `prepareAsync`, `play`, `pause`, `seekTo`, `jumpForward`/`jumpBackward`, `getTotalTrackInfo`, `setSelectTrack`, `stop`, `close`).
  - Falls back to `<video>` when `webapis.avplay` is absent (desktop browser testing).
  - Hooks `visibilitychange` to `suspend()` / `restore()` or cleanly `close()` on app exit.
- **`qr-pairing.js`:**
  - Generates a random pairing code (e.g. `tsiptv-<6chars>`) and renders an SVG QR code pointing to a simple mobile-friendly pairing URL or `ntfy.sh` publish endpoint, polling/subscribing via `EventSource` / `fetch` for JSON `{ type, serverUrl, username, password, m3uUrl }`.
  - Validates received payload and auto-fills & loads the playlist on the TV.

## 6. Error Handling & Testing Strategy
- **Network / Auth / Parse Errors:** Displayed inline on Setup/Home without overwriting the last working `tsiptv.playlist` config.
- **Playback Errors:** Non-blocking OSD error banner with **Retry** and **Back** actions; `avplay.close()` always called in `finally` / error handlers.
- **Automated Tests:** Node.js (`node --test`) unit tests covering:
  - `m3u.js` parsing (`#EXTINF`, attributes, Live vs. VOD heuristics, malformed lines)
  - `xtream.js` API normalization & stream URL construction
  - `playlist-store.js` resume state persistence & LRU capping
- **Device Verification:** Build, pack, and install `.wgt` onto `192.168.1.2:26101` (`UA65U8000FUXEG`) via `tz build`, `tz pack`, `tz install`.
