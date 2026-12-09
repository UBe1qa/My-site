import { describe, expect, it } from 'vitest';
import { pickShownEval } from '../eval';
import type { PositionEval } from '../../types/chess';

function ev(depth: number, cps: number[]): PositionEval {
  const lines = cps.map((cp, i) => ({
    multipv: i + 1,
    depth,
    score: { cp, mate: null },
    pv: ['e2e4'],
    pvSan: ['e4'],
  }));
  return {
    depth,
    score: lines[0]?.score ?? { cp: 0, mate: null },
    bestMove: 'e2e4',
    bestMoveSan: 'e4',
    pv: ['e2e4'],
    pvSan: ['e4'],
    lines,
  };
}

describe('one position shows one engine result', () => {
  const stored = ev(14, [720, 700]);

  it('keeps the stored review result while the live search is shallower', () => {
    expect(pickShownEval(stored, ev(9, [810, 640, 500]), false)).toBe(stored);
  });

  it('switches to the live result once it is as deep as the stored one', () => {
    const live = ev(14, [760, 750, 540]);
    expect(pickShownEval(stored, live, false)).toBe(live);
  });

  it('switches to a shallower live result when its search has finished', () => {
    const live = ev(12, [760, 750, 540]);
    expect(pickShownEval(stored, live, true)).toBe(live);
  });

  it('uses whichever result exists when the other is missing', () => {
    const live = ev(6, [30]);
    expect(pickShownEval(null, live, false)).toBe(live);
    expect(pickShownEval(stored, null, false)).toBe(stored);
    expect(pickShownEval(stored, ev(20, []), true)).toBe(stored);
    expect(pickShownEval(null, null, false)).toBeNull();
  });

  it("the shown score is the score of the shown result's first line", () => {
    for (const [live, done] of [
      [ev(9, [810, 640, 500]), false],
      [ev(20, [760, 750, 540]), false],
      [ev(12, [690, 650]), true],
    ] as const) {
      const shown = pickShownEval(stored, live, done)!;
      expect(shown.score).toEqual(shown.lines![0].score);
    }
  });
});
