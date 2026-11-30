/**
 * @fileoverview Text a form XObject draws outside its own bounding box, which the box
 * clips from the page. MDPI embeds a figure as a form holding a whole page of the
 * manuscript's text with the figure image over it: the figure shows, but pdf.js returns
 * the hidden page's text too, so the body reads twice. A run is hidden when its font is
 * drawn only inside forms and it lies outside every form's box.
 * @module src/formats/pdf/form-text
 */

/** An affine matrix `[a, b, c, d, e, f]`, as PDF and pdf.js write them. */
type Matrix = [number, number, number, number, number, number];

interface Box {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

/** The pdf.js operator codes this module reads. */
export interface FormOps {
  paintFormXObjectBegin: number;
  paintFormXObjectEnd: number;
  restore: number;
  save: number;
  setFont: number;
  transform: number;
}

/** Whether a run, by its font and position, is clipped from the page by its form's box. */
export type HiddenTest = (fontName: string, x: number, y: number) => boolean;

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** `m` applied before `n`: the matrix that maps a point through `m` then `n`. */
function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

/** A box's corners mapped through `m`, bounded again. */
function mapBox([x0, y0, x1, y1]: number[], m: Matrix): Box {
  const corners = [
    [x0, y0],
    [x0, y1],
    [x1, y0],
    [x1, y1],
  ].map(([x = 0, y = 0]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] as const);
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return {
    bottom: Math.min(...ys),
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.max(...ys),
  };
}

/**
 * The test for a page's operator list, or undefined when no font is drawn only inside forms.
 * Positions are checked with a margin of 2 pt, so a glyph set on a box's edge stays.
 */
export function hiddenFormText(
  fnArray: number[],
  argsArray: unknown[][],
  ops: FormOps,
): HiddenTest | undefined {
  const inForms = new Set<string>();
  const outside = new Set<string>();
  const boxes: Box[] = [];
  const stack: Matrix[] = [];
  let ctm = IDENTITY;
  let depth = 0;
  for (const [i, fn] of fnArray.entries()) {
    const args = argsArray[i] ?? [];
    if (fn === ops.save) stack.push(ctm);
    else if (fn === ops.restore) ctm = stack.pop() ?? IDENTITY;
    else if (fn === ops.transform) ctm = multiply(args as Matrix, ctm);
    else if (fn === ops.paintFormXObjectBegin) {
      stack.push(ctm);
      const [matrix, bbox] = args as [Matrix | null | undefined, number[] | null | undefined];
      if (matrix) ctm = multiply(matrix, ctm);
      if (bbox && bbox.length === 4) boxes.push(mapBox(bbox, ctm));
      depth++;
    } else if (fn === ops.paintFormXObjectEnd) {
      ctm = stack.pop() ?? IDENTITY;
      depth = Math.max(0, depth - 1);
    } else if (fn === ops.setFont) {
      const name = String(args[0]);
      (depth > 0 ? inForms : outside).add(name);
    }
  }
  const formOnly = new Set([...inForms].filter((name) => !outside.has(name)));
  if (formOnly.size === 0 || boxes.length === 0) return;
  const margin = 2;
  return (fontName, x, y) =>
    formOnly.has(fontName) &&
    !boxes.some(
      (box) =>
        x >= box.left - margin &&
        x <= box.right + margin &&
        y >= box.bottom - margin &&
        y <= box.top + margin,
    );
}
