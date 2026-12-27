/**
 * @fileoverview Which lines under (or over) a table's caption are its rows, and those rows
 * as a grid: cells aligned into columns, wrapped cells joined, each table of a document
 * drawing on one budget.
 * @module src/formats/pdf/tables
 */

import { quantile } from '../../model/lists.js';
import type { GridBudget } from '../../model/table-grid.js';
import { left, rightOf } from './cells.js';
import { CAPTION_START, TABLE_LABEL } from './float-labels.js';
import { cellMarkdown, joinLines } from './inline.js';
import type { Line } from './layout.js';
import type { PrintedWords } from './line-breaks.js';
import { isCaptionStart } from './lines.js';
import type { Run } from './load.js';
import { type PlacedCell, rowStarts } from './row-starts.js';

/** Text set smaller than this share of the running text is none of it: lettering, a note. */
export const SMALL = 0.85;

/**
 * Each table caption's rows and note. The rows are the lines under the caption, with the
 * note under them ({@link rowsUnder}), or, for a caption set below its table, the lines
 * before it ({@link rowsAbove}). `captions` holds each caption's lines by its first;
 * `textSize` is the size the running text is set in.
 */
export function tableRows(
  lines: Line[],
  captions: Map<Line, Line[]>,
  lineGap: number,
  textSize: number,
): { claimed: Set<Line>; notes: Map<Line, Line[]>; rows: Map<Line, Line[]> } {
  const claimed = new Set<Line>();
  const notes = new Map<Line, Line[]>();
  const rows = new Map<Line, Line[]>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as Line;
    const caption = captions.get(line);
    if (!caption || !isTableCaption(line)) continue;
    const { found, note } = rowsUnder(
      lines,
      i + caption.length,
      caption.at(-1) as Line,
      lineGap,
      textSize,
      claimed,
    );
    const above = rowsAbove(lines, i, claimed);
    const next = lines[i + caption.length + found.length];
    const captionedBelow = next && isTableCaption(next) && isNearer(above, caption, found);
    const own = found.length === 0 || captionedBelow ? above : found;
    for (const row of own) claimed.add(row);
    rows.set(line, own);
    if (own !== found || note.length === 0) continue;
    for (const part of note) claimed.add(part);
    notes.set(line, note);
  }
  return { claimed, notes, rows };
}

/**
 * Whether a caption with rows on both sides, those under it ending at the next table's
 * caption, stands nearer to the ones above: then the document sets its captions below its
 * tables, and the rows under this one are the next caption's. One line above can be a
 * running head or a figure's lettering, so two are asked for.
 */
function isNearer(above: Line[], caption: Line[], under: Line[]): boolean {
  const [first, last] = [caption[0], caption.at(-1)] as [Line, Line];
  const [over, below] = [above.at(-1), under[0]];
  if (above.length < 2 || !over || !below || below.page !== last.page) return false;
  return over.y - first.y < last.y - below.y;
}

/** Whether a line opens a table's caption, not a figure's or a citation of a table. */
function isTableCaption(line: Line): boolean {
  return isCaptionStart(line) && TABLE_LABEL.test(CAPTION_START.exec(line.text)?.[1] ?? '');
}

/** The lines of several cells right before the caption at `lines[at]`, on its page and in no other table. */
function rowsAbove(lines: Line[], at: number, claimed: Set<Line>): Line[] {
  const page = lines[at]?.page;
  let start = at;
  for (; start > 0; start--) {
    const line = lines[start - 1] as Line;
    if (line.cells.length < 2 || line.caption || claimed.has(line) || line.page !== page) break;
  }
  return lines.slice(start, at);
}

/**
 * The rows under a caption whose last line is `caption`: the lines of several cells from
 * `start` on, and the lines of one cell among them (a group label, a header over several
 * columns, a wrapped cell's next line). A line of one cell counts once a row follows it, so
 * the text under a table ends it; after the last row only a wrapped cell's next line does,
 * set in the row's size and smaller than the running text. The lines after that, too small
 * to be running text, are the table's note.
 */
function rowsUnder(
  lines: Line[],
  start: number,
  caption: Line,
  lineGap: number,
  textSize: number,
  claimed: Set<Line>,
): { found: Line[]; note: Line[] } {
  let end = start;
  while (
    end < lines.length &&
    !isCaptionStart(lines[end] as Line) &&
    !claimed.has(lines[end] as Line)
  )
    end++;
  const candidates = lines.slice(start, end);
  const reach = 1.6 * Math.max(lineGap, rowPitch(candidates), 1.2 * caption.size);
  const atTextSize = (line: Line) => line.size >= textSize - 0.3;
  const found: Line[] = [];
  let waiting: Line[] = [];
  let atText = false;
  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  const wide = (line: Line) =>
    line.x < left + 2.5 * line.size && line.right - line.x > 0.7 * (right - left);
  for (const line of candidates) {
    const above = waiting.at(-1) ?? found.at(-1) ?? caption;
    const gap = above.y - line.y;
    // A caption and a header are often set off from the rows by more than rows are apart.
    const near = (most: number) => gap > 0 && gap <= most;
    if (line.cells.length === 1) {
      if (line.page !== above.page || line.column !== above.column) break;
      if (!near(above === caption ? 2 * reach : reach)) break;
      waiting.push(line);
      continue;
    }
    const row = found.at(-1) ?? line;
    // A header set at the text's size can come back over each group of rows.
    atText ||= found.length === 0 && atTextSize(line);
    // A table cut at the column gutter goes on at its right half's top, level with its header.
    const inPlace = line.page === above.page && line.column === above.column;
    if (inPlace && (!near(2 * reach) || (atTextSize(line) && !atText))) break;
    left = Math.min(left, line.x);
    right = Math.max(right, line.right);
    // Running text fills the measure a table is set across, in a size of its own or over
    // several lines; a label among rows does not.
    const text = waiting.filter((waited) => atTextSize(waited) && wide(waited));
    if (text.length > 1 || text.some((waited) => Math.abs(waited.size - row.size) > 0.3)) break;
    found.push(...waiting, line);
    waiting = [];
  }
  const last = found.at(-1);
  if (!last) return { found, note: [] };
  let above = last;
  for (const line of waiting) {
    const gap = above.y - line.y;
    if (
      Math.abs(line.size - last.size) > 0.3 ||
      gap > 1.6 * lineGap ||
      atTextSize(line) ||
      wide(line)
    )
      break;
    found.push(line);
    above = line;
  }
  const under = waiting.slice(waiting.indexOf(above) + 1);
  const text = under.findIndex((line) => line.size >= textSize * SMALL);
  return { found, note: text === -1 ? under : under.slice(0, text) };
}

/** The median gap between consecutive lines of several cells: how far apart a table's rows are set. */
function rowPitch(lines: Line[]): number {
  const gaps: number[] = [];
  for (const [k, line] of lines.entries()) {
    const above = lines[k - 1];
    if (above && above.cells.length > 1 && line.cells.length > 1 && above.y > line.y)
      gaps.push(above.y - line.y);
  }
  return quantile(gaps, 0.5) ?? 0;
}

/** A table row's cells split at every gap wider than a word space: numeric columns sit closer than prose columns. */
function tableCells(row: Line): Run[][] {
  return row.cells.flatMap((cell) => {
    const parts: Run[][] = [];
    for (const run of cell) {
      const last = parts.at(-1)?.at(-1);
      if (last && run.x - (last.x + last.width) <= 0.45 * Math.min(run.size, last.size))
        parts.at(-1)?.push(run);
      else parts.push([run]);
    }
    return parts;
  });
}

/**
 * Table rows as a grid, charged to the document's `budget`. Columns are the horizontal
 * spans the cells of the fuller rows cover; each cell lands in the column it overlaps, or
 * else the nearest one left of it, so a row with an empty cell or a spanning header keeps
 * the others under their headings. Every row is as wide as the columns, and lines are kept
 * in order while a grid of them fits the cells left. The lines of a wrapped cell are joined
 * into its row, which {@link rowStarts} tells from the rows that follow it.
 */
export function tableGrid(
  rows: Line[],
  budget: GridBudget,
  printed: PrintedWords,
): { rows: string[][]; truncated: boolean } {
  const split = rows.map(tableCells);
  const counts = split.map((cells) => cells.length).filter((count) => count > 1);
  const typical = quantile(counts, 0.5) ?? 0;
  const spans: [number, number][] = [];
  for (const [start, end] of split
    .filter((cells) => cells.length >= typical)
    .flatMap((cells) => cells.map((cell): [number, number] => [left(cell), rightOf(cell)]))
    .sort((a, b) => a[0] - b[0])) {
    const last = spans.at(-1);
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else spans.push([start, end]);
  }
  const kept = Math.min(split.length, Math.floor(budget.cells / spans.length));
  budget.cells -= kept * spans.length;
  const placed = split.slice(0, kept).map((cells) =>
    cells.map((runs): PlacedCell => {
      const [start, end] = [left(runs), rightOf(runs)];
      return { column: columnOf(spans, start, end), left: start, right: end, runs };
    }),
  );
  const starts = rowStarts(rows.slice(0, kept), placed);
  // Each row's text by column, one entry for each of its lines.
  const grid: Map<number, string[]>[] = [];
  for (const [k, cells] of placed.entries()) {
    const line = new Map<number, string>();
    for (const { column, runs } of cells) {
      const before = line.get(column);
      const text = cellMarkdown(runs, rows[k] as Line);
      line.set(column, before ? `${before} ${text}` : text);
    }
    if (starts[k]) grid.push(new Map());
    const row = grid.at(-1) as Map<number, string[]>;
    for (const [column, text] of line) {
      const texts = row.get(column);
      if (texts) texts.push(text);
      else row.set(column, [text]);
    }
  }
  return {
    rows: grid.map((row) => spans.map((_, column) => joinLines(row.get(column) ?? [], printed))),
    truncated: kept < split.length,
  };
}

/**
 * The column of a cell from `left` to `right`: the first span it overlaps, else the last
 * span starting left of it, else the first. The spans are ordered and apart, so the span
 * that settles it is the first ending at or after `left`, found by bisection.
 */
function columnOf(spans: [number, number][], left: number, right: number): number {
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((spans[middle]?.[1] ?? 0) < left) low = middle + 1;
    else high = middle;
  }
  return (spans[low]?.[0] ?? Number.POSITIVE_INFINITY) <= right ? low : Math.max(0, low - 1);
}
