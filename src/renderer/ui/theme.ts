// Canvas colors. CSS mirrors these as custom properties in styles/app.css.
import type { DeckId } from '@shared/types';

export const DECK_COLOR: Record<DeckId, string> = { A: '#8ea2ff', B: '#ff9a76' };
export const DECK_COLOR_DIM: Record<DeckId, string> = { A: 'rgba(142,162,255,0.22)', B: 'rgba(255,154,118,0.22)' };

/** Waveform bands: bass glows hot, mids gold, highs ice. */
export const BAND = {
  low: [226, 70, 104] as const,
  mid: [244, 190, 84] as const,
  high: [228, 238, 255] as const,
};

export const CANVAS = {
  well: '#101219',
  grid: 'rgba(200,210,240,0.10)',
  beat: 'rgba(220,226,245,0.30)',
  downbeat: 'rgba(240,244,255,0.75)',
  playhead: '#ffffff',
  cue: '#ffb547',
  loop: 'rgba(80, 220, 170, 0.16)',
  loopEdge: 'rgba(80, 220, 170, 0.9)',
  played: 'rgba(16,18,25,0.62)',
  text: '#c9cddc',
};

/** Hot cue pad colors 1..8. */
export const HOT_CUE_COLORS = ['#ff5f7e', '#ffa04d', '#f2d64b', '#5fdc8a', '#4cd6e0', '#5b8cff', '#a77bff', '#ff74d4'];
