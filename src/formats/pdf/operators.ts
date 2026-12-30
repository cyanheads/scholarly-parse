/**
 * @fileoverview A page's pdf.js operator list, walked with the graphics state each operator
 * draws under: the transform to the page, the box what is drawn is cut to, and whether
 * anything but plain opaque paint is set.
 * @module src/formats/pdf/operators
 */

/** An affine matrix `[a, b, c, d, e, f]`, as PDF and pdf.js write them. */
export type Matrix = readonly [number, number, number, number, number, number];

/** A box in page coordinates, in PDF points. */
export interface Box {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

/** The pdf.js operator codes the walk itself reads. */
export interface StateOps {
  beginGroup: number;
  clip: number;
  constructPath: number;
  eoClip: number;
  paintFormXObjectBegin: number;
  paintFormXObjectEnd: number;
  restore: number;
  save: number;
  setGState: number;
  transform: number;
}

/** pdf.js's `PDFOperatorList`, as far as it is read here. */
export interface OperatorList {
  argsArray: unknown[][];
  fnArray: number[];
}

/** What an operator draws under. */
interface GraphicsState {
  /** How opaque fills and images are, 0 to 1. */
  alpha: number;
  /** A blend mode other than plain painting over is set. */
  blended: boolean;
  /** What is drawn shows only inside this box: the forms' boxes and the clip paths' bounds. */
  clip?: Box;
  ctm: Matrix;
  /** A soft mask is set. */
  masked: boolean;
  /** Some clip in force is no upright rectangle, so only part of `clip` shows. */
  shaped: boolean;
  /** A transparency group being drawn is itself faded, blended, or masked, whatever is set inside it. */
  veiled: boolean;
}

/** Called for an operator, with its arguments and the state it runs under. */
export type Visit = (fn: number, args: unknown[], state: GraphicsState) => void;

const INITIAL: GraphicsState = {
  alpha: 1,
  blended: false,
  ctm: [1, 0, 0, 1, 0, 0],
  masked: false,
  shaped: false,
  veiled: false,
};

/** `m` applied before `n`: the matrix that maps a point through `m` then `n`. */
export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

/** The rectangle `[x0, y0, x1, y1]` mapped through `m`, bounded again. */
export function mapBox(rectangle: ArrayLike<number>, m: Matrix): Box {
  const x0 = rectangle[0] ?? 0;
  const y0 = rectangle[1] ?? 0;
  const x1 = rectangle[2] ?? 0;
  const y1 = rectangle[3] ?? 0;
  // Written out, since it runs for every path a page draws.
  return {
    bottom: Math.min(m[1] * x0, m[1] * x1) + Math.min(m[3] * y0, m[3] * y1) + m[5],
    left: Math.min(m[0] * x0, m[0] * x1) + Math.min(m[2] * y0, m[2] * y1) + m[4],
    right: Math.max(m[0] * x0, m[0] * x1) + Math.max(m[2] * y0, m[2] * y1) + m[4],
    top: Math.max(m[1] * x0, m[1] * x1) + Math.max(m[3] * y0, m[3] * y1) + m[5],
  };
}

/** What two boxes share. Where they are apart its sides cross, and it has no area. */
export function overlap(a: Box, b: Box | undefined): Box {
  if (!b) return a;
  return {
    bottom: Math.max(a.bottom, b.bottom),
    left: Math.max(a.left, b.left),
    right: Math.min(a.right, b.right),
    top: Math.min(a.top, b.top),
  };
}

/** Whether a matrix keeps a rectangle's sides level and upright, at most turned by quarters. */
export function squared([a, b, c, d]: Matrix): boolean {
  const slack = 0.01 * Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
  const level = Math.abs(b) <= slack && Math.abs(c) <= slack;
  const turned = Math.abs(a) <= slack && Math.abs(d) <= slack;
  return level !== turned;
}

/** The box around a `constructPath` operator's path, on the page. */
export function pathBounds(args: unknown[], ctm: Matrix): Box | undefined {
  const bounds = args[2] as ArrayLike<number> | null | undefined;
  return bounds?.length === 4 ? mapBox(bounds, ctm) : undefined;
}

/** How many numbers follow each code in a path: a move, a line, two kinds of curve, a close. */
const PATH_POINTS = [2, 2, 6, 4, 0];

/**
 * Whether a `constructPath` operator's path is a rectangle: its outline encloses the area of
 * the box around it, give or take a hundredth, holes taken off. A curve is read as the
 * straight line between its ends, so the rounding of a corner has to be slight.
 */
function isRectangle(args: unknown[]): boolean {
  const path = (args[1] as (ArrayLike<number> | null)[] | undefined)?.[0] ?? [];
  const [left = 0, bottom = 0, right = 0, top = 0] = args[2] as ArrayLike<number> & number[];
  let doubled = 0;
  let [startX, startY, x, y] = [left, bottom, left, bottom];
  // Measured from a corner of the box, so a small path far from the origin loses no digits.
  const drawTo = (toX: number, toY: number) => {
    doubled += (x - left) * (toY - bottom) - (toX - left) * (y - bottom);
    [x, y] = [toX, toY];
  };
  for (let i = 0; i < path.length; ) {
    const code = path[i++] as number;
    const points = PATH_POINTS[code];
    if (points === undefined) return false;
    i += points;
    if (code === 0 || points === 0) drawTo(startX, startY);
    if (points === 0) continue;
    const [toX, toY] = [path[i - 2] as number, path[i - 1] as number];
    if (code === 0) [startX, startY, x, y] = [toX, toY, toX, toY];
    else drawTo(toX, toY);
  }
  drawTo(startX, startY);
  const share = Math.abs(doubled / 2) / ((right - left) * (top - bottom));
  return share > 0.99 && share < 1.01;
}

/** The state after an ExtGState's entries, `[['ca', 0.5], ['SMask', false], …]`. */
function withEntries(state: GraphicsState, entries: [string, unknown][]): GraphicsState {
  let next = state;
  for (const [key, value] of entries) {
    if (key === 'ca') next = { ...next, alpha: Number(value) };
    else if (key === 'BM') next = { ...next, blended: value !== 'source-over' };
    else if (key === 'SMask') next = { ...next, masked: value !== false };
  }
  return next;
}

/**
 * Call `visit` for each operator with the state it runs under. A form's own operators come
 * between its `paintFormXObjectBegin`, visited with the state inside the form, and its
 * `paintFormXObjectEnd`, visited with the state after it. `ctm` is the transform the page
 * starts under.
 */
export function walkOperators(
  { argsArray, fnArray }: OperatorList,
  ops: StateOps,
  visit: Visit,
  ctm = INITIAL.ctm,
): void {
  const saved: GraphicsState[] = [];
  /** The forms being drawn: the state each one's end returns to, and the saves open when it began. */
  const forms: { saves: number; state: GraphicsState }[] = [];
  let state: GraphicsState = { ...INITIAL, ctm };
  let clipping = false;
  for (const [i, fn] of fnArray.entries()) {
    const args = argsArray[i] ?? [];
    if (fn === ops.save) saved.push(state);
    else if (fn === ops.restore) {
      // A content stream restores only what it saved, as pdf.js's text layer reads it.
      if (saved.length > (forms.at(-1)?.saves ?? 0)) state = saved.pop() as GraphicsState;
    } else if (fn === ops.transform)
      state = { ...state, ctm: multiply(args as unknown as Matrix, state.ctm) };
    else if (fn === ops.paintFormXObjectBegin) {
      forms.push({ saves: saved.length, state });
      const [matrix, bbox] = args as [Matrix | null, number[] | null];
      // pdf.js moves a transparency group's box to the `beginGroup` just before.
      const inGroup = fnArray[i - 1] === ops.beginGroup;
      const group = inGroup ? argsArray[i - 1]?.[0] : undefined;
      const box = bbox ?? (group as { bbox?: number[] | null } | undefined)?.bbox;
      // A group is drawn from plain paint, then painted as one under what was set outside it.
      if (inGroup) {
        const { alpha, blended, masked } = state;
        const veiled = state.veiled || alpha !== 1 || blended || masked;
        state = { ...state, alpha: 1, blended: false, masked: false, veiled };
      }
      if (matrix) state = { ...state, ctm: multiply(matrix, state.ctm) };
      if (box?.length === 4)
        state = { ...state, clip: overlap(mapBox(box, state.ctm), state.clip) };
    } else if (fn === ops.paintFormXObjectEnd) {
      const form = forms.pop();
      if (form) {
        state = form.state;
        saved.length = form.saves;
      }
    } else if (fn === ops.setGState) state = withEntries(state, args[0] as [string, unknown][]);
    visit(fn, args, state);
    // A clip takes effect once the path after it, which it is set on, has been painted.
    if (fn === ops.clip || fn === ops.eoClip) clipping = true;
    else if (clipping && fn === ops.constructPath) {
      clipping = false;
      const bounds = pathBounds(args, state.ctm);
      if (bounds) {
        const shaped = state.shaped || !squared(state.ctm) || !isRectangle(args);
        state = { ...state, clip: overlap(bounds, state.clip), shaped };
      }
    }
  }
}
