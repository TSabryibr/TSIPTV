# LLM Council Transcript (Round 3) — TSIPTV Evaluation

**Date:** 2026-12-26  
**Original User Request:** `/llm-council council the app`

## Framed Question
Evaluate whether TSIPTV is genuinely solid for daily household use, what subtle flaws or regressions still remain, and what is the gap to Samsung Seller Office.

---

## Advisor Responses

### 1. The Executor (Peer Review Letter: A)
Not ready for daily household use, and it will fail Samsung Seller Office QA immediately.
**Showstopper Regression:** Adding `this.callbacks = {}` inside `AvPlayAdapter.close()` broke playback. `openAndPlay()` calls `this.close()` first, while both `player.js` and `live.js` `startMiniPreview()` call `ctx.player.setCallbacks(...)` *before* `openAndPlay()`. Every callback (`onBuffering`, `onReady`, `onTimeUpdate`, `onEnded`, `onError`) is erased before the stream opens. The player stays stuck on `"Buffering..."`, the seek bar never updates, next-episode autoplay never fires, and `fallbackUrl` / `triedFallback` error recovery is dead code.
**Remaining Gaps:** Removing `tsiptv.pairingWebUrl` UI leaves `requireEncrypted` false by default (plaintext `ntfy.sh`); 16/16 Node tests skip `AvPlayAdapter` or views.

### 2. The First Principles Thinker (Peer Review Letter: B)
Violates start-fast, keep-kids-out, never-leak-credentials, stay-reliable:
1. `_bootSequence()` forces `welcome.js` on every launch, even with one profile, and places an unconfirmed **Delete** button beside **Open**.
2. PIN sits plaintext in `localStorage`, and `welcome.js` deletes the entire profile (and `PARENTAL_KEY`) without asking for it.
3. Removing `tsiptv.pairingWebUrl` UI leaves `requireEncrypted = false`, sending plaintext Xtream passwords over public `ntfy.sh` after halving topic entropy to 64 bits.
4. `setup.js` clears `saved.id` whenever `name !== saved.name`, duplicating the profile and stranding favorites/resume/PIN.
5. `config.xml` has `access origin="*"` and `encryption="disable"`, public broker, and `Debug/` contains council reports.

### 3. The Expansionist (Peer Review Letter: C)
Sees a multi-user household platform (`welcome.js` + profile-scoped persistence + IndexedDB cache + `pairing-web` + `en`/`ar` RTL). Suggests hosting `pairing-web/index.html`, justifying `<access origin="*">` with a privacy disclosure, and adding a legal free-to-air demo playlist on `welcome.js`.

### 4. The Contrarian (Peer Review Letter: D)
1. **Mini-preview fallback & error cleanup are dead code:** `startMiniPreview()` calls `setCallbacks({ onError })` before `openAndPlay()`, which calls `close()` and wipes `this.callbacks = {}` (also breaking `AvPlayAdapter.restore()` fallback).
2. **QR pairing leaks plaintext credentials over `ntfy.sh`:** `requireEncrypted` is forced `false` when `tsiptv.pairingWebUrl` is empty.
3. **Parental PIN still leaks locked series:** `home.js` only filters `resumeItems` when `item.type === "vod"`; locked `"episode"` items bypass `isCategoryLocked()`.
4. **Seller Office & test gaps:** 16 Node tests skip `AvPlayAdapter`, `FocusManager`, and Tizen 6.0.

### 5. The Outsider (Peer Review Letter: E)
1. QR pairing drops normal users onto `ntfy.sh`.
2. Welcome screen adds daily launch friction + accidental Delete beside Open.
3. Silent 12 MB XMLTV cap makes 20–50 MB guides look broken (blank listings).
4. Unclear PIN / CH± / PIN-recovery UX.
5. 16 Node tests don't prove remote UX.

---

## Anonymous Peer Reviews
*(Mapping: A = Executor, B = First Principles Thinker, C = Expansionist, D = Contrarian, E = Outsider)*

- **Reviewer 1:** Strongest: D (A close second). Biggest blind spot: C. Missed by all: `app.js` `handleBack()` exits immediately on `welcome` without confirmation; placeholder `id` & root dirs in `.wgt`.
- **Reviewer 2:** Strongest: A (D close behind). Biggest blind spot: C. Missed by all: Leaked `saveInterval` in `player.js` (`exitPlayer()` never clears it, `navigateBackFromPlayer()` nulls `playerController` before `cleanup()`); Tizen 6.0/6.5 CSS breakage (`inset: 0`, `aspect-ratio`).
- **Reviewer 3:** Strongest: A (B & D add real bugs). Biggest blind spot: C. Missed by all: `welcome.js` unguarded background `loadFromConfig()`; `xtream.js` `Promise.allSettled` partial outage wiping IndexedDB; `pairing-web/index.html` failing open without `#key`; `TSIPTV.wgt` zipping council reports.
- **Reviewer 4:** Strongest: D (A sharpest trace, B excels on rename fork & PIN-less delete). Biggest blind spot: C. Missed by all: `welcome.js` background race + 6-catalog RAM spike; `app.js` silent exit on `10009`; missing `0–9` key registration; `.wgt` root clutter.
- **Reviewer 5:** Strongest: A (D second). Biggest blind spot: C. Missed by all: `welcome.js` silent refresh; `app.js` exit without confirmation; `home.js` opens `setup.js` without PIN; `pairing-web/index.html` fails open without `crypto.subtle`.

---

## Chairman's Verdict
**NO-GO for daily household use and Samsung Seller Office.**
- **The One Thing to Do First:** Fix `AvPlayAdapter.close()` / `openAndPlay()` so `close()` stops resetting `this.callbacks = {}` after `setCallbacks()` is called, and add a regression test proving callbacks survive `openAndPlay()`.
- **Three Gates:** (1) Core playback & data integrity (`callbacks`, `saveInterval`, `xtream.js` partial-outage guard, `welcome.js` background guard, `setup.js` `saved.id` on rename); (2) Security & family safety (fail-closed `pairing-web` + PIN-gated Delete/Setup + `"episode"` resume filter); (3) Tizen 6.0 CSS (`inset: 0`, `aspect-ratio`), Return-key exit dialog, `0–9` keys, single-profile auto-entry, and clean `.wgt` packaging.
