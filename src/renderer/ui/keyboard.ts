// Global keyboard map (spec §6). Off while typing in a field; "/" or ⌘F focuses search, Esc leaves it.
import { useEffect, type RefObject } from 'react';
import type { DeckId } from '@shared/types';
import { services } from '../state/services';
import { heldStep } from './controls/mapping';

type Action = { deck: DeckId; kind: 'play' | 'cue' | 'sync' | 'pitchDown' | 'pitchUp' | 'nudgeDown' | 'nudgeUp' } | { deck: DeckId; kind: 'hotcue'; index: number };

/** Keyed by KeyboardEvent.code so shift doesn't change the key (shift+1 deletes hot cue 1). */
export const KEYMAP: Record<string, Action> = {
  KeyZ: { deck: 'A', kind: 'play' },
  KeyM: { deck: 'B', kind: 'play' },
  KeyX: { deck: 'A', kind: 'cue' },
  KeyN: { deck: 'B', kind: 'cue' },
  KeyC: { deck: 'A', kind: 'sync' },
  KeyB: { deck: 'B', kind: 'sync' },
  KeyA: { deck: 'A', kind: 'pitchDown' },
  KeyS: { deck: 'A', kind: 'pitchUp' },
  KeyK: { deck: 'B', kind: 'pitchDown' },
  KeyL: { deck: 'B', kind: 'pitchUp' },
  KeyQ: { deck: 'A', kind: 'nudgeDown' },
  KeyW: { deck: 'A', kind: 'nudgeUp' },
  KeyO: { deck: 'B', kind: 'nudgeDown' },
  KeyP: { deck: 'B', kind: 'nudgeUp' },
  Digit1: { deck: 'A', kind: 'hotcue', index: 0 },
  Digit2: { deck: 'A', kind: 'hotcue', index: 1 },
  Digit3: { deck: 'A', kind: 'hotcue', index: 2 },
  Digit4: { deck: 'A', kind: 'hotcue', index: 3 },
  Digit7: { deck: 'B', kind: 'hotcue', index: 0 },
  Digit8: { deck: 'B', kind: 'hotcue', index: 1 },
  Digit9: { deck: 'B', kind: 'hotcue', index: 2 },
  Digit0: { deck: 'B', kind: 'hotcue', index: 3 },
};

export function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT';
}

export function useKeyboard(search: RefObject<HTMLInputElement | null>): void {
  useEffect(() => {
    const { engine } = services();
    const xf = { dir: 0 as -1 | 0 | 1, raf: 0, last: 0 };
    const nudging = new Set<string>();

    const xfTick = (now: number) => {
      if (!xf.dir) return;
      const dt = Math.min(0.05, (now - xf.last) / 1000);
      xf.last = now;
      engine.mixer.setCrossfader(heldStep(engine.mixer.getState().crossfader, xf.dir, dt, 1.6, -1, 1));
      xf.raf = requestAnimationFrame(xfTick);
    };

    const onDown = (e: KeyboardEvent) => {
      if ((e.key === '/' && !isTypingTarget(e.target)) || (e.metaKey && e.code === 'KeyF')) {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
        return;
      }
      if (isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault();
        const dir = e.code === 'ArrowLeft' ? -1 : 1;
        if (xf.dir !== dir) {
          xf.dir = dir;
          xf.last = performance.now();
          cancelAnimationFrame(xf.raf);
          xf.raf = requestAnimationFrame(xfTick);
        }
        return;
      }
      const a = KEYMAP[e.code];
      if (!a) return;
      e.preventDefault();
      const deck = engine.decks[a.deck];
      const other = engine.decks[a.deck === 'A' ? 'B' : 'A'];
      if (e.repeat && a.kind !== 'pitchDown' && a.kind !== 'pitchUp') return;
      switch (a.kind) {
        case 'play':
          return deck.togglePlay();
        case 'cue':
          return deck.cueDown();
        case 'sync':
          return deck.syncTo(other);
        case 'pitchDown':
        case 'pitchUp': {
          const s = deck.getState().pitchSemis;
          return deck.setPitchSemis(Math.max(-12, Math.min(12, Math.round((s + (a.kind === 'pitchUp' ? 1 : -1)) * 100) / 100)));
        }
        case 'nudgeDown':
        case 'nudgeUp':
          nudging.add(e.code);
          return deck.nudge(a.kind === 'nudgeUp' ? 1 : -1);
        case 'hotcue':
          if (e.shiftKey) return deck.deleteHotCue(a.index);
          return deck.hotCue(a.index);
      }
    };

    const onUp = (e: KeyboardEvent) => {
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        if ((e.code === 'ArrowLeft' ? -1 : 1) === xf.dir) xf.dir = 0;
        return;
      }
      const a = KEYMAP[e.code];
      if (!a) return;
      if (a.kind === 'cue') engine.decks[a.deck].cueUp();
      if ((a.kind === 'nudgeDown' || a.kind === 'nudgeUp') && nudging.delete(e.code)) engine.decks[a.deck].nudge(0);
    };

    // Releasing keys while the window is in the background must still end holds.
    const onBlur = () => {
      xf.dir = 0;
      for (const code of nudging) engine.decks[KEYMAP[code].deck].nudge(0);
      nudging.clear();
    };

    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
      cancelAnimationFrame(xf.raf);
    };
  }, [search]);
}
