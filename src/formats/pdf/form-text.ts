/**
 * @fileoverview Text a form XObject draws outside its own bounding box, which the box
 * clips from the page. MDPI embeds a figure as a form holding a whole page of the
 * manuscript's text with the figure image over it: the figure shows, but pdf.js returns
 * the hidden page's text too, so the body reads twice. A run is hidden when its font is
 * drawn only inside forms that a box clips and it lies outside every form's box.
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
  beginGroup: number;
  paintFormXObjectBegin: number;
  paintFormXObjectEnd: number;
  restore: number;
  save: number;
  setFont: number;
  setGState: number;
  transform: number;
}

/** A form being drawn: the state its end returns to, and whether a box clips what it draws. */
interface Form {
  /** This form or one around it has a box. */
  clipped: boolean;
  ctm: Matrix;
  /** Saves open when the form began: a restore inside it never reaches past them. */
  saves: number;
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
 * The test for a page's operator list, or undefined when no font is drawn only inside
 * clipped forms. Positions are checked with a margin of 2 pt, so a glyph set on a box's
 * edge stays.
 */
export function hiddenFormText(
  fnArray: number[],
  argsArray: unknown[][],
  ops: FormOps,
): HiddenTest | undefined {
  const inForms = new Set<string>();
  const outside = new Set<string>();
  const boxes: Box[] = [];
  const saved: Matrix[] = [];
  const forms: Form[] = [];
  let ctm = IDENTITY;
  // Text a form draws with no box around it can be anywhere, so its font counts as outside.
  const setFont = (name: unknown) => (forms.at(-1)?.clipped ? inForms : outside).add(String(name));
  for (const [i, fn] of fnArray.entries()) {
    const args = argsArray[i] ?? [];
    if (fn === ops.save) saved.push(ctm);
    else if (fn === ops.restore) {
      // A content stream restores only what it saved, as pdf.js's text layer reads it.
      if (saved.length > (forms.at(-1)?.saves ?? 0)) ctm = saved.pop() as Matrix;
    } else if (fn === ops.transform) ctm = multiply(args as Matrix, ctm);
    else if (fn === ops.paintFormXObjectBegin) {
      const [matrix, bbox] = args as [Matrix | null, number[] | null];
      // pdf.js moves a transparency group's box to the `beginGroup` just before.
      const group = fnArray[i - 1] === ops.beginGroup ? argsArray[i - 1]?.[0] : undefined;
      const box = bbox ?? (group as { bbox?: number[] | null } | undefined)?.bbox;
      const own = box?.length === 4 ? box : undefined;
      forms.push({ clipped: !!own || !!forms.at(-1)?.clipped, ctm, saves: saved.length });
      if (matrix) ctm = multiply(matrix, ctm);
      if (own) boxes.push(mapBox(own, ctm));
    } else if (fn === ops.paintFormXObjectEnd) {
      const form = forms.pop();
      if (form) {
        ctm = form.ctm;
        saved.length = form.saves;
      }
    } else if (fn === ops.setFont) setFont(args[0]);
    else if (fn === ops.setGState) {
      // An ExtGState can set the font too: `[['Font', [name, size]], …]`.
      for (const [key, value] of args[0] as [string, unknown][])
        if (key === 'Font') setFont((value as unknown[])[0]);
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
