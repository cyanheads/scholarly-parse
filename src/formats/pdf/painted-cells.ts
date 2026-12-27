/**
 * @fileoverview Where a page paints, on a coarse grid: enough to tell a figure that is its
 * pictures from one drawn as paths with a picture or two in it. A box costs the same
 * whatever its size, so a page of a million paths is recorded in one pass.
 * @module src/formats/pdf/painted-cells
 */
import { type Box, overlap } from './operators.js';

/** The side of a cell, in points, on any page the cells of that size fit. */
const CELL = 6;

/** The most cells along a page's side. A page over 3,072 points long has larger ones. */
const MAX_CELLS = 512;

/** The cells the grids of one document may hold together: over 500 letter pages of pictures. */
const MAX_DOCUMENT_CELLS = 8_000_000;

/** A box at least this long each way, in points, may be a frame or a backing, and is kept as it is. */
const FRAME_SIDE = 48;

/** The most frames kept: past it a box counts as painted whatever lies on it. */
const MAX_FRAMES = 1000;

/** The cells that take as much memory as a frame. */
const FRAME_CELLS = 32;

/** What the grids of one document may still hold. */
export interface CellBudget {
  cells: number;
}

/** A fresh budget for one document. */
export function createCellBudget(): CellBudget {
  return { cells: MAX_DOCUMENT_CELLS };
}

/**
 * How many boxes lie over each cell of a window, itself a box in cells. Every box is added
 * before the first count is read: until then the array holds how each count changes from the
 * cells left of and below it, which a box sets at its four corners whatever its size.
 */
class Counts {
  #summed = false;
  readonly #values: Int32Array;
  readonly #width: number;
  readonly #window: Box;

  constructor(window: Box) {
    this.#window = window;
    this.#width = Math.max(0, window.right - window.left) + 1;
    this.#values = new Int32Array(this.#width * (Math.max(0, window.top - window.bottom) + 1));
  }

  get size(): number {
    return this.#values.length;
  }

  /** Count a box, in cells, over the part of the window it covers. */
  add(box: Box): void {
    const { bottom, left, right, top } = overlap(box, this.#window);
    if (!(right > left && top > bottom)) return;
    this.#change(left, bottom, 1);
    this.#change(right, bottom, -1);
    this.#change(left, top, -1);
    this.#change(right, top, 1);
  }

  /** The boxes over a cell of the window. */
  at(column: number, row: number): number {
    if (!this.#summed) this.#sum();
    return this.#values[this.#index(column, row)] as number;
  }

  #change(column: number, row: number, by: number): void {
    const at = this.#index(column, row);
    this.#values[at] = (this.#values[at] as number) + by;
  }

  #index(column: number, row: number): number {
    return (row - this.#window.bottom) * this.#width + column - this.#window.left;
  }

  #sum(): void {
    const values = this.#values;
    for (let start = 0; start < values.length; start += this.#width) {
      let along = 0;
      for (let at = start; at < start + this.#width; at++) {
        along += values[at] as number;
        values[at] = along + (values[at - this.#width] ?? 0);
      }
    }
    this.#summed = true;
  }
}

export class PaintedCells {
  /** The side of a cell, in points. */
  readonly #cell: number;
  readonly #columns: number;
  readonly #counts: Counts;
  readonly #frames: Box[] = [];
  readonly #page: Box;
  readonly #rows: number;

  constructor(page: Box) {
    const [width, height] = [page.right - page.left, page.top - page.bottom];
    this.#page = page;
    this.#cell = Math.max(CELL, width / MAX_CELLS, height / MAX_CELLS);
    const cells = (length: number) =>
      Math.min(MAX_CELLS, Math.max(1, Math.ceil(length / this.#cell)));
    this.#columns = cells(width);
    this.#rows = cells(height);
    this.#counts = new Counts({ bottom: 0, left: 0, right: this.#columns, top: this.#rows });
  }

  /** What it holds, in cells. */
  get size(): number {
    return this.#counts.size + FRAME_CELLS * this.#frames.length;
  }

  /** Record a box something is painted in, before {@link besides} is first asked. */
  add(box: Box): void {
    const large = Math.min(box.right - box.left, box.top - box.bottom) >= FRAME_SIDE;
    if (large && this.#frames.length < MAX_FRAMES) this.#frames.push(box);
    else this.#counts.add(this.#cells(box));
  }

  /**
   * How many of the cells in `within` are painted outside every picture, counted apart for
   * those in the box `near` and those beyond it. A box holding a whole picture is not
   * counted: it is the picture's frame or its backing.
   */
  besides(
    pictures: Box[],
    { near, within }: { near: Box; within: Box },
  ): { beyond: number; near: number } {
    const area = this.#cells(within);
    const close = this.#cells(near);
    const beside = new Counts(area);
    for (const frame of this.#frames)
      if (!pictures.some((picture) => holds(frame, picture))) beside.add(this.#cells(frame));
    const covered = new Counts(area);
    for (const picture of pictures) covered.add(this.#cells(picture));

    const found = { beyond: 0, near: 0 };
    for (let row = area.bottom; row < area.top; row++)
      for (let column = area.left; column < area.right; column++) {
        if (covered.at(column, row) || !(this.#counts.at(column, row) || beside.at(column, row)))
          continue;
        const inside =
          column >= close.left && column < close.right && row >= close.bottom && row < close.top;
        found[inside ? 'near' : 'beyond']++;
      }
    return found;
  }

  /** The number of cells a box fills. */
  count({ bottom, left, right, top }: Box): number {
    return ((right - left) / this.#cell) * ((top - bottom) / this.#cell);
  }

  /** A box in cells, cut to the page. A hairline fills a row or column of them. */
  #cells({ bottom, left, right, top }: Box): Box {
    const span = (low: number, high: number, count: number): [number, number] => {
      const first = Math.floor(low / this.#cell);
      const last = Math.max(first + 1, Math.ceil(high / this.#cell));
      return [Math.max(0, first), Math.min(count, last)];
    };
    const { bottom: y, left: x } = this.#page;
    const [firstColumn, lastColumn] = span(left - x, right - x, this.#columns);
    const [firstRow, lastRow] = span(bottom - y, top - y, this.#rows);
    return { bottom: firstRow, left: firstColumn, right: lastColumn, top: lastRow };
  }
}

/** Whether `outer` holds all of `inner`, give or take three points a side. */
function holds(outer: Box, inner: Box): boolean {
  return (
    outer.left <= inner.left + 3 &&
    outer.right >= inner.right - 3 &&
    outer.bottom <= inner.bottom + 3 &&
    outer.top >= inner.top - 3
  );
}
