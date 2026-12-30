/**
 * @fileoverview Pages set sideways. A journal prints a table too wide for its page turned a
 * quarter, under a running header left upright. Such a page is read in coordinates turned
 * back, in which the table is upright and the header is the turned text.
 * @module src/formats/pdf/turn
 */
import type { Matrix } from './operators.js';

/** Degrees counterclockwise a page's text is turned from reading upright. */
export type Turn = 0 | 90 | 180 | 270;

/**
 * Fewest lines turned text stands on for its page to count as turned. A margin stamp stands
 * on one or two, and can be most of the text of a page that is all figure; the shortest
 * sideways table of 4,700 pages of papers stands on eight.
 */
const MIN_LINES = 5;

/** The way a run with this text matrix runs, or undefined at any other angle. */
export function turnOf(a: number, b: number): Turn | undefined {
  const flat = 0.01;
  if (Math.abs(b) <= flat) return a > 0 ? 0 : a < 0 ? 180 : undefined;
  if (Math.abs(a) <= flat) return b > 0 ? 90 : 270;
  return;
}

/**
 * The way more than half of a page's characters run, 0 when most are upright or none lead. A
 * control code, which a font without a Unicode map gives, counts only toward the whole: a
 * sideways page of them has little to read, and stays dropped.
 */
export function pageTurn(items: readonly { str: string; transform: number[] }[]): Turn {
  const ways = new Map<Turn, { chars: number; lines: Set<number> }>();
  let total = 0;
  for (const { str, transform } of items) {
    total += str.replace(/\s/g, '').length;
    const chars = str.replace(/[\p{Cc}\s]/gu, '').length;
    const [a = 0, b = 0, , , x = 0, y = 0] = transform;
    const turn = turnOf(a, b);
    if (!turn || chars === 0) continue;
    const way = ways.get(turn) ?? { chars: 0, lines: new Set() };
    way.chars += chars;
    way.lines.add(Math.round(turn === 180 ? y : x));
    ways.set(turn, way);
  }
  for (const [turn, { chars, lines }] of ways)
    if (chars > total / 2 && lines.size >= MIN_LINES) return turn;
  return 0;
}

/** How a page is set to be read. */
export interface Placement {
  height: number;
  /** From the page's own coordinates to those it is read in, whose origin is its bottom left corner. */
  matrix: Matrix;
  width: number;
}

/**
 * How a page reads once its text, turned by `turn`, is set upright: the matrix from page
 * coordinates to those, with their origin at the bottom left of the page as it then stands,
 * and its size there. `view` is the page's box `[x0, y0, x1, y1]` in page coordinates, which
 * need not start at 0: a page cut from a printer's sheet often starts at its trim.
 * `multiply(transform, matrix)` turns a run, `mapBox(box, matrix)` a box.
 */
export function upright(turn: Turn, view: readonly number[]): Placement {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = view;
  const [width, height] = [x1 - x0, y1 - y0];
  switch (turn) {
    case 0:
      return { height, matrix: [1, 0, 0, 1, -x0, -y0], width };
    case 90:
      return { height: width, matrix: [0, -1, 1, 0, -y0, x1], width: height };
    case 180:
      return { height, matrix: [-1, 0, 0, -1, x1, y1], width };
    case 270:
      return { height: width, matrix: [0, 1, -1, 0, y1, -x0], width: height };
  }
}
