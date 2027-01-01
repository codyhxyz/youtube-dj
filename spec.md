# YouTube DJ — Spec

A two-deck DJ app for macOS that plays anything on YouTube. Its reason to exist is
**real-time pitch shifting independent of tempo**: put any two YouTube tracks in the same key and
the same BPM, and mix them live.

It ships as an installable Mac app (`YouTube DJ.app`). The app runs `yt-dlp` locally on your own
machine and residential IP, decodes the full track into memory, and does all DSP in Web Audio.
Nothing is server-hosted, so nothing can go down out from under you.

## 1. Non-negotiables

These define "it works". Every one of them must be met; none is optional.

1. **Independent pitch and tempo.** Each deck has a pitch control (±12 semitones, 1-cent
   resolution) and a tempo control (±8 / ±16 / ±50 %), and each works without affecting the other.
   Moving the pitch knob while a track is playing is click-free and audible within ~50 ms.
   Quality is Signalsmith Stretch (WASM AudioWorklet), not a granular toy.
2. **Key lock** (on by default). With key lock on, tempo changes never move the pitch. With key
   lock off ("vinyl"), pitch follows tempo (`semitones = pitchKnob + 12·log2(rate)`).
3. **Key detection and key sync.** Every track gets a detected key (shown as a note name and Camelot code).
   KEY SYNC on a deck sets its pitch to the smallest shift (within ±6 semitones) that puts it in the same or
   a Camelot-compatible key as the other deck. The UI always shows the *effective* key after the shift.
4. **BPM detection, beatgrid, and sync.** SYNC matches effective BPM, then phase-aligns to the other
   deck's beatgrid. Half and double BPM are handled (a 70 BPM track syncs to 140).
5. **Any YouTube URL, playlist, or search** loads to a playable deck in under ~6 s for a typical
   4-minute track. yt-dlp must extract cleanly, with **no** "signature/n challenge solving failed"
   warnings, so we always get the best audio format (opus 251 or m4a 140).
6. **Glitch-free audio** with both decks stretching, EQ'ing, and filtering at once on an Apple Silicon Mac.

## 2. Platform and stack (decided)

| Concern | Choice |
|---|---|
| Shell | Electron (latest, 45.x). Chromium gives us AudioWorklet, `AudioContext.setSinkId`, Web MIDI, and MediaRecorder |
| Build | `electron-vite` (main / preload / renderer), `electron-builder` → arm64 `.dmg` + `.app`, ad-hoc signed for local install |
| Language | TypeScript. Typecheck with `typescript@^7` (`tsc --noEmit`, the Go compiler). No ESLint |
| UI | React 19 and plain CSS (CSS custom properties). Waveforms and meters are drawn on `<canvas>` in a rAF loop **outside** React state |
| State | `zustand` for UI state. The audio engine is the source of truth for transport and position |
| Time-stretch / pitch | `signalsmith-stretch` (MIT, WASM AudioWorklet), with one node per deck in buffer mode |
| Audio extraction | `yt-dlp` standalone binary, managed by the app (downloaded and kept updated in `userData/bin`), plus a JS runtime for YouTube's challenges (see §4.1) |
| Tests | `vitest` for pure logic (DSP analysis, math, parsing). Playwright `_electron` for end-to-end tests against the real app and real YouTube |

## 3. Architecture

```
┌──────────────────────────── main process (Node) ─────────────────────────────┐
│ binaries.ts  ensure/update yt-dlp + JS runtime in userData/bin               │
│ ytdlp.ts     search / resolve(url|playlist) / download(id) → cache/<id>.<ext> │
│ library.ts   library.json: cached tracks, analysis, hot cues, cue point      │
│ settings.ts  settings.json                                                   │
│ protocol     ytdj-audio://track/<id>  → streams the cached file              │
│ browser.ts   youtube.com in a native view over the Browse tab (§4.5)         │
│ ipc.ts       implements YtdjApi (src/shared/ipc.ts)                          │
└───────────────────────────────▲──────────────────────────────────────────────┘
                 contextBridge  │  window.ytdj : YtdjApi
┌───────────────────────────────┴──────────── renderer ────────────────────────┐
│ ui/        React: TopBar · DeckPanel×2 · Mixer · Waveforms · Library         │
│ state/     zustand store (library, search, UI prefs) — subscribes to engine  │
│ audio/     AudioEngine (no React): Deck×2 → Mixer → master/cue/recorder      │
│ analysis/  Web Worker: waveform peaks, BPM + beatgrid, key                   │
└──────────────────────────────────────────────────────────────────────────────┘
```

Load flow: user picks a result → `ytdj.download(id)` (shows progress; resolves at once if
cached) → `fetch(ytdj.audioUrl(id))` → `decodeAudioData` → `deck.load(buffer)` (playable now) and
in parallel `analyze()` in the worker → peaks drawn → bpm/key/grid applied to the deck → persisted
with `ytdj.updateTrack`. A cached track's stored analysis is applied immediately. Peaks are always
recomputed because they're cheap and not persisted.

### 3.1 Contracts (source of truth: the files themselves)

- `src/shared/types.ts`: `TrackMeta`, `CachedTrack`, `TrackAnalysis`, `MusicalKey`, `HotCue`,
  `WaveformData`, `Settings`, `DownloadProgress`, `ToolStatus`, and for Browse `BrowserBounds`, `PickedVideo`,
  `BrowserPick`, `BrowserState`.
- `src/shared/ipc.ts`: the `YtdjApi` interface exposed as `window.ytdj`, plus the IPC channel names.
  `ytdj.browser` (`YtdjBrowserApi`) drives the YouTube view.
- `src/renderer/audio/api.ts`: the `AudioEngine` / `Deck` / `Mixer` interfaces and `DeckState`.
- `src/renderer/analysis/api.ts`: `analyzeTrack(buffer) → Promise<{ waveform, analysis }>`.

Changing a contract means changing that file *and* every consumer. Don't fork a local copy.

## 4. Main process

### 4.1 yt-dlp and runtime management
- On launch, make sure `userData/bin/yt-dlp` exists (the official `yt-dlp_macos` release asset, `chmod +x`).
  If it was last checked more than 24 h ago, update it with `yt-dlp -U` and report the result through `ToolStatus`.
  The app must work on a Mac with **no Homebrew**. Don't depend on `/opt/homebrew`.
- YouTube requires a JS runtime and the EJS challenge solver. Pick the combination that **actually
  solves challenges** (verified: the warnings in §1.5 are gone), and wire it up explicitly
  (`--js-runtimes`, `--remote-components ejs:github` or the bundled solver). Note: on this machine, Homebrew
  yt-dlp 2026.10.26 plus Deno 2.9.8 fails with `a.addOnDisposeCallback is not a function`.
  Options to evaluate, in order: latest yt-dlp with a managed Deno binary; latest yt-dlp running
  the Electron binary as Node (`ELECTRON_RUN_AS_NODE=1`). Document the choice in the README.
- Failures surface loudly, as a visible error in the UI with yt-dlp's stderr. No silent fallbacks.

### 4.2 yt-dlp operations
- `search(q, limit=20)`: `ytsearch{limit}:{q}` with `--flat-playlist -J`, mapped to `TrackMeta[]`
  (id, title, channel, duration, thumbnail URL, watch URL).
- `resolve(input)`: accepts a watch URL, youtu.be link, shorts link, music.youtube.com link,
  playlist URL, or bare 11-character id. Returns `TrackMeta[]` (one entry for a video, all entries for a playlist).
- `download(id)`: `-f 251/140/bestaudio`, written into `userData/cache/<id>.<ext>`, with progress
  parsed from `--progress-template` / `--newline` and pushed as `DownloadProgress` events. Concurrent calls for
  the same id share one process. When it finishes, the track is added to the library and the `CachedTrack` is returned.
  The same run prints the video's real metadata, which is what the library stores: a video picked in Browse comes
  with only an id and the page's title. A run that prints no metadata fails.
- No transcoding: Chromium decodes opus/webm and AAC/m4a natively.

### 4.3 Library and persistence
`userData/library.json` maps id → `CachedTrack` (meta, file name, bytes, addedAt, lastPlayedAt,
analysis, hotCues[8], cuePoint). Writes are atomic (temp file plus rename). `settings.json` holds output
devices, tempo range, key-lock default, crossfader curve, and quantize.

### 4.4 Protocol
`ytdj-audio://track/<id>` is registered as a privileged, fetch-able scheme and serves the cached file with the
right content type. It returns 404 if the file isn't cached.

### 4.5 YouTube browser
- A `WebContentsView` laid over the Browse tab, created the first time the tab is opened. It paints above all HTML, so
  the renderer sends its bounds (`show`) and hides it (`hide`) whenever something there has to be read or clicked.
- The page is not trusted. It runs sandboxed in its own session (`persist:youtube`), is refused every permission, and
  gets nothing from the preload. Every `ytdj:*` handler accepts only the app's own page. The one message the YouTube page can send is a
  pick, whose sender, id and target main checks.
- YouTube and Google's sign-in and consent pages open in the view. Every other link opens in the default browser.
  A link or window opens only for a recent press in the view, one per press, and downloads are refused.
- Loading a page never takes the keyboard, and a pick or leaving the tab gives it back, so the deck shortcuts keep working.
- The preload (`src/preload/youtube.ts`) shows A / B / Queue over the thumbnail under the pointer. It recognises a
  thumbnail as a video link of the right size and shape, not by YouTube's class names. If the page moves under the
  pointer, the buttons go away, so they never sit on another video.
- The page starts muted, and is always muted under `YTDJ_HIDDEN=1`. Hiding the view pauses its videos.

## 5. Audio engine (renderer, no React)

### 5.1 Graph
```
Deck:  SignalsmithStretch(buffer mode) → trim → EQ(3-band isolator) → filter → channelFader ─┬→ xfaderGain → masterBus
                                                                                            └ (pre-fader tap) → cueGain → cueBus
masterBus → masterGain → limiter → ctx.destination (ctx.setSinkId = main output)
                                  → MediaStreamDestination → MediaRecorder (when recording)
cueBus (+ cueMix·master) → MediaStreamDestination → <audio>.setSinkId(cue output)
```
- **Stretch node:** set the whole decoded buffer with `addBuffers`, then drive everything through
  `schedule({ input, rate, semitones, loopStart, loopEnd, active })`. Position comes from
  `inputTime`, interpolated between updates by context time × rate so the playhead is smooth at 60 fps.
- **EQ:** a DJ isolator. It's a Linkwitz-Riley-style 3-way split (crossovers at ~250 Hz and ~2.5 kHz),
  with each band's gain from −∞ (kill) to +6 dB, then summed back together. With all bands at 0 dB, the output must be flat.
- **Filter:** one bipolar knob. At center it's bypassed, turning left sweeps a low-pass, and turning right sweeps a
  high-pass. The sweep is exponential, with mild resonance and no zipper noise (use `setTargetAtTime`).
- **Crossfader:** −1..1, with selectable curves: smooth (constant power) or sharp cut (scratch).
- **Limiter:** a DynamicsCompressor set up as a brickwall-ish limiter on master. Never clip the output.
- Every parameter change ramps (≤ 20 ms). No clicks.

### 5.2 Deck behavior
- **Transport:** play/pause. CUE works like a CDJ: while paused, CUE sets the cue point at the
  playhead. While playing, CUE returns to the cue point and pauses. Holding CUE at the cue point
  previews it, and letting go returns to the cue point.
- **Hot cues ×8:** pressing an empty pad sets it, pressing a set pad jumps to it, and shift-pressing deletes it.
  Hot cues are persisted per track. When quantize is on, they snap to the nearest beat.
- **Loops:** beat loops of 1/4, 1/2, 1, 2, 4, 8, 16, and 32 beats, starting at the (quantized) playhead.
  Also loop in/out, halve/double, exit/reloop, and beat jump ±1/±4/±16 beats.
- **Tempo:** the fader sets percent within the selected range. rate = 1 + pct/100. There's a reset button.
- **Pitch:** semitones −12..+12 in 0.01 steps, with buttons for ±1 semitone and ±10 cents, plus a reset button.
  Effective pitch = pitch + (keyLock ? 0 : 12·log2(rate)). Display the effective key.
- **Nudge:** while held, rate goes ±4% (pitch bend for beatmatching by ear), then returns.
- **Sync:** sets this deck's tempo so its effective BPM equals the other deck's (choosing ×½/×1/×2,
  whichever is closest to 0% tempo), then seeks so beat phases match. Phase alignment happens on press, not continuously.
- **Key sync:** see §1.3.
- **Seek:** clicking the overview seeks. Dragging the zoomed waveform scrubs (when paused) or
  temporarily bends (when playing).

### 5.3 Analysis (Web Worker, pure functions, unit-tested)
- **Waveform:** 150 bins/s, and each bin has peak amplitude plus low/mid/high band energy (0–255).
  The UI colors waveforms by band.
- **BPM and first beat:** onset-strength envelope → tempo via autocorrelation/comb filter, restricted
  to 70–180 BPM (folding outside values) → beatgrid phase. It must be accurate to ±0.05 BPM on
  synthetic click/kick tracks and land within ±1 BPM (or a ½/2 multiple) on real dance music.
- **Key:** chromagram (CQT- or FFT-based, 12 bins, tuned) averaged over the track → correlation with
  Krumhansl-Schmuckler (or Temperley) major and minor profiles → `MusicalKey { tonic 0–11, mode, camelot, confidence }`.
  It must pass synthetic tests: a sustained C-major triad progression is detected as C major, and A-minor as A minor.
- A 5-minute track should analyze in under 3 s on an M-series Mac, and the main thread must never block.

## 6. UI

The UI is dark and dense, laid out like professional DJ software (Rekordbox/Serato/Traktor class) but with its own identity.
Everything must fit on a 1440×900 screen without scrolling the main view.

```
┌ TopBar: app name · master meter · REC · output/cue device · tool status (yt-dlp vX ✓) ┐
├ Zoomed waveforms: Deck A above Deck B, shared center playhead, beatgrid ticks,        ┤
│ band-colored, loop region & cue markers. Shows both decks' alignment at a glance.     │
├ Deck A                     │  Mixer             │ Deck B                              ┤
│ title/channel/art          │ trim  trim         │ (mirror of A)                       │
│ overview waveform          │ HI    HI   (kill)  │                                     │
│ BPM eff · KEY eff (camelot)│ MID   MID          │                                     │
│ PITCH knob/± semis/cents   │ LOW   LOW          │                                     │
│ TEMPO fader · range · KLOCK│ FILTER FILTER      │                                     │
│ SYNC · KEY SYNC · nudge    │ CUE   CUE          │                                     │
│ CUE · PLAY · 8 hot cues    │ faders + VU meters │                                     │
│ loop controls · beat jump  │ crossfader · master│                                     │
├ Library: search box (search / paste URL) · Results | Collection | Queue | Browse      ┤
│ rows: art · title · channel · duration · BPM · key(camelot, color-coded compat with   │
│ the loaded decks) · [A] [B] load buttons · download progress · drag row onto a deck   │
└───────────────────────────────────────────────────────────────────────────────────────┘
```
- Knobs and faders support drag (vertical), wheel, double-click to reset, and shift for fine control. They show their value on hover/drag.
- Pitch is visually first-class. Each deck has a large pitch readout (e.g. `+2.35 st`) and an effective key
  badge, and the Library highlights tracks that are key-compatible with the playing deck.
- **Browse** shows youtube.com below a toolbar: back, forward, reload, home, the open video's title, Load A, Load B, Queue, page sound,
  and size. By default it covers the decks and mixer, because the library strip is only ~200 px tall at 1440×900. The top bar
  and zoomed waveforms stay. "Show decks" shrinks it to the strip, and leaving the tab brings the decks back. While the
  decks are covered, the toolbar shows their download status, and their errors appear under it: failed loads with Retry, the rest with Dismiss.
- Errors (download failed, yt-dlp missing, decode failed) appear inline where they happened, with
  the real message. Never fail silently.
- Keyboard (no modifier needed unless the search box is focused, and Esc leaves search):

| Key | Deck A | Deck B |
|---|---|---|
| Play/pause | `Z` | `M` |
| Cue | `X` | `N` |
| Sync | `C` | `B` |
| Pitch −/+ 1 st | `A` / `S` | `K` / `L` |
| Tempo nudge −/+ (hold) | `Q` / `W` | `O` / `P` |
| Hot cues 1–4 | `1`–`4` | `7`–`0` |
| Crossfader | `←` / `→` (hold) | |
| Focus search | `/` or `⌘F` | |

## 7. Extras (after the non-negotiables work)
- **P1:** Record the master to `~/Music/YouTube DJ/Recordings/<timestamp>.webm` (opus) via MediaRecorder,
  with a REC button, elapsed time display, and reveal in Finder.
- **P1:** Headphone cue on a second output device (§5.1), with cue mix and cue volume.
- **P1:** Queue: line up the next tracks. Downloads ahead of time in the background.
- **P2:** Web MIDI learn: right-click any control → "MIDI learn", with mappings persisted.
- **P2:** Manual beatgrid adjust (shift the grid by ±10 ms, set BPM ×2/÷2), persisted.

## 8. Testing and done criteria
1. `npm run typecheck` (tsc 7) is clean, and `npm test` (vitest) is green: analysis accuracy tests, sync
   and key-sync math, loop/quantize math, yt-dlp output parsing, and URL parsing.
2. `npm run test:e2e` (Playwright `_electron`, real network):
   - Search "daft punk one more time" returns results. Loading the first one into Deck A and
     pressing play makes the playhead advance and the master analyser RMS go above the silence threshold.
   - **Pitch proof:** a test hook loads a generated 440 Hz sine into a deck. With pitch +12 st, the
     dominant output frequency is 880 Hz ±2%, and with tempo +50% plus key lock it stays at 440 Hz ±2%. With
     key lock off and tempo +50%, it's ~660 Hz.
   - yt-dlp runs without challenge-solver warnings (check `ToolStatus` / captured stderr).
   - **Browse:** in the real youtube.com, a trusted click on B over a thumbnail loads that video on deck B, and a video opened
     in the page loads on deck A from the toolbar. The library then holds YouTube's own title and channel. The page is
     muted, and leaving the tab hides and pauses it. `YTDJ_SHOT_DIR=<dir>` saves screenshots of the app and the view.
3. `npm run dist` produces `YouTube DJ.app`, which is installed to `/Applications` and launched from
   there on a clean `PATH` (no Homebrew), and plays a track.
4. A human-style smoke test: two tracks in, synced, key-synced, crossfaded, with the pitch knob swept while playing.
   No dropouts, no clicks.

Test hooks are exposed only when `YTDJ_TEST=1`. Production builds don't ship them.

## 9. Out of scope
Windows/Linux, App Store distribution, video on the decks (Browse plays YouTube's own page), streaming without
downloading (the full buffer is needed for waveforms and analysis anyway), stem separation, and a hosted web version.
In Browse: dragging videos out of the page, blocking ads, and posing as another browser.
