/**
 * @fileoverview A reference list set in more columns than the page's text: Royal Society
 * and iScience pages run one column of text over a list in three, and ASM and BMC pages one
 * or two columns over a list whose own gutter the page's gutter search misses. Their rows
 * then hold a cell from each column side by side. The list's own columns are found from
 * where its cells start, and its lines are read down each column in turn.
 * @module src/formats/pdf/reference-columns
 */
import { append, largest } from '../../model/extremes.js';
import { groupBy } from '../../model/lists.js';
import { linesSize } from './body-type.js';
import { cellText, rightOf } from './cells.js';
import type { Line } from './layout.js';
import type { Run } from './load.js';

/** One cell of a list's line, with the edges it spans. */
interface Cell {
  left: number;
  right: number;
  runs: Run[];
}

/** Lines sharing a left edge that show a column starting there. */
const COLUMN_STARTS = 3;

/** The narrowest a list column is set, in ems: an entry's number stands in a narrower one. */
const NARROWEST = 10;

/** How far left of a column's lines, in ems, its entries' numbers or first lines hang. */
const HANG = 3;

/** The most columns a page sets a list in; cells lined up in more are not a list's. */
const MOST_COLUMNS = 4;

function edged(line: Line): Cell[] {
  return line.cells.map((runs) => ({ left: runs[0]?.x ?? line.x, right: rightOf(runs), runs }));
}

/**
 * The left edges of a list's columns on one page, the first column's among them. A column
 * starts at an x where three or more of the page's cells do, at least ten ems past the
 * column before it, that one line in five or fewer runs across. The cells running across
 * are kept count of from left to right, so the page is read in one pass.
 */
function columnStarts(lines: Line[], cells: Cell[], size: number): number[] {
  const byLeft = cells.toSorted((a, b) => a.left - b.left);
  const byRight = cells.toSorted((a, b) => a.right - b.right);
  const starts = [byLeft[0]?.left ?? 0];
  const passed = new Set<Cell>();
  const open = new Set<Cell>();
  let nextLeft = 0;
  for (const [i, { left: x }] of byLeft.entries()) {
    if (x < (starts.at(-1) as number) + NARROWEST * size) continue;
    if ((byLeft[i + COLUMN_STARTS - 1]?.left ?? Number.POSITIVE_INFINITY) > x + 1.5) continue;
    while ((byRight[passed.size]?.right ?? Number.POSITIVE_INFINITY) <= x - 1) {
      const cell = byRight[passed.size] as Cell;
      passed.add(cell);
      open.delete(cell);
    }
    while (nextLeft < i && (byLeft[nextLeft] as Cell).left < x - HANG * size) {
      const cell = byLeft[nextLeft++] as Cell;
      if (!passed.has(cell)) open.add(cell);
    }
    if (open.size > lines.length / 5) continue;
    starts.push(x);
    if (starts.length > MOST_COLUMNS) return [];
  }
  return starts;
}

/**
 * How far left a cell of the column starting at `x` can start: a hang before it, but past
 * where the lines of the column before it end, so the last word of a justified line, set
 * wide of the rest, stays on its line.
 */
function hangEdge(cells: Cell[], x: number, size: number): number {
  const hang = x - HANG * size;
  const before = cells.filter((cell) => cell.left < hang && cell.right <= x - 1);
  return Math.max(hang, largest(before.map((cell) => cell.right)));
}

/** A line of the cells a row has in one column, on the baseline of its own text. */
function columnLine(row: Line, cells: Cell[], column: number): Line {
  const runs = cells.flatMap((cell) => cell.runs);
  const main = runs.find((run) => Math.abs(run.size - row.size) <= 0.3) ?? runs[0];
  return {
    ...row,
    bold: runs.every((run) => run.bold || !run.text.trim()),
    cells: cells.map((cell) => cell.runs),
    column,
    right: largest(cells.map((cell) => cell.right)),
    text: cells.map((cell) => cellText(cell.runs)).join(' '),
    x: cells[0]?.left ?? row.x,
    y: main?.y ?? row.y,
  };
}

/**
 * A reference list's lines in reading order. A page whose rows hold cells of two of the
 * list's columns is read column by column, within each band between lines that run across
 * them; every other page keeps the order it was laid out in.
 */
export function inColumns(lines: Line[]): Line[] {
  return [...groupBy(lines, (line) => line.page).values()].flatMap(pageInColumns);
}

function pageInColumns(lines: Line[]): Line[] {
  const size = linesSize(lines);
  const rows = lines.map((line) => ({ cells: edged(line), line }));
  const all = rows.flatMap((row) => row.cells);
  const starts = columnStarts(lines, all, size);
  if (starts.length < 2) return lines;
  const [, ...edges] = starts.map((x) => hangEdge(all, x, size));
  const columnOf = (cell: Cell) => edges.findLastIndex((edge) => cell.left >= edge) + 1;
  const columns = rows.map((row) => row.cells.map(columnOf));
  if (columns.every((row) => new Set(row).size === 1)) return lines;

  const ordered: Line[] = [];
  let band: Line[][] = starts.map(() => []);
  const flush = () => {
    for (const column of band)
      append(
        ordered,
        column.sort((a, b) => b.y - a.y),
      );
    band = starts.map(() => []);
  };
  for (const [index, { cells, line }] of rows.entries()) {
    const across = cells.some((cell, k) => {
      const next = starts[(columns[index]?.[k] ?? 0) + 1];
      return next !== undefined && cell.right > next + size;
    });
    if (across) {
      flush();
      ordered.push(line);
      continue;
    }
    for (const [k, column] of band.entries()) {
      const own = cells.filter((_, at) => columns[index]?.[at] === k);
      if (own.length > 0) column.push(columnLine(line, own, k));
    }
  }
  flush();
  return ordered;
}
