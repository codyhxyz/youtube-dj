// What the Pro view left switched on that changes the sound but has no control in Essentials.
import type { ChannelParams, DeckState } from '../audio/api';

export function leftovers(deck: Pick<DeckState, 'loop' | 'keyLock'>, ch: ChannelParams): string[] {
  const names: string[] = [];
  if (ch.trim !== 0) names.push('trim');
  if (ch.eqHigh !== 0 || ch.eqMid !== 0 || ch.eqLow !== 0) names.push('EQ');
  if (ch.filter !== 0) names.push('filter');
  if (deck.loop?.active) names.push('loop');
  if (!deck.keyLock) names.push('key lock off');
  return names;
}
