/**
 * @fileoverview Where a page's columns part: its gutter, which can stand in one place beside
 * a boxed abstract and in another under it, and the edge of a first page's margin column.
 * @module src/formats/pdf/page-columns
 */
import { largest, smallest } from '../../model/extremes.js';
import { dominantSize } from './body-type.js';
import { cellText, left, rightOf } from './cells.js';
import type { Page, Run } from './load.js';
import { ABSTRACT_PART, bareTitle } from './section-names.js';

/** The boundary between a page's two columns. */
export interface Gutter {
  /** Where the boundary stands below the height `y`, when it steps aside there. */
  below?: { x: number; y: number };
  x: number;
}

/** The x of a page's gutter at the height `y`. */
export function gutterAt({ below, x }: Gutter, y: number): number {
  return below && y < below.y ? below.x : x;
}

/** The fewest column lines that show a column: a gutter needs them on each side, a margin column holds them. */
const LEAST = 5;

/** A cell as the gutter search reads it. */
interface Span {
  end: number;
  start: number;
  y: number;
}

/** What stands around each x a gutter could take, over some of a page's rows. */
interface Tally {
  /** Cells starting close after each x. */
  after: Int32Array;
  /** Cells ending close before each x. */
  before: Int32Array;
  /** Cells each x runs through. */
  crossed: Int32Array;
}

/** The most places a gutter is sought at, however wide a file says its page is: 2 pt apart on one of 1,000 pt. */
const PLACES = 200;

/** The xs a page's gutter is sought at: its middle two fifths, 2 pt apart, or further on a page too wide for that. */
function candidates(width: number): number[] {
  const from = Math.round(width * 0.3);
  const span = width * 0.7 - from;
  const step = Math.max(2, span / (PLACES - 1));
  return Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => from + i * step);
}

function tally(length: number): Tally {
  return {
    after: new Int32Array(length),
    before: new Int32Array(length),
    crossed: new Int32Array(length),
  };
}

/** Count `cell` at every x, `by` 1 or -1: a cell fills a column when it ends or starts within 12% of the page's width of x. */
function count(into: Tally, { end, start }: Span, xs: number[], width: number, by: 1 | -1): void {
  for (const [i, x] of xs.entries()) {
    if (end <= x) {
      if (end >= x - width * 0.12) into.before[i] = (into.before[i] ?? 0) + by;
    } else if (start >= x) {
      if (start <= x + width * 0.12) into.after[i] = (into.after[i] ?? 0) + by;
    } else into.crossed[i] = (into.crossed[i] ?? 0) + by;
  }
}

/** An x a gutter could take, by a tally. */
interface Place {
  /** The column lines it would run through. */
  crossed: number;
  /** The column lines on the side with fewer. */
  lines: number;
  x: number;
}

/**
 * The x with the most column lines on its poorer side: the middle of the widest band of
 * such xs. Undefined where no x has enough of them.
 */
function bestPlace({ after, before, crossed }: Tally, xs: number[]): Place | undefined {
  let best: { crossed: number; from: number; last: number; lines: number; to: number } | undefined;
  for (const [i, x] of xs.entries()) {
    const lines = Math.min(before[i] ?? 0, after[i] ?? 0);
    if (lines < LEAST) continue;
    if (!best || lines > best.lines)
      best = { crossed: crossed[i] ?? 0, from: x, last: i, lines, to: x };
    else if (lines === best.lines && best.last === i - 1) {
      best.last = i;
      best.to = x;
      best.crossed = Math.max(best.crossed, crossed[i] ?? 0);
    }
  }
  return best && { crossed: best.crossed, lines: best.lines, x: (best.from + best.to) / 2 };
}

/** The gutter that parts all of a page's rows in one place. */
function straightGutter(spans: Span[], xs: number[], width: number): Place | undefined {
  const all = tally(xs.length);
  for (const span of spans) count(all, span, xs, width, 1);
  return bestPlace(all, xs);
}

/**
 * The gutter of a first page that opens with a box wider than a column (an abstract) beside
 * a narrow one, over two even columns: it steps to the left under the box. Taken when it
 * parts at least {@link LEAST} more lines than `straight` does, less those either runs through.
 */
function steppedGutter(
  spans: Span[],
  xs: number[],
  width: number,
  straight: Place,
): Gutter | undefined {
  const [above, under] = [tally(xs.length), tally(xs.length)];
  for (const span of spans) count(under, span, xs, width, 1);
  let most = straight.lines - straight.crossed + LEAST - 1;
  let best: Gutter | undefined;
  for (const [i, span] of spans.entries()) {
    count(above, span, xs, width, 1);
    count(under, span, xs, width, -1);
    const next = spans[i + 1];
    // Rows are parted, never the cells of one.
    if (!next || i + 1 < 2 * LEAST || span.y - next.y < 2) continue;
    const [upper, lower] = [bestPlace(above, xs), bestPlace(under, xs)];
    if (!upper || !lower || upper.x - lower.x <= width * 0.03) continue;
    const parted = upper.lines - upper.crossed + lower.lines - lower.crossed;
    if (parted <= most) continue;
    most = parted;
    best = { below: { x: lower.x, y: (span.y + next.y) / 2 }, x: upper.x };
  }
  return best;
}

/**
 * The cells that can fill a column, top first: a sixth of the page wide, so table cells and
 * equation numbers don't count and a single-column page with a table or displayed math shows
 * no gutter, and set no larger than text. A page's text can be larger than the document's
 * (methods and references set small outweigh it), and an abstract larger than the text.
 */
function columnSpans(rowCells: Run[][][], width: number, bodySize: number): Span[] {
  const cells = rowCells.flat();
  const limit = 1.2 * Math.max(bodySize, cells.length > 0 ? dominantSize(cells.flat()) : 0);
  return cells
    .map((cell) => ({ cell, end: rightOf(cell), start: left(cell), y: cell[0]?.y ?? 0 }))
    .filter(
      ({ cell, end, start }) =>
        end - start >= width / 6 && dominantSize(cell) <= limit && cellText(cell).length >= 4,
    )
    .sort((a, b) => b.y - a.y);
}

/**
 * Each page's gutter, beside the one most pages share. A page takes the shared one when it
 * has too few column lines to show its own (a first page that is mostly title and abstract),
 * or when its own runs through more of them: a caption set beside its figure, narrower than
 * a column, can outnumber the lines of text over it. The page must be as wide as those that
 * share it (one read turned upright is wider) and have column lines on both sides of it.
 */
export function gutters(
  pages: Page[],
  cells: Run[][][][],
  bodySize: number,
): (Gutter | undefined)[] {
  const spans = pages.map((page, i) => columnSpans(cells[i] ?? [], page.width, bodySize));
  const own = pages.map((page, i) =>
    straightGutter(spans[i] ?? [], candidates(page.width), page.width),
  );
  const shared = sharedGutter(pages, own);
  return pages.map((page, i) => {
    let straight = own[i];
    if (shared?.widths.has(Math.round(page.width))) {
      const at = tally(1);
      for (const span of spans[i] ?? []) count(at, span, [shared.x], page.width, 1);
      const lines = Math.min(at.before[0] ?? 0, at.after[0] ?? 0);
      const crossed = at.crossed[0] ?? 0;
      if (straight ? lines >= LEAST && crossed < straight.crossed : lines >= 2)
        straight = { crossed, lines, x: shared.x };
    }
    const stepped =
      i === 0 && straight
        ? steppedGutter(spans[i] ?? [], candidates(page.width), page.width, straight)
        : undefined;
    return stepped ?? (straight && { x: straight.x });
  });
}

/** The gutter at least 30% of the pages show, two or more of them, and how wide those pages are. */
function sharedGutter(
  pages: Page[],
  own: (Place | undefined)[],
): { widths: Set<number>; x: number } | undefined {
  const groups = new Map<number, { widths: Set<number>; xs: number[] }>();
  for (const [i, page] of pages.entries()) {
    const x = own[i]?.x;
    if (x === undefined) continue;
    const key = Math.round(x / 8);
    const group = groups.get(key) ?? { widths: new Set(), xs: [] };
    group.widths.add(Math.round(page.width));
    group.xs.push(x);
    groups.set(key, group);
  }
  const [most] = [...groups.values()].sort((a, b) => b.xs.length - a.xs.length);
  if (!most || most.xs.length < Math.max(2, pages.length * 0.3)) return;
  return {
    widths: most.widths,
    x: most.xs.reduce((sum, x) => sum + x, 0) / most.xs.length,
  };
}

/** Whether `y` lies in a page's top or bottom 8%, where running headers and footers sit. */
export function inPageMargin(y: number, height: number): boolean {
  return y > height * 0.92 || y < height * 0.08;
}

/** A first page's margin column: what ends before `x`, from its first line down to its last. */
interface MarginColumn {
  /** The baseline of its last line. */
  bottom: number;
  /** The baseline of its first line. */
  top: number;
  x: number;
}

/** The places a margin column's edge is sought at, the most common starts of prose-wide cells first. */
const EDGES = 8;

/**
 * A first page's margin column, or undefined: a publisher sidebar (editors and dates, the
 * authors' addresses) beside the abstract, which the gutter search, needing prose-wide cells
 * on both sides, never finds. The text beside it starts between a tenth and 39% of the page
 * width. The column is sought in each stretch of the page where no cell crosses its edge,
 * since a title across the page often stands over it: there five or more cells set at least
 * 1 pt below the body size end before the edge, and five or more prose-wide cells (a sixth
 * of the page, or a third where they are as small) start within 3% of the page width after
 * it. It runs from the first cell under the title's type to the last small one, so neither
 * the short last line of a title over it nor a heading under it is taken in. Cells in the
 * page's top and bottom 8% are left out, so a running footer may cross the edge. Two small
 * cells naming parts of an abstract (`Background`, `Results`) are the labels of a structured
 * one, hung beside its text, and no sidebar's.
 */
export function marginColumn(
  rowCells: Run[][][],
  page: Page,
  bodySize: number,
): MarginColumn | undefined {
  const cells = rowCells
    .flat()
    .map((cell) => ({
      // Two lines set level with a larger one beside them can share a cell.
      bottom: smallest(cell.map((run) => run.y)),
      end: rightOf(cell),
      namesPart: ABSTRACT_PART.test(bareTitle(cellText(cell))),
      size: dominantSize(cell),
      start: left(cell),
      y: largest(cell.map((run) => run.y)),
    }))
    .filter(({ y }) => !inPageMargin(y, page.height))
    .sort((a, b) => b.y - a.y);
  const isMain = (cell: (typeof cells)[number]) =>
    cell.end - cell.start >= page.width / (cell.size <= bodySize - 1 ? 3 : 6);
  const starts = new Map<number, number>();
  for (const cell of cells.filter(isMain)) {
    const x = Math.floor(cell.start) - 1;
    if (x >= page.width * 0.1 && x <= page.width * 0.39) starts.set(x, (starts.get(x) ?? 0) + 1);
  }
  const edges = [...starts].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, EDGES);
  let best: (MarginColumn & { main: number }) | undefined;
  for (const [x] of edges) {
    let margin: typeof cells = [];
    let main = 0;
    const settle = () => {
      const small = margin.filter((cell) => cell.size <= bodySize - 1);
      const first = margin.find((cell) => cell.size < bodySize * 1.25);
      const last = small.at(-1);
      const isAbstract = small.filter((cell) => cell.namesPart).length >= 2;
      const enough = small.length >= LEAST && main >= LEAST && main > (best?.main ?? 0);
      if (first && last && enough && !isAbstract)
        best = { bottom: last.bottom, main, top: first.y, x };
      margin = [];
      main = 0;
    };
    for (const cell of cells) {
      if (cell.start < x - 1 && cell.end > x + 1) settle();
      else if (cell.end <= x + 1) margin.push(cell);
      else if (isMain(cell) && cell.start <= x + page.width * 0.03) main++;
    }
    settle();
  }
  return best && { bottom: best.bottom, top: best.top, x: best.x };
}
