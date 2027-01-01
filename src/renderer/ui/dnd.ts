// Drag a library row, or a link from a browser, onto a deck (or its waveform lane) to load it.
import type { DragEvent } from 'react';
import type { DeckId, TrackMeta } from '@shared/types';
import { openLinkOnDeck } from '../state/actions';
import { loadTrack } from '../state/loader';

export const TRACK_MIME = 'application/x-ytdj-track';

export function startTrackDrag(e: DragEvent, meta: TrackMeta): void {
  const { id, title, channel, durationSec, thumbnailUrl, url } = meta;
  e.dataTransfer.setData(TRACK_MIME, JSON.stringify({ id, title, channel, durationSec, thumbnailUrl, url } satisfies TrackMeta));
  e.dataTransfer.effectAllowed = 'copy';
}

const LINK_MIME = 'text/uri-list';

export function isTrackDrag(e: DragEvent): boolean {
  return e.dataTransfer.types.includes(TRACK_MIME) || e.dataTransfer.types.includes(LINK_MIME);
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
      // A uri-list can hold several lines, with # for comments; take the first link.
      const link = e.dataTransfer.getData(LINK_MIME).split(/\r?\n/).find((l) => l && !l.startsWith('#'));
      if (!raw && !link) return;
      e.preventDefault();
      if (raw) void loadTrack(deck, JSON.parse(raw) as TrackMeta);
      else void openLinkOnDeck(deck, link!);
    },
  };
}
