# Changelog

## 0.1.2

- **Clearer message when YouTube blocks downloads.** YouTube sometimes turns away a network that has made many
  requests. The app now says so and what to do, instead of showing a page of technical output.

## 0.1.1

- **New app icon**, replacing the generic Electron one.
- App tests now run hidden and muted, so they no longer open windows on your screen.

## 0.1.0

First release of the from-scratch rebuild: a two-deck DJ app for macOS that mixes anything on YouTube.

- **Real-time pitch shifting independent of tempo:** ±12 semitones at 1-cent resolution, with key lock.
  Pitch is exact (sinc resampling over a patched Signalsmith Stretch) and changes are heard in about 10 ms.
- **Key detection** with Camelot codes. **KEY SYNC** shifts a deck to a compatible key in one press.
- **BPM and beatgrid detection.** **SYNC** matches tempo, including half and double time, and lines up the beats.
- **YouTube input:** search, video links, and playlists, through the app's own managed yt-dlp. It downloads
  the best audio format and needs no Homebrew.
- **Mixer:** isolator EQ with kills, a filter, a crossfader with two curves, a limiter, headphone cue on a second output, and mix recording.
- **Performance controls:** CDJ cue, 8 hot cues, beat loops, beat jump, nudge, waveform scrubbing and bending, and keyboard control.
- Signed with a Developer ID and notarized.
