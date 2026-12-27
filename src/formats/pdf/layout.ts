/**
 * @fileoverview Text runs → lines in reading order. Runs sharing a baseline form a row;
 * a row splits into cells at wide gaps, so two columns set side by side (or the cells of
 * a table) stay apart. A first page's margin column (a sidebar beside the abstract) is
 * split off and read first. Each page is tested for a two-column gutter, its rows are
 * rebuilt on each side of it, and lines are read left column then right within each band
 * between full-width lines, a table set across both columns among them. Running headers,
 * footers, page numbers, and margin text (a publisher sidebar, line numbers) are dropped.
 * @module src/formats/pdf/layout
 */
import { append, largest } from '../../model/extremes.js';
import { groupBy, quantile } from '../../model/lists.js';
import { boldBesideText, dominantSize, half, linesSize, sized, textSize } from './body-type.js';
import { markCaptions } from './captions.js';
import { cellsOf, cellText, insideBoldWord, left, rightOf } from './cells.js';
import { FLOAT_LABEL, TABLE_LABEL } from './float-labels.js';
import { settleLargeGlyphs } from './large-glyphs.js';
import { respaced } from './letter-spacing.js';
import { type PrintedWords, printedWords } from './line-breaks.js';
import type { Page, Run } from './load.js';
import { type Gutter, gutterAt, gutters, inPageMargin, marginColumn } from './page-columns.js';

/** A line of text in one column: one cell for prose, several for a table row. */
export interface Line {
  /** Set in bold beside a text that is not ({@link boldBesideText}), as each run's own `bold` says too. */
  bold: boolean;
  /** Opens a float's caption, or goes on with one (`markCaptions`). */
  caption?: 'start' | 'text';
  /** Cell texts left to right, as runs; a prose line has one. */
  cells: Run[][];
  /**
   * Column index on a two-column page, `-1` for a line spanning the page, and `-2` for a
   * first-page margin column read apart from the page's other text.
   */
  column: number;
  /** Share of characters set in a math font. */
  math: number;
  page: number;
  right: number;
  size: number;
  text: string;
  x: number;
  y: number;
}

/** The DOI PLOS gives each figure and table, printed on a line of its own under it: `….g001`, `….t002`. */
const FLOAT_DOI = /^https?:\/\/doi\.org\/10\.\S+\.[gt]\d{3}$/;

/**
 * A line saying only that a table or figure goes on over a page: `Table 1 continued on next
 * page`, `(Continued from previous page)`, `Continued`. One naming its float and no page
 * (`Table 1 (continued)`) stays: it opens the part under it.
 */
const CONTINUED_NOTICE =
  /^\(?(?:(?:(?:Table|Figure|Fig\.?) \S+ )?continue[sd] (?:on|from) (?:the )?(?:next|previous) page|continued)\)?\.?$/i;

/** The column index of a first page's margin column: a sidebar beside the abstract. */
export const MARGIN_COLUMN = -2;

/** How far, in points, a margin column's superscripts and subscripts can sit off its first and last baselines. */
const SHIFT = 4;

export interface Layout {
  /** The size most of the text is set in. */
  bodySize: number;
  /** The usual distance between consecutive baselines of body text. */
  lineGap: number;
  lines: Line[];
  /** The words the lines print, which tell a word broken at a hyphen from a compound. */
  printed: PrintedWords;
}

/** Runs sharing a baseline, which `base` sets: the largest of them set in the size it reports. */
interface Row {
  base: Run;
  runs: Run[];
}

/**
 * Runs a page's rows are scanned over, in all, for one drawn under a line's text: many
 * times the corpus's most math-dense page (about 6,000). Past it a run joins the row it is
 * level with, so a page of hostile runs costs time in proportion to its runs.
 */
const UNDER_SCANS = 100_000;

/**
 * Whether `run` is drawn under a row's text rather than on its line: set more than a fifth
 * of the smaller size below the row's baseline, inside a run on that baseline at least
 * four times its width and clear of both its ends by 0.3 of its size. A fraction's
 * numerator from the next line set under a heading's middle is; a subscript at its base
 * run's end, and an accent on its letter's baseline, are not.
 */
function drawnUnder(run: Run, { base, runs }: Row): boolean {
  return runs.some((other) => {
    if (Math.abs(other.y - base.y) > 0.2 * Math.min(other.size, base.size)) return false;
    const margin = 0.3 * other.size;
    return (
      other.width >= 4 * run.width &&
      run.x >= other.x + margin &&
      run.x + run.width <= other.x + other.width - margin
    );
  });
}

/**
 * Whether `run`, level with `row`, is raised over `next` instead: smaller than both bases,
 * more than 0.3 of `row`'s size below its baseline, and from a fifth of the smaller size to
 * half of `next`'s size above `next`'s. A subscript drops less than a superscript rises, so
 * a prime set nearer a formula's tall delimiters than its baseline goes on the formula.
 */
function raisedOver(run: Run, row: Row, next: Row | undefined): boolean {
  if (!next || run.size >= row.base.size || run.size >= next.base.size) return false;
  const rise = run.y - next.base.y;
  return (
    row.base.y - run.y > 0.3 * row.base.size &&
    rise > 0.2 * Math.min(run.size, next.base.size) &&
    rise <= 0.5 * next.base.size
  );
}

/**
 * The runs of a row, sorted left to right, that are raised over the next row: each run
 * hung from the run before it goes where that run goes, and every other run goes when
 * `raised` holds for it. A run hangs from the one before it when it abuts it (under 0.3 of
 * the larger size apart) and drops no more than 0.3 of its size below its baseline when
 * that run is larger, or sits level with it when that run is itself hung. A subscript
 * after its letter (`d₄`, `c₋₁`) stays with the letter when a tall delimiter's pieces set
 * the bases of the rows around it.
 */
function raisedRuns(sorted: Run[], raised: (run: Run) => boolean): Set<Run> {
  const moved = new Set<Run>();
  const hung = new Set<Run>();
  for (const [at, run] of sorted.entries()) {
    const before = sorted[at - 1];
    const drop = before ? before.y - run.y : 0;
    const hangs =
      before !== undefined &&
      Math.abs(run.x - (before.x + before.width)) <= 0.3 * Math.max(run.size, before.size) &&
      ((before.size > run.size && drop > 0 && drop <= 0.3 * before.size) ||
        (hung.has(before) && Math.abs(drop) <= 0.1 * run.size));
    if (hangs) hung.add(run);
    if (hangs ? moved.has(before) : raised(run)) moved.add(run);
  }
  return moved;
}

/** Runs sharing a baseline, left to right: a superscript or subscript joins the line it sits on. */
function rows(runs: Run[]): Row[] {
  const sorted = runs.toSorted((a, b) => b.y - a.y || a.x - b.x);
  const result: Row[] = [];
  let scans = UNDER_SCANS;
  for (const run of sorted) {
    const row = result.at(-1);
    const level = row && Math.abs(row.base.y - run.y) <= 0.5 * Math.max(row.base.size, run.size);
    const below = row && run.y < row.base.y - 0.2 * Math.min(run.size, row.base.size);
    let under = false;
    if (row && level && below && scans > 0) {
      scans -= row.runs.length;
      under = drawnUnder(run, row);
    }
    if (row && level && !under) {
      row.runs.push(run);
      if (sized(run) && (run.size > row.base.size || !sized(row.base))) row.base = run;
    } else {
      result.push({ base: run, runs: [run] });
    }
  }
  for (const [at, row] of result.entries()) {
    const next = result[at + 1];
    if (!next || !row.runs.some((run) => raisedOver(run, row, next))) continue;
    const raised = raisedRuns(
      row.runs.toSorted((a, b) => a.x - b.x),
      (run) => raisedOver(run, row, next),
    );
    if (raised.size === 0) continue;
    row.runs = row.runs.filter((run) => !raised.has(run));
    next.runs.push(...raised);
  }
  for (const row of result) row.runs.sort((a, b) => a.x - b.x);
  return result;
}

/**
 * Rows of a page with a column boundary: assembled on each side of it apart, by
 * each run's left edge, then a row rejoined with the one on the other side whose base
 * shares its baseline (within a fifth of the smaller size), so a line spanning the
 * boundary stays whole. A run off a row's baseline never joins it across the boundary:
 * a footnote line in one column straddling a row in the other, or a superscript level
 * with the other column's row. A row holding a run that crosses the boundary spans it and
 * keeps its rows across the page, so a superscript ending it past the boundary stays on it.
 */
function sideRows(runs: Run[], gutter: Gutter): Row[] {
  const isLeft = (run: Run) => run.x < gutterAt(gutter, run.y) - 2;
  const spanning = rows(runs).filter((row) =>
    row.runs.some((run) => isLeft(run) && run.x + run.width > gutterAt(gutter, run.y) + 2),
  );
  const taken = new Set(spanning.flatMap((row) => row.runs));
  const rest = runs.filter((run) => !taken.has(run));
  const sides = [rows(rest.filter(isLeft)), rows(rest.filter((run) => !isLeft(run)))];
  const tagged = [
    ...sides.flatMap((side, index) => side.map((row) => ({ row, side: index }))),
    ...spanning.map((row) => ({ row, side: -1 })),
  ].sort((a, b) => b.row.base.y - a.row.base.y || a.side - b.side);
  const result: Row[] = [];
  let last: { row: Row; side: number } | undefined;
  for (const entry of tagged) {
    const { base } = entry.row;
    if (
      last &&
      last.side !== entry.side &&
      last.side >= 0 &&
      entry.side >= 0 &&
      Math.abs(last.row.base.y - base.y) <= 0.2 * Math.min(last.row.base.size, base.size)
    ) {
      const [leftRow, rightRow] = last.side === 0 ? [last.row, entry.row] : [entry.row, last.row];
      last.row.runs = [...leftRow.runs, ...rightRow.runs];
      // Both sides are taken: the next row starts afresh.
      last = undefined;
    } else {
      result.push(entry.row);
      last = entry;
    }
  }
  return result;
}

/**
 * A first page's margin column split off before its gutter is sought: the margin's lines,
 * read ahead of the page's others so they fall before the title, and the page without
 * them. Its runs leave before rows are built, so no row joins a margin line to one beside it.
 */
function splitMargin(
  page: Page,
  cells: Run[][][],
  bodySize: number,
): { lines: Line[]; page: Page } | undefined {
  const margin = marginColumn(cells, page, bodySize);
  if (!margin) return;
  const inColumn = (run: Run) =>
    run.x + run.width <= margin.x + 1 &&
    run.y <= margin.top + SHIFT &&
    run.y >= margin.bottom - SHIFT;
  return {
    lines: rows(page.runs.filter(inColumn)).map((row) =>
      makeLine(cellsOf(row.runs), page.number, MARGIN_COLUMN),
    ),
    page: { ...page, runs: page.runs.filter((run) => !inColumn(run)) },
  };
}

/**
 * A bold initial drawn as a glyph of its own that the font maps to a lowercase letter:
 * Nature's Scientific Data sets `Technical Validation` as `t` then `echnical Validation`.
 * A short line whose first run is one lowercase bold letter, abutting a bold run that
 * carries on the word, gets its capital back.
 */
function restoreInitial(cells: Run[][]): Run[][] {
  const [first, ...rest] = cells;
  const [initial, next] = first ?? [];
  if (!first || !initial || !next) return cells;
  const abutting = Math.abs(next.x - (initial.x + initial.width)) <= 0.15 * initial.size;
  const short = cells.map(cellText).join(' ').split(' ').length <= 12;
  if (
    !/^\p{Ll}$/u.test(initial.text) ||
    !/^\p{Ll}/u.test(next.text) ||
    !initial.bold ||
    !next.bold ||
    !abutting ||
    !short
  )
    return cells;
  return [[{ ...initial, text: initial.text.toUpperCase() }, ...first.slice(1)], ...rest];
}

function makeLine(lineCells: Run[][], page: number, column: number): Line {
  const restored = restoreInitial(lineCells);
  const runs = restored.flat();
  const heading = respaced(restored.map(cellText).join(' '));
  const [first] = runs;
  // A letter-spaced heading becomes one run spelling the heading, across the line's width.
  const cells =
    heading && first
      ? [[{ ...first, text: heading, width: largest(restored.map(rightOf)) - first.x }]]
      : restored;
  const chars = runs.reduce((n, run) => n + run.text.replace(/\s/g, '').length, 0) || 1;
  const size = dominantSize(runs);
  const main = runs.filter((run) => half(run.size) === size);
  return {
    bold: runs.every(
      (run, index) => run.bold || run.text.trim() === '' || insideBoldWord(runs, index),
    ),
    cells,
    column,
    math:
      runs.reduce((n, run) => n + (run.math ? run.text.replace(/\s/g, '').length : 0), 0) / chars,
    page,
    right: largest(cells.map(rightOf)),
    size,
    text: cells.map(cellText).join(' '),
    x: left(cells[0] ?? []),
    y: main[0]?.y ?? runs[0]?.y ?? 0,
  };
}

/** Rows, each split into cells. */
function splitRows(rowList: Row[]): Run[][][] {
  return rowList.map((row) => cellsOf(row.runs));
}

/** The size of each page's text, for the pages most of which is set larger than the body: a supplement, an opening page. */
export function pageTextSizes(lines: Line[], bodySize: number): Map<number, number> {
  return new Map(
    [...groupBy(lines, (line) => line.page)]
      .map(([page, own]): [number, number] => [page, linesSize(own)])
      .filter(([, size]) => size > bodySize),
  );
}

/**
 * Heights, top first, where a band of two columns divides in two: both columns are clear
 * across a gap wider than a paragraph break, and in each the text above it is set in a
 * different size from the text below. A boxed abstract above the body, or back matter
 * above a smaller-set reference list, reads through before what follows; section
 * headings that happen to sit level in both columns do not divide the band.
 */
function bandBreaks(leftLines: Line[], rightLines: Line[]): number[] {
  // A column's blocks lie between its clear gaps; a break needs the blocks either side of one to differ in size.
  const clear = (lines: Line[]) => {
    const cuts = [0];
    for (let i = 1; i < lines.length; i++) {
      const [above, below] = [lines[i - 1] as Line, lines[i] as Line];
      if (above.y - below.y >= 1.8 * Math.max(above.size, below.size)) cuts.push(i);
    }
    cuts.push(lines.length);
    const gaps: [number, number][] = [];
    for (let k = 1; k < cuts.length - 1; k++) {
      const [start, cut, end] = [cuts[k - 1] ?? 0, cuts[k] ?? 0, cuts[k + 1] ?? 0];
      if (Math.abs(linesSize(lines.slice(start, cut)) - linesSize(lines.slice(cut, end))) < 0.5)
        continue;
      gaps.push([(lines[cut] as Line).y + (lines[cut] as Line).size, (lines[cut - 1] as Line).y]);
    }
    return gaps;
  };
  const breaks: number[] = [];
  for (const [low, high] of clear(leftLines)) {
    for (const [otherLow, otherHigh] of clear(rightLines)) {
      if (Math.max(low, otherLow) < Math.min(high, otherHigh))
        breaks.push((Math.max(low, otherLow) + Math.min(high, otherHigh)) / 2);
    }
  }
  return breaks.sort((a, b) => b - a);
}

/**
 * The rows of tables set across a two-column page, by index: after a table caption with
 * nothing beside it, in the left column or running past the gutter, every row of small type
 * (or of short cells, as a header is) down to the first of body-size text, of small text set
 * in columns, or with another table's label right of the gutter, caption included, when one
 * of those rows has cells on both sides of the gutter, or several with one running past it.
 * Such a table's cells need not cross the gutter, so its rows would otherwise split there,
 * and its caption be read in the left column. A table in one column, one captioned below its
 * rows, and two captioned side by side are not.
 */
function tablesAcross(
  rowCells: Run[][][],
  gutter: Gutter,
  pageWidth: number,
  bodySize: number,
): Set<number> {
  const across = new Set<number>();
  // A table's header can be set as large as the text: a row of cells none of which is a line of a column.
  const inTable = (cells: Run[][]) =>
    dominantSize(cells.flat()) < bodySize - 0.3 ||
    (cells.length >= 2 && cells.every((cell) => rightOf(cell) - left(cell) < pageWidth / 4));
  const topOf = (cells: Run[][]) => cells[0]?.[0]?.y ?? 0;
  const splitAt = (cells: Run[][]) => gutterAt(gutter, topOf(cells));
  const isLeft = (cells: Run[][]) => (cell: Run[]) => left(cell) < splitAt(cells) - 2;
  const bothSides = (cells: Run[][]) => cells.some(isLeft(cells)) && !cells.every(isLeft(cells));
  // Set a line lower, a second table's label shares a row with the end of the first one's caption.
  const captionBeside = (cells: Run[][]) =>
    cells.some((cell) => !isLeft(cells)(cell) && TABLE_LABEL.test(cellText(cell)));
  const runsPast = (cells: Run[][]) =>
    cells.length > 1 &&
    cells.some((cell) => isLeft(cells)(cell) && rightOf(cell) > splitAt(cells) + 0.03 * pageWidth);
  /**
   * Whether row `at` starts text set in two columns: far under the row before it, or filling
   * both, as a row beside it that starts at the same two places does. One such row alone is
   * a table's, its cells wrapped and two of them a word space apart.
   */
  const inColumns = (at: number) => {
    const [above, cells] = [rowCells[at - 1] as Run[][], rowCells[at] as Run[][]];
    const startsAlike = (other: Run[][] | undefined) =>
      other?.length === 2 &&
      other.every((cell, k) => Math.abs(left(cell) - left(cells[k] as Run[])) <= 2);
    return (
      topOf(above) - topOf(cells) > 4 * dominantSize(above.flat()) ||
      (cells.length === 2 &&
        bothSides(cells) &&
        cells.every((cell) => rightOf(cell) - left(cell) >= 0.36 * pageWidth) &&
        (startsAlike(above) || startsAlike(rowCells[at + 1])))
    );
  };
  for (let i = 0; i < rowCells.length; i++) {
    const caption = rowCells[i] as Run[][];
    if (!TABLE_LABEL.test(caption.map(cellText).join(' ')) || !caption.every(isLeft(caption)))
      continue;
    let end = i + 1;
    while (
      end < rowCells.length &&
      inTable(rowCells[end] as Run[][]) &&
      !inColumns(end) &&
      !captionBeside(rowCells[end] as Run[][])
    )
      end++;
    if (rowCells.slice(i + 1, end).some((cells) => bothSides(cells) || runsPast(cells)))
      for (let k = i; k < end; k++) across.add(k);
    // A caption among these rows starts no band of its own: its rows are a part of these.
    i = end - 1;
  }
  return across;
}

/** A page's lines in reading order. */
function pageLines(
  page: Page,
  rowCells: Run[][][],
  gutter: Gutter | undefined,
  bodySize: number,
): Line[] {
  if (!gutter) return rowCells.map((cells) => makeLine(cells, page.number, 0));
  // Two columns: a band of column text ends at each line that spans the gutter.
  const across = tablesAcross(rowCells, gutter, page.width, bodySize);
  const lines: Line[] = [];
  let leftBand: Line[] = [];
  let rightBand: Line[] = [];
  const flush = () => {
    let top = Number.POSITIVE_INFINITY;
    for (const y of [...bandBreaks(leftBand, rightBand), Number.NEGATIVE_INFINITY]) {
      const within = (line: Line) => line.y < top && line.y > y;
      append(lines, leftBand.filter(within));
      append(lines, rightBand.filter(within));
      top = y;
    }
    leftBand = [];
    rightBand = [];
  };
  for (const [at, cells] of rowCells.entries()) {
    // A left-column heading or line may overhang the gutter a little; a table row's cell may not,
    // or a full-width table would split into two columns.
    const split = gutterAt(gutter, cells[0]?.[0]?.y ?? 0);
    const overhang = cells.length === 1 ? page.width * 0.03 : 2;
    const rightCells = cells.filter((cell) => left(cell) >= split - 2);
    const leftCells = cells.filter(
      (cell) => left(cell) < split - 2 && rightOf(cell) <= split + overhang,
    );
    if (across.has(at) || leftCells.length + rightCells.length < cells.length) {
      // Lines over it with nothing right of the gutter are no column: the short last line of
      // full-width text, a heading between two such paragraphs.
      if (rightBand.length === 0) for (const line of leftBand) line.column = -1;
      flush();
      lines.push(makeLine(cells, page.number, -1));
      continue;
    }
    if (leftCells.length > 0) leftBand.push(makeLine(leftCells, page.number, 0));
    if (rightCells.length > 0) rightBand.push(makeLine(rightCells, page.number, 1));
  }
  flush();
  return lines;
}

/** Text of a line with digits generalized, so "Page 3" and "Page 4" compare equal. */
function shape(text: string): string {
  return text.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}

/**
 * The runs of page numbers set level with a page's first or last line of text, which would
 * read as a cell of that line: a bare number opening or closing a row in the page margin,
 * running on with the pages on 30% of them (at least three, since two numbers can be a
 * page apart by chance).
 */
function pageNumberRuns(pages: Page[], cells: Run[][][][]): Set<Run> {
  // By how far the number is from the page's place in the document.
  const byOffset = new Map<number, { pages: Set<number>; runs: Run[] }>();
  for (const [i, page] of pages.entries()) {
    for (const row of cells[i] ?? []) {
      if (!inPageMargin(row[0]?.[0]?.y ?? 0, page.height)) continue;
      for (const cell of new Set([row[0] ?? [], row.at(-1) ?? []])) {
        const text = cellText(cell);
        if (!/^\d{1,5}$/.test(text)) continue;
        const offset = Number(text) - page.number;
        const found = byOffset.get(offset) ?? { pages: new Set(), runs: [] };
        found.pages.add(page.number);
        append(found.runs, cell);
        byOffset.set(offset, found);
      }
    }
  }
  const least = Math.max(3, Math.ceil(pages.length * 0.3));
  return new Set(
    [...byOffset.values()].flatMap((found) => (found.pages.size >= least ? found.runs : [])),
  );
}

/**
 * Lines that are page furniture: a running header or footer (a margin line each of whose
 * cells is a page number or the same text in a page's top or bottom margin on several
 * pages), a page number, a notice that a float goes on over a page, and text outside the
 * frame the body text occupies (a publisher sidebar, line numbers, a margin logo).
 * Repetition needs two pages read: on one, only a page number in the margin is dropped.
 */
function furniture(lines: Line[], pages: Page[], bodySize: number): Set<Line> {
  const drop = new Set(lines.filter((line) => CONTINUED_NOTICE.test(line.text)));
  const heights = new Map(pages.map((page) => [page.number, page.height]));
  const inMargin = (line: Line) => inPageMargin(line.y, heights.get(line.page) ?? 792);
  // Compared cell by cell: a centred page number joins whichever half of a footer its
  // page's gutter leaves it beside, so only the halves repeat.
  // A cell counts as recurring only with a letter in it: a table's numbers recur by shape alone.
  const shapes = new Map<Line, { cells: string[]; whole: string }>();
  const seen = new Map<string, Set<number>>();
  for (const line of lines.filter(inMargin)) {
    const cells = line.cells.map((cell) => shape(cellText(cell))).filter(Boolean);
    const whole = shape(line.text);
    shapes.set(line, { cells, whole });
    for (const key of new Set([whole, ...cells]))
      seen.set(key, (seen.get(key) ?? new Set()).add(line.page));
  }
  const repeats = Math.max(2, Math.ceil(pages.length * 0.3));
  const pageNumber = (key: string) => /^(?:page )?#(?: (?:of|\/) #)?$/.test(key);
  const recurs = (key: string) => pages.length > 1 && (seen.get(key)?.size ?? 0) >= repeats;
  for (const [line, { cells, whole }] of shapes) {
    if (
      pageNumber(whole) ||
      recurs(whole) ||
      (cells.every((key) => pageNumber(key) || (/\p{L}/u.test(key) && recurs(key))) &&
        cells.filter(pageNumber).length <= 1)
    )
      drop.add(line);
  }

  // A frame holds for pages of one size: a landscape page shares no x with a portrait one.
  const sizes = new Map(
    pages.map((page) => [page.number, `${Math.round(page.width)}x${Math.round(page.height)}`]),
  );
  const kept = lines.filter((line) => !drop.has(line));
  for (const group of groupBy(kept, (line) => sizes.get(line.page)).values())
    for (const line of outsideFrame(group, bodySize)) drop.add(line);
  return drop;
}

/**
 * The lines set outside the frame the body text of same-sized pages occupies: from where
 * its lines start to where they end, ignoring the widest outliers. A float's caption may
 * start in the margin a figure or table spans into, and so may a line of any block that
 * reaches into the frame from there ({@link alignedWith}): a row label or a wrapped cell of
 * a full-width table, a caption's last line, the heading over a full-width reference list.
 * So may one between two rows of a table, as a label centred on them is.
 */
function outsideFrame(all: Line[], bodySize: number): Line[] {
  const body = all.filter((line) => Math.abs(line.size - bodySize) <= 0.6 && line.text.length > 30);
  if (body.length < 10) return [];
  const starts = body.map((line) => line.x).sort((a, b) => a - b);
  const ends = body.map((line) => line.right).sort((a, b) => a - b);
  const frameLeft = starts[Math.floor(starts.length * 0.03)] ?? 0;
  const frameRight = ends[Math.ceil(ends.length * 0.97) - 1] ?? Number.POSITIVE_INFINITY;
  const outside = (line: Line) => line.right < frameLeft - 4 || line.x > frameRight + 4;
  const isFloatDoi = (line: Line) => outside(line) && FLOAT_DOI.test(line.text);
  const found = all.filter(isFloatDoi);
  const lines = all.filter((line) => !isFloatDoi(line));
  for (let start = 0; start < lines.length; start++) {
    if (!outside(lines[start] as Line)) continue;
    // Lines outside it that follow one another go together: a wrapped cell can run to several.
    let end = start;
    while (
      end + 1 < lines.length &&
      outside(lines[end + 1] as Line) &&
      alignedWith(lines[end + 1] as Line, lines[end])
    )
      end++;
    const [before, after] = [lines[start - 1], lines[end + 1]];
    if (
      !alignedWith(lines[start] as Line, before) &&
      !alignedWith(lines[end] as Line, after) &&
      !(isRowBeside(lines[start] as Line, before) && isRowBeside(lines[end] as Line, after))
    )
      append(
        found,
        lines.slice(start, end + 1).filter((line) => !FLOAT_LABEL.test(line.text)),
      );
    start = end;
  }
  return found;
}

/** Whether two lines of about the same size stand within three times the larger's size on one page. */
function isNear(line: Line, other: Line): boolean {
  return (
    other.page === line.page &&
    Math.abs(other.size - line.size) <= 1.2 &&
    Math.abs(other.y - line.y) <= 3 * Math.max(other.size, line.size)
  );
}

/** Whether a line's neighbour is a table's row: three cells or more. */
function isRowBeside(line: Line, other: Line | undefined): boolean {
  return other !== undefined && other.cells.length >= 3 && isNear(line, other);
}

/**
 * Whether `line` and its neighbour `other` are lines of one block: near each other, and
 * `line` over or under one of the other's cells. A row whose cells differ in size is a sidebar's line that shares
 * a baseline with the body text beside it, not a row of a block.
 */
function alignedWith(line: Line, other: Line | undefined): boolean {
  return (
    other !== undefined &&
    isNear(line, other) &&
    other.cells.some((cell) => left(cell) <= line.right && rightOf(cell) >= line.x) &&
    other.cells.every((cell) => Math.abs(dominantSize(cell) - other.size) <= 0.6)
  );
}

/** Lines grouped by page and column, each group in reading order. */
export function byColumn(lines: Line[]): Map<string, Line[]> {
  return groupBy(lines, (line) => `${line.page}:${line.column}`);
}

/**
 * The usual distance between consecutive baselines of body text, and the closest usual one:
 * where blocks of one line outnumber the text's own, the median is the space between them.
 */
function lineSpacing(lines: Line[], bodySize: number): { leading: number; lineGap: number } {
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const [a, b] = [lines[i - 1], lines[i]];
    if (
      a &&
      b &&
      a.page === b.page &&
      a.column === b.column &&
      Math.abs(a.size - bodySize) <= 0.6 &&
      Math.abs(b.size - bodySize) <= 0.6
    ) {
      const gap = a.y - b.y;
      if (gap > 0 && gap < bodySize * 3) gaps.push(gap);
    }
  }
  const lineGap = quantile(gaps, 0.5) ?? bodySize * 1.2;
  return { leading: quantile(gaps, 0.25) ?? lineGap, lineGap };
}

/** The pages' lines in reading order, furniture removed. */
export function layout(read: Page[]): Layout {
  const bodySize = textSize(read);
  const pages = settleLargeGlyphs(boldBesideText(read, bodySize), bodySize);
  // The pages without a first-page margin column, which is split off before any gutter is sought.
  const bodyPages = [...pages];
  const cells = bodyPages.map((page) => splitRows(rows(page.runs)));
  const numbers = pageNumberRuns(bodyPages, cells);
  for (const [i, page] of bodyPages.entries()) {
    const runs = page.runs.filter((run) => !numbers.has(run));
    if (runs.length === page.runs.length) continue;
    bodyPages[i] = { ...page, runs };
    cells[i] = splitRows(rows(runs));
  }
  const [first] = bodyPages;
  const margin = first && splitMargin(first, cells[0] ?? [], bodySize);
  if (margin) {
    bodyPages[0] = margin.page;
    cells[0] = splitRows(rows(margin.page.runs));
  }
  const found = gutters(bodyPages, cells, bodySize);
  // The gutter is found from rows built across the page; with it known, they are rebuilt on each side.
  for (const [i, page] of bodyPages.entries()) {
    const gutter = found[i];
    if (gutter) cells[i] = splitRows(sideRows(page.runs, gutter));
  }
  const all = [
    ...(margin?.lines ?? []),
    ...bodyPages.flatMap((page, i) => pageLines(page, cells[i] ?? [], found[i], bodySize)),
  ];
  const drop = furniture(all, pages, bodySize);
  const lines = all.filter((line) => !drop.has(line) && line.text !== '');
  const { leading, lineGap } = lineSpacing(lines, bodySize);
  return {
    bodySize,
    lineGap,
    lines: markCaptions(lines, { bodySize, leading, lineGap }),
    printed: printedWords(lines.map((line) => line.text)),
  };
}
