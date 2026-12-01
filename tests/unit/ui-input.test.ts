import { describe, expect, it } from 'vitest';
import { classifyInput } from '../../src/renderer/state/input';

describe('classifyInput', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'resolve'],
    ['youtube.com/watch?v=dQw4w9WgXcQ', 'resolve'],
    ['https://youtu.be/dQw4w9WgXcQ?t=30', 'resolve'],
    ['youtu.be/dQw4w9WgXcQ', 'resolve'],
    ['https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVM', 'resolve'],
    ['https://www.youtube.com/shorts/abcdefghijk', 'resolve'],
    ['https://www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG', 'resolve'],
    ['m.youtube.com/watch?v=dQw4w9WgXcQ', 'resolve'],
    ['dQw4w9WgXcQ', 'resolve'],
    ['PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG', 'resolve'],
    ['daft punk one more time', 'search'],
    ['TaylorSwift', 'search'],
    ['deadmau5', 'search'],
    ['  ', 'empty'],
    ['', 'empty'],
    ['four tet https://youtu.be/x', 'search'],
  ])('%s → %s', (text, kind) => {
    expect(classifyInput(text)).toBe(kind);
  });
});
