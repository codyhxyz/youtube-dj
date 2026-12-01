# YouTube DJ

A two-deck DJ app for macOS (Apple Silicon) that plays anything on YouTube. Its reason to exist is
**real-time pitch shifting independent of tempo**: put any two YouTube tracks in the same key and
BPM and mix them live. Pitch/tempo is Signalsmith Stretch (WASM AudioWorklet); key and BPM are
detected locally.

Everything runs on your Mac. The app manages its own `yt-dlp`, downloads audio (opus 251 or m4a 140,
never transcoded) into its cache, decodes it in Chromium and does all DSP in Web Audio. See
[`spec.md`](spec.md) for the full design.

## Run

```sh
npm install
npm run dev        # electron-vite dev server + Electron, hot reload
npm run build      # build main / preload / renderer into out/
npm start          # run the built app (electron-vite preview)
```

On first launch the app downloads the official `yt-dlp_macos` from the latest GitHub release into
`~/Library/Application Support/YouTube DJ/bin/` (SHA-256 checked against the release's
`SHA2-256SUMS`). After that it runs `yt-dlp -U` when the last check was more than 24 h ago. The
status, version and any error show in the top bar (`ToolStatus`). Nothing depends on Homebrew.

Data lives in `~/Library/Application Support/YouTube DJ/`:

| Path | What |
|---|---|
| `bin/yt-dlp`, `bin/tools.json` | managed yt-dlp and its last update check |
| `cache/<id>.webm` / `.m4a` | downloaded audio, served to the renderer as `ytdj-audio://track/<id>` |
| `library.json` | cached tracks with analysis, hot cues, cue point (atomic writes) |
| `settings.json` | output devices, tempo range, key-lock default, quantize, crossfader curve, MIDI map |
| `yt-dlp-cache/` | yt-dlp's player/challenge cache |

Recordings go to `~/Music/YouTube DJ/Recordings/`.

Set `YTDJ_USER_DATA=/some/dir` to run with an isolated profile, and `YTDJ_TEST=1` to enable the
renderer's test hooks.

## Test

```sh
npm run typecheck  # tsc 7 (--noEmit)
npm test           # vitest: analysis, DSP math, URL/progress/JSON parsing, library/settings
npm run test:e2e   # builds, then Playwright _electron against the real app and real YouTube

# Live check of the yt-dlp layer outside Electron (downloads yt-dlp + one track into a temp dir):
YTDJ_LIVE=1 npx vitest run tests/unit/main-ytdlp-live.test.ts

# Packaged-app check (after npm run dist): boots from the bundle on a clean PATH, downloads + serves a track.
YTDJ_PACKAGED_APP="dist/mac-arm64/YouTube DJ.app" npx playwright test tests/e2e/main-packaged.spec.ts
```

## Package

```sh
npm run dist       # → dist/mac-arm64/YouTube DJ.app and dist/YouTube DJ-<version>-arm64.dmg
```

The app is ad-hoc signed (`identity: "-"`), arm64 only, and not notarized. Install by dragging
`YouTube DJ.app` to `/Applications`.

## JS runtime choice: Electron as Node

YouTube serves signature and `n` challenges that yt-dlp must solve by running YouTube's player JS
in a real JS runtime with the EJS solver scripts. If they aren't solved, yt-dlp prints
`Signature solving failed` / `n challenge solving failed` and may pick a worse format.

**Decision:** the official standalone `yt-dlp_macos` (it bundles the EJS solver as the `yt_dlp_ejs`
package, so no `--remote-components` are needed), with **the app's own Electron binary as the
runtime**, run as Node via `ELECTRON_RUN_AS_NODE=1`:

```
yt-dlp --ignore-config --no-js-runtimes --js-runtimes "node:<path to the YouTube DJ binary>" …
```

yt-dlp runs with a hermetic environment (`PATH=/usr/bin:/bin:/usr/sbin:/sbin`,
`ELECTRON_RUN_AS_NODE=1`), so a Homebrew `deno`/`node`/`ffmpeg` or a user yt-dlp config can never
change its behavior. Any challenge-solving warning on stderr is treated as a hard error (the download
is rejected with yt-dlp's stderr), never ignored.

Why (tested on 2026-12-01 against real YouTube, on a clean PATH):

| Setup | Result |
|---|---|
| Homebrew yt-dlp 2026.10.26 + Deno 2.9.8 | `[jsc] Error solving 2 challenge requests using "deno" provider: … a.addOnDisposeCallback is not a function`, then `Signature solving failed`, `n challenge solving failed` |
| yt-dlp_macos 2026.11.23 (`yt_dlp_ejs-0.8.0`) + Deno 2.9.8 | clean, format 251 |
| yt-dlp_macos 2026.11.23 (`yt_dlp_ejs-0.8.0`) + Electron 45 as Node (v24.22.3) | clean, format 251: `[jsc:node] Solving JS challenges using node`, no warnings |

The failure was the old EJS solver in yt-dlp 2026.10.26, not the runtime. Deno 2.9.8 is already the
latest Deno, and both runtimes work with the current solver. Electron wins because the app already
ships it: there's no second ~100 MB binary to download, verify and keep updated, it's code-signed with
the app, and its Node version is pinned to the Electron version we test with. yt-dlp's own updates
(which carry new EJS solver versions) still arrive through the daily `yt-dlp -U`.

The one requirement is that the Electron `RunAsNode` fuse stays enabled (the electron-builder default).
