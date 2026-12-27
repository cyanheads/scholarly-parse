/**
 * @fileoverview Which lines of a PDF table open a row and which go on with the row over
 * them: read from how far apart the lines are set and from whether the text of one goes on
 * in the next.
 * @module src/formats/pdf/row-starts
 */
import { smallest } from '../../model/extremes.js';
import { quantile } from '../../model/lists.js';
import { cellText } from './cells.js';
import type { Line } from './layout.js';
import type { Run } from './load.js';

/** A cell of a table line, in the column it falls in. */
export interface PlacedCell {
  column: number;
  left: number;
  right: number;
  runs: Run[];
}

/** Lines closer than this, in type sizes, are parts of one row: cells of unequal height set level at their middles. */
const LEVEL = 0.68;

/** The farthest apart, in type sizes, that the lines of one cell are set. */
const LEADING = 1.45;

/** How much farther apart than a cell's lines two rows are set, where space tells rows apart. */
const APART = 1.1;

/** What a line's text says of the line over it in each column they share. */
interface Evidence {
  /** Cells whose text does not go on from the cell over them. */
  against: number;
  /** Cells whose text does. */
  going: number;
  /** A value stands under a value: neither is a line of the other's cell. */
  values: boolean;
}

/**
 * Whether each of a table's `lines`, its cells placed in columns, opens a row. The lines of
 * a wrapped cell are set one leading apart, and most tables set their rows farther apart,
 * so a line one leading under its row goes on with it, whatever columns it fills, unless its
 * text says otherwise. The leading and whether rows are set apart from it come from the
 * lines whose text shows which they are ({@link spacing}). Where rows are set no farther
 * apart than the lines of a cell, a line goes on with its row when its first column is empty
 * and its own text reads on, since a label can stand for several rows, or when it is one
 * cell well within the pitch of the rows.
 */
export function rowStarts(lines: Line[], cells: PlacedCell[][]): boolean[] {
  const goesOn = readsOn(cells);
  const gaps = lines.map((line, k) => {
    const above = lines[k - 1];
    const gap = above?.page === line.page && above.column === line.column ? above.y - line.y : 0;
    return gap > 0 ? gap : Number.POSITIVE_INFINITY;
  });
  const { apart, leading } = spacing(lines, cells, gaps, goesOn);
  const isRow = (k: number) => (cells[k]?.length ?? 0) > 1;
  const rowGaps = gaps.filter((gap, k) => Number.isFinite(gap) && isRow(k) && isRow(k - 1));
  const pitch = quantile(rowGaps, 0.5) ?? 0;
  /**
   * Whether line `k` is a wrapped cell's first line set over its row: nearer to the next
   * line, which fills its column, than to the one before. In the first column it can be the
   * label of the rows under it.
   */
  const opensOver = (k: number) => {
    const [cell, ...others] = cells[k] ?? [];
    return (
      !apart &&
      cell !== undefined &&
      others.length === 0 &&
      cell.column > 0 &&
      isRow(k + 1) &&
      (gaps[k + 1] as number) < Math.min(gaps[k] as number, 0.85 * pitch) &&
      (cells[k + 1] ?? []).some(({ column }) => column === cell.column)
    );
  };
  const starts: boolean[] = [];
  let opened = 0;
  // The row being read: the last cell of each column it fills, and that cell's height.
  let row = new Map<number, { cell: PlacedCell; y: number }>();
  // The last line of a row of two that was set level with the first.
  let level = -1;
  for (const [k, line] of lines.entries()) {
    const placed = cells[k] ?? [];
    const gap = gaps[k] as number;
    const over = placed.flatMap((cell) => {
      const last = row.get(cell.column);
      return last ? [{ cell, last }] : [];
    });
    const { against, going, values } = tally(over.map(({ cell, last }) => goesOn(last.cell, cell)));
    /** How far the line is set under the nearest line of a cell it could go on with. */
    const under = over.length > 0 ? smallest(over.map(({ last }) => last.y)) - line.y : gap;
    const near = gap < LEVEL * line.size;
    const beside = near && over.length === 0;
    const joins = () => {
      if (!Number.isFinite(gap) || values) return false;
      if (beside) return true;
      // A label level with the middle of two lines is often the label of two rows, though
      // seldom in the heading.
      if (near && level === k - 1 && under <= LEADING * line.size)
        return going > against || (opened === 1 && going === against);
      if (under <= APART * leading) {
        // A line filling only the first column, over one that fills more, can be a group's label.
        const label = row.size === 1 && row.has(0) && placed.length > 1;
        if (apart && (against === 0 || going > against) && (going > 0 || !label)) return true;
        // Without that space, half its cells must read on: a label over two rows is one cell of them.
        const mostly = going > against && 2 * going >= over.length;
        if (mostly && !placed.some(({ column }) => column === 0)) return true;
      }
      if (opensOver(k - 1)) return true;
      return (
        placed.length === 1 &&
        over.length > 0 &&
        under < 0.85 * pitch &&
        (going > 0 || under === gap || placed[0]?.column !== 0) &&
        !opensOver(k)
      );
    };
    const starting = k === 0 || !joins();
    if (beside && !starting && starts.at(-1)) level = k;
    if (starting) {
      row = new Map();
      opened++;
    }
    for (const cell of placed) row.set(cell.column, { cell, y: line.y });
    starts.push(starting);
  }
  return starts;
}

/**
 * How a table's lines are set, from those whose text shows whether they go on with the line
 * over them: the `leading` of its cells' lines, 0 when none go on, and whether its rows are
 * set `apart` from each other by more than that.
 */
function spacing(
  lines: Line[],
  cells: PlacedCell[][],
  gaps: number[],
  goesOn: ReturnType<typeof readsOn>,
): { apart: boolean; leading: number } {
  const pairs = lines.flatMap((line, k) => {
    const gap = gaps[k] as number;
    if (!Number.isFinite(gap) || gap < LEVEL * line.size) return [];
    const above = new Map((cells[k - 1] ?? []).map((cell) => [cell.column, cell]));
    const evidence = tally(
      (cells[k] ?? []).flatMap((cell) => {
        const last = above.get(cell.column);
        return last ? [goesOn(last, cell)] : [];
      }),
    );
    return [{ ...evidence, gap, set: gap <= LEADING * line.size }];
  });
  const goes = ({ against, going, values }: Evidence) => !values && going > against;
  const cellGaps = pairs.filter((pair) => pair.set && goes(pair)).map(({ gap }) => gap);
  const leading = quantile(cellGaps, 0.5) ?? 0;
  const isTight = ({ gap }: { gap: number }) => gap <= APART * leading;
  const fresh = pairs.filter(({ against, going, values }) => values || against > going);
  return {
    apart:
      leading > 0 && fresh.filter(isTight).length <= 0.25 * fresh.length && !pairs.every(isTight),
    leading,
  };
}

function tally(votes: number[]): Evidence {
  return {
    against: votes.filter((vote) => vote < 0).length,
    going: votes.filter((vote) => vote > 0).length,
    values: votes.includes(Number.NEGATIVE_INFINITY),
  };
}

/** A number, a quantity with its unit, a dash, or a mark: text that does not wrap. */
const VALUE = /^[^\p{L}]*$|^[<>≤≥~∼≈±+−–-]?\s*\d[\d.,]*\s*\p{L}{1,3}$/u;

/**
 * A reader of whether a cell's text goes on from the `last` line over it in its column: 1
 * when it does, a word broken at a hyphen, text left at a comma or taken up at a
 * parenthesis, or a word in lower case that the line over it had no room for; -1 when it
 * does not, a word that line had room for; `-Infinity` when it cannot, a value under a
 * value; 0 when neither shows. Lower case tells nothing in a table whose headings are set in
 * it.
 */
function readsOn(cells: PlacedCell[][]): (last: PlacedCell, cell: PlacedCell) => number {
  // The x each column's text runs to, cells running into the next column aside.
  const lefts: number[] = [];
  for (const { column, left } of cells.flat())
    lefts[column] = Math.min(lefts[column] ?? Number.POSITIVE_INFINITY, left);
  const edges: number[] = [];
  for (const { column, right } of cells.flat())
    if (right <= (lefts[column + 1] ?? Number.POSITIVE_INFINITY))
      edges[column] = Math.max(edges[column] ?? 0, right);
  const headings = (cells[0] ?? []).map(({ runs }) => /\p{L}/u.exec(cellText(runs))?.[0] ?? '');
  const lowerCase =
    2 * headings.filter((letter) => /\p{Ll}/u.test(letter)).length > headings.length;
  return (last, cell) => {
    const [above, text] = [cellText(last.runs), cellText(cell.runs)];
    if (/\p{L}[-‐‑\u00AD]$/u.test(above) && /^\p{Ll}/u.test(text)) return 1;
    if (VALUE.test(above) && VALUE.test(text))
      return /^[([±]/.test(text) || /[(±,–-]$/.test(above) ? 0 : Number.NEGATIVE_INFINITY;
    if (/,$/.test(above) || (/^\(/.test(text) && !VALUE.test(above))) return 1;
    const [first] = cell.runs;
    const word = /^\s*\S+/.exec(first?.text ?? '')?.[0].length ?? 0;
    const width = ((first?.width ?? 0) * word) / (first?.text.length || 1);
    const size = first?.size ?? 0;
    if (last.right + width <= (edges[cell.column] ?? 0) - 0.55 * size)
      return /[,;:/(]$/.test(above) ? 0 : -1;
    return !lowerCase && /^(?:\p{Ll}{2,}(?![\p{N}\p{Lu}])|[),;])/u.test(text) ? 1 : 0;
  };
}
