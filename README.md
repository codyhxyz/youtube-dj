# YouTube DJ

A two-deck DJ app for macOS that mixes anything on YouTube, with **real-time pitch shifting
independent of tempo**. Put any two YouTube tracks in the same key and the same BPM, and mix them live.

**[Download for Mac](https://github.com/codyhxyz/youtube-dj/releases/latest/download/YouTube-DJ-arm64.dmg)** · [youtubedj.codyh.xyz](https://youtubedj.codyh.xyz) · Apple Silicon, macOS 13+ · signed and notarized

![Platform](https://img.shields.io/badge/macOS-Apple%20Silicon-black) ![License](https://img.shields.io/badge/license-AGPL--3.0-green)

![YouTube DJ: two YouTube tracks beat-matched, deck B key-synced −5 semitones to B minor](media/app.png)

## Pitch is the point

- **±12 semitones at 1-cent resolution, independent of tempo.** Move the pitch while a track plays:
  you hear the new pitch in 7–13 ms, with no clicks. It's exact too, within 0.005% from 55 Hz up,
  because the stretcher only time-stretches and the transposition is done separately by sinc resampling.
- **Key lock** is on by default, so tempo changes never move the pitch. Turn it off for vinyl-style pitch-follows-tempo.
- **Key detection with Camelot codes**, shown as the key you'll actually hear after the shift.
- **KEY SYNC** finds the smallest shift that puts a deck in the same key as the other deck, or in a
  key that mixes with it. The pitch strip labels every semitone with the key you'd land on, and marks
  the ones that mix with the other deck.
- The library highlights tracks that are key-compatible with what's playing.

## Everything else a DJ needs

- **Two views:** Essentials has five buttons per deck, including one-click **Match** for speed, beat and key. Pro has every control below.
- **Any YouTube track:** search, or press `⌘V` anywhere (or drop a link on a deck) to load a video link, youtu.be, Shorts, YouTube Music, or a whole playlist.
- **Browse YouTube inside the app:** the real site in its own tab, with load buttons on video thumbnails.
- **BPM and beatgrid detection**, plus **SYNC**, which matches tempo (handling half and double time) and lines up the beats.
- **Tempo** ±8 / ±16 / ±50%, nudge, and scrubbing or pitch-bending by dragging the waveform.
- **CDJ-style cue**, 8 hot cues, beat loops from ¼ to 32 beats, loop in/out, halve and double, beat jump, and quantize.
- **Mixer:** trim, 3-band isolator EQ with full kills, a one-knob low-pass/high-pass filter,
  channel faders, a crossfader with smooth or cut curves, a master limiter, and VU meters.
- **Headphone cue** on a second audio output device, with cue mix and cue volume.
- **Record your mix** to `~/Music/YouTube DJ/Recordings/`.
- **Waveforms colored by frequency band:** a zoomed scrolling view of both decks with beat ticks, and a full-track overview per deck.
- **Keyboard control:**

| | Deck A | Deck B |
|---|---|---|
| Play / pause | `Z` | `M` |
| Cue | `X` | `N` |
| Sync | `C` | `B` |
| Pitch −/+ 1 semitone | `A` / `S` | `K` / `L` |
| Nudge −/+ (hold) | `Q` / `W` | `O` / `P` |
| Hot cues 1–4 | `1`–`4` | `7`–`0` |
| Crossfader | `←` / `→` | |
| Search | `/` or `⌘F` | |

### Browse YouTube

Open the **Browse** tab and find a video as you would in a browser. Point at its thumbnail and press **A**, **B**
or **Queue**, or open it and use **Load A**, **Load B** or **Queue** above the page.

- YouTube covers the decks to make room. **Show decks** shrinks it; leaving the tab brings the decks back.
- The page is muted so it can't play over your mix. **Page sound** turns it on for previewing.
- After you click in the page, your keys go to YouTube. Click anywhere else in the app to get the deck shortcuts back.

## Install

[Download the DMG](https://github.com/codyhxyz/youtube-dj/releases/latest/download/YouTube-DJ-arm64.dmg),
open it, and drag **YouTube DJ** to Applications. It's signed with a Developer ID and notarized by
Apple, so it opens like any other app.

On first launch the app downloads its own copy of [yt-dlp](https://github.com/yt-dlp/yt-dlp), about 37 MB.
There's no account, no server, and nothing to install with Homebrew.

## How it works

Everything runs on your Mac.

```
main process (Node)                          renderer (Chromium)
├─ managed yt-dlp, updated daily             ├─ AudioEngine: per deck, Signalsmith Stretch (WASM AudioWorklet)
├─ search / resolve / download (opus 251)    │  → trim → isolator EQ → filter → fader → crossfader → limiter
├─ library + settings (atomic JSON)          ├─ analysis Web Worker: band waveform, BPM + beatgrid, key
├─ ytdj-audio:// protocol → cached audio     │
└─ Browse: youtube.com in a sandboxed view   └─ React UI; waveforms and meters drawn on canvas each frame
```

1. A track you pick is downloaded once as the best audio YouTube offers (opus 251 or m4a 140, never
   transcoded) into `~/Library/Application Support/YouTube DJ/cache/`.
2. Chromium decodes the whole track into memory. The deck is playable immediately.
3. A worker analyses it: a waveform at 150 bins/s with low, mid, and high energy, BPM and beatgrid
   (onset envelope and autocorrelation), and key (chromagram correlated against Krumhansl major/minor profiles).
4. Each deck runs a [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) node for
   tempo. We ship a patched build: stock Signalsmith played tones slightly sharp after seeks, and
   its frequency-domain pitch shift put bass notes off-pitch (up to 5% at 55 Hz). Pitch is now done
   by sinc resampling inside the worklet, so it's exact, and pitch changes don't wait on the stretcher.

### yt-dlp and YouTube's JS challenges

YouTube makes yt-dlp solve signature and `n` challenges by running its player JavaScript. If they
fail, yt-dlp prints `Signature solving failed` and quietly falls back to worse formats. The app uses
the official standalone `yt-dlp_macos`, which bundles the EJS challenge solver, and runs it with
**the app's own Electron binary as the JavaScript runtime** (`ELECTRON_RUN_AS_NODE=1`):

```
yt-dlp --ignore-config --no-js-runtimes --js-runtimes "node:<YouTube DJ binary>" …
```

It runs with a sealed environment (`PATH=/usr/bin:/bin:/usr/sbin:/sbin`), so a Homebrew `deno` or
`node`, or a personal yt-dlp config, can't change its behavior. Any challenge-solving warning is a
hard error that shows yt-dlp's stderr in the app. It's never ignored.

Why Electron: we tested on 2026-12-01 against real YouTube on a clean PATH.

| Setup | Result |
|---|---|
| Homebrew yt-dlp 2026.10.26 + Deno 2.9.8 | `a.addOnDisposeCallback is not a function`, then `Signature solving failed` |
| yt-dlp_macos 2026.11.23 + Deno 2.9.8 | clean, format 251 |
| yt-dlp_macos 2026.11.23 + Electron 45 as Node | clean, format 251 |

The bug was the old solver in yt-dlp 2026.10.26, not Deno. Electron wins because the app already
ships it, signed: there's no second ~100 MB runtime to download and keep updated. yt-dlp's own
updates, which carry new solver versions, arrive through a daily `yt-dlp -U`. So the Electron
`RunAsNode` fuse must stay enabled.

### Where data lives

| Path | What |
|---|---|
| `~/Library/Application Support/YouTube DJ/bin/` | managed yt-dlp and its last update check |
| `…/cache/<id>.webm` / `.m4a` | downloaded audio |
| `…/library.json` | tracks with analysis, hot cues, and cue point |
| `…/Partitions/youtube/` | the Browse tab's cookies and site data |
| `…/settings.json` | output devices, tempo range, key-lock default, quantize, and crossfader curve |
| `~/Music/YouTube DJ/Recordings/` | your recorded mixes |

## Develop

```sh
npm install
npm run dev            # electron-vite + Electron with hot reload
npm run typecheck      # TypeScript 7 (tsc --noEmit)
npm test               # vitest: analysis accuracy, DSP math, parsing, storage, and a live yt-dlp run against YouTube
npm run test:e2e       # Playwright against the real app and real YouTube, including in-app pitch measurements
npm run test:packaged  # builds the .app, then runs the e2e suite against it on a clean PATH
npm run test:all       # all of the above
npm run dist           # local ad-hoc-signed build → dist/mac-arm64/YouTube DJ.app
npm run release        # Xcode Cloud builds origin/main; then sign, notarize, test, publish a GitHub release
```

The tests hit real YouTube on purpose, because YouTube changing under the app is what breaks it. The
end-to-end suite searches YouTube, loads tracks, plays them, syncs, and key-syncs. Then it plays a
440 Hz sine through the real engine and checks that +12 semitones measures 880 Hz, and that +50% tempo
with key lock stays at 440 Hz. Another suite opens the Browse tab and loads videos by clicking in the real youtube.com.

`YTDJ_USER_DATA=<dir>` runs the app with an isolated profile. `YTDJ_TEST=1` enables the renderer's
test hooks, which ship disabled. `YTDJ_HIDDEN=1` runs with no window, Dock icon, focus, or sound; the
tests set it, so you can keep working while they run. The full design is in [`spec.md`](spec.md).

## License

[AGPL-3.0](LICENSE). Signalsmith Stretch is MIT-licensed (© Geraint Luff); the patched copy is in
`src/renderer/audio/vendor/`. yt-dlp is downloaded at runtime from its official releases and is
Unlicense-licensed.

Downloading from YouTube may conflict with YouTube's Terms of Service. You're responsible for how you use this app.
