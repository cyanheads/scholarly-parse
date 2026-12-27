/**
 * @fileoverview The cells of a row: runs set close enough to be one piece of text, their
 * edges, and their plain text.
 * @module src/formats/pdf/cells
 */
import { largest } from '../../model/extremes.js';
import type { Run } from './load.js';

/** A row split into cells wherever the gap between runs is wider than a word space can be. */
export function cellsOf(row: Run[]): Run[][] {
  const cells: Run[][] = [];
  let current: Run[] = [];
  let right = Number.NEGATIVE_INFINITY;
  for (const run of row) {
    // Measured in the smaller of the two sizes: a small label beside a headline is its own cell.
    const size = Math.min(run.size, current.at(-1)?.size ?? run.size);
    if (current.length > 0 && run.x - right > Math.max(1.2 * size, 6)) {
      cells.push(current);
      current = [];
    }
    current.push(run);
    right = Math.max(right, run.x + run.width);
  }
  if (current.length > 0) cells.push(current);
  return cells;
}

/** Where a cell starts. */
export function left(cell: Run[]): number {
  return cell[0]?.x ?? 0;
}

/** Where a cell ends. */
export function rightOf(cell: Run[]): number {
  return largest(cell.map((run) => run.x + run.width));
}

/** Plain text of a cell's runs, spaced where the runs are apart. */
export function cellText(cell: Run[]): string {
  let text = '';
  let right: number | undefined;
  for (const run of cell) {
    if (
      right !== undefined &&
      run.x - right > 0.12 * run.size &&
      !/\s$/.test(text) &&
      !/^\s/.test(run.text)
    )
      text += ' ';
    text += run.text;
    right = run.x + run.width;
  }
  return text.replace(/\s+/g, ' ').trim();
}

/** Whether `right` follows `left` with no word space between them: under 0.12 em apart, no whitespace at the join. */
export function abuts(left: Run, right: Run): boolean {
  return (
    right.x - (left.x + left.width) <= 0.12 * right.size &&
    !/\s$/.test(left.text) &&
    !/^\s/.test(right.text)
  );
}

/**
 * Whether the regular run at `index` sits inside a bold word: bold runs abut it on both
 * sides (`Con` · `fl` · `ict`), as pdf.js reports a ligature or an apostrophe drawn from
 * another, regular font. A curly quotation mark drawn so belongs to the bold word it
 * quotes when it abuts it (an opening mark the word after it, a closing one the word
 * before) and the run on its other side is bold or there is none: `a` · `“` · `Beacon` ·
 * `”` · `to`.
 */
export function insideBoldWord(runs: Run[], index: number): boolean {
  const [before, run, after] = [runs[index - 1], runs[index], runs[index + 1]];
  if (run === undefined) return false;
  if (/^[“‘]$/u.test(run.text))
    return after?.bold === true && abuts(run, after) && (before === undefined || before.bold);
  if (/^[”’]$/u.test(run.text))
    return before?.bold === true && abuts(before, run) && (after === undefined || after.bold);
  return (
    /^\S+$/.test(run.text) &&
    before?.bold === true &&
    after?.bold === true &&
    abuts(before, run) &&
    abuts(run, after)
  );
}
