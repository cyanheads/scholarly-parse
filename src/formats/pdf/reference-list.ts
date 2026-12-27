/**
 * @fileoverview The running heads and feet of the pages a reference list covers, which are
 * no part of it.
 * @module src/formats/pdf/reference-list
 */
import { cellText } from './cells.js';
import type { Line } from './layout.js';

/** Pages a cell is set on, at one height, to be a running head or foot. */
const RUNNING_PAGES = 3;

/**
 * Lines whose every cell with a word in it is set at the same height (within a point) on
 * three pages or more, page numbers aside: running heads and feet set too far into the
 * page for the layout to drop. Compared cell by cell, since a page's gutter can divide a
 * head that is one row elsewhere. In body text a short line can recur so by chance, so
 * this is for a reference list's pages alone.
 */
export function runningLines(lines: Line[]): Set<Line> {
  const pages = new Map<string, Set<number>>();
  const key = (text: string, y: number) => `${y} ${text}`;
  const worded = lines.map((line) => {
    // Each cell at its own height: a row's is that of its largest cell.
    const cells = line.cells
      .map((cell) => ({
        text: cellText(cell).replace(/^\d+ | \d+$/g, ''),
        y: Math.round(cell[0]?.y ?? line.y),
      }))
      .filter(({ text }) => /\p{L}{2}/u.test(text));
    for (const { text, y } of cells)
      pages.set(key(text, y), (pages.get(key(text, y)) ?? new Set()).add(line.page));
    return { cells, line };
  });
  const known = new Map<string, boolean>();
  const recurs = ({ text, y }: { text: string; y: number }) => {
    const at = key(text, y);
    const answer =
      known.get(at) ??
      new Set([y - 1, y, y + 1].flatMap((near) => [...(pages.get(key(text, near)) ?? [])])).size >=
        RUNNING_PAGES;
    known.set(at, answer);
    return answer;
  };
  return new Set(
    worded.filter(({ cells }) => cells.length > 0 && cells.every(recurs)).map(({ line }) => line),
  );
}
