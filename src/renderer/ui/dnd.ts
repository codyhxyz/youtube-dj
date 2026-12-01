// Drag a library row onto a deck (or its waveform lane) to load it.
import type { DragEvent } from 'react';
import type { DeckId, TrackMeta } from '@shared/types';
import { loadTrack } from '../state/loader';

export const TRACK_MIME = 'application/x-ytdj-track';

export function startTrackDrag(e: DragEvent, meta: TrackMeta): void {
  const { id, title, channel, durationSec, thumbnailUrl, url } = meta;
  e.dataTransfer.setData(TRACK_MIME, JSON.stringify({ id, title, channel, durationSec, thumbnailUrl, url } satisfies TrackMeta));
  e.dataTransfer.effectAllowed = 'copy';
}

export function isTrackDrag(e: DragEvent): boolean {
  return e.dataTransfer.types.includes(TRACK_MIME);
}

/** Props for an element that loads a dropped track into `deck`. */
export function deckDropProps(deck: DeckId, setOver: (over: boolean) => void) {
  return {
    onDragOver(e: DragEvent) {
      if (!isTrackDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setOver(true);
    },
    onDragLeave() {
      setOver(false);
    },
    onDrop(e: DragEvent) {
      setOver(false);
      const raw = e.dataTransfer.getData(TRACK_MIME);
      if (!raw) return;
      e.preventDefault();
      void loadTrack(deck, JSON.parse(raw) as TrackMeta);
    },
  };
}
