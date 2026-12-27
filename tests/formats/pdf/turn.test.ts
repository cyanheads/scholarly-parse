/**
 * @fileoverview Which way most of a page's text runs, and the matrix that turns the page so
 * that text reads upright.
 * @module tests/formats/pdf/turn.test
 */
import { describe, expect, it } from 'vitest';
import { type Box, type Matrix, mapBox, multiply } from '../../../src/formats/pdf/operators.js';
import { pageTurn, type Turn, upright } from '../../../src/formats/pdf/turn.js';

/** A run's text matrix at 10 pt, running the way each turn does. */
const RUNNING: Record<Turn, readonly [number, number, number, number]> = {
  0: [10, 0, 0, 10],
  90: [0, 10, -10, 0],
  180: [-10, 0, 0, -10],
  270: [0, -10, 10, 0],
};

/** `count` runs of `text`, each on a line of its own, 12 pt apart. */
function lines(turn: Turn, count: number, text = 'twenty characters ab') {
  return Array.from({ length: count }, (_, i) => ({
    str: text,
    transform: [...RUNNING[turn], turn % 180 ? 100 + i * 12 : 72, turn % 180 ? 72 : 100 + i * 12],
  }));
}

describe('pageTurn', () => {
  it('names the way most of a page’s characters run', () => {
    for (const turn of [90, 180, 270] as const) {
      expect(pageTurn([...lines(turn, 9), ...lines(0, 8)])).toBe(turn);
      expect(pageTurn([...lines(turn, 8), ...lines(0, 9)])).toBe(0);
    }
    expect(pageTurn(lines(0, 9))).toBe(0);
    expect(pageTurn([])).toBe(0);
  });

  it('counts characters, not runs', () => {
    expect(pageTurn([...lines(90, 6), ...lines(0, 30, '1.5')])).toBe(90);
    expect(pageTurn([...lines(90, 30, '1.5'), ...lines(0, 6)])).toBe(0);
  });

  it('leaves a page upright under a stamp, however little else it holds', () => {
    const stamp = {
      str: 'arXiv:2101.00001v1 [cs.CL] 1 Jan 2021',
      transform: [0, 20, -20, 0, 32, 240],
    };
    expect(pageTurn([stamp])).toBe(0);
    expect(pageTurn([stamp, ...lines(0, 1, 'Figure 2')])).toBe(0);
    expect(pageTurn(lines(90, 4))).toBe(0);
    expect(pageTurn(lines(90, 5))).toBe(90);
  });

  it('counts text set at another angle only toward the whole', () => {
    const slanted = lines(0, 9).map((run) => ({ ...run, transform: [7, 7, -7, 7, 100, 100] }));
    expect(pageTurn(slanted)).toBe(0);
    expect(pageTurn([...lines(90, 8), ...slanted])).toBe(0);
    expect(pageTurn([...lines(90, 10), ...slanted])).toBe(90);
  });

  it('leaves a sideways page alone when its font has no Unicode map for most of it', () => {
    expect(pageTurn(lines(90, 40, '\u0001\u0002\u0003\u0004a'))).toBe(0);
    expect(pageTurn(lines(90, 40, '\u0001\u0002abcd'))).toBe(90);
  });
});

describe('upright', () => {
  // A page 600 × 800 whose box starts at (10, 20).
  const view = [10, 20, 610, 820];
  /** The upright text matrix of a run turned by `turn` at (x, y), its negative zeros made zero. */
  const at = (turn: Turn, x: number, y: number) =>
    multiply([...RUNNING[turn], x, y] as Matrix, upright(turn, view).matrix).map((n) => n + 0);

  it('sets a run turned any way upright, at its distance from the page’s own edges', () => {
    // 30 pt from the edge the text runs from, and 50 pt above the edge at its foot.
    expect(at(90, 560, 50)).toEqual([10, 0, 0, 10, 30, 50]);
    expect(at(180, 580, 770)).toEqual([10, 0, 0, 10, 30, 50]);
    expect(at(270, 60, 790)).toEqual([10, 0, 0, 10, 30, 50]);
  });

  it('gives the page’s size as it reads, a quarter turn changing width for height', () => {
    expect(upright(0, view)).toMatchObject({ height: 800, width: 600 });
    expect(upright(90, view)).toMatchObject({ height: 600, width: 800 });
    expect(upright(180, view)).toMatchObject({ height: 800, width: 600 });
    expect(upright(270, view)).toMatchObject({ height: 600, width: 800 });
  });

  it('leaves an upright page’s coordinates alone', () => {
    expect(at(0, 72, 700)).toEqual([10, 0, 0, 10, 72, 700]);
  });

  it('maps a box, such as a picture’s, by the same matrix', () => {
    const picture: Box = { bottom: 120, left: 210, right: 310, top: 420 };
    const { matrix } = upright(90, view);
    const { bottom, left, right, top } = picture;
    expect(mapBox([left, bottom, right, top], matrix)).toEqual({
      bottom: 300,
      left: 100,
      right: 400,
      top: 400,
    });
  });
});
