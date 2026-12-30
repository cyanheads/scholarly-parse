/**
 * @fileoverview What the `<svg>` drawings in a LaTeXML page say. LaTeXML draws both a
 * diagram and a frame around prose (tcolorbox, mdframed) as an `<svg>`, with the text of
 * each in `<foreignObject>`s. A frame's text is the paper's; a diagram's is lettering, which
 * says nothing without the drawing.
 * @module src/formats/latexml/drawings
 */
import { childElements, childNodes, hasClass, tagOf } from '../../html/dom.js';
import type { Block, BoxBlock } from '../../model/document.js';
import type { LatexmlContext } from './context.js';

/**
 * The most pieces of text a frame holds: its title and its two parts. In 50 arXiv papers the
 * 151 frames held one or two, and the diagrams with a line set to a measure six or more.
 */
const MAX_FRAME_PIECES = 3;

/** The outermost pieces of text drawn in `svg`, as many as tell a frame from a diagram. */
function piecesOf(svg: Element): Element[] {
  const pieces: Element[] = [];
  const visit = (element: Element) => {
    for (const child of childElements(element)) {
      if (pieces.length > MAX_FRAME_PIECES) return;
      if (tagOf(child) !== 'foreignobject') visit(child);
      else if (/\S/.test(child.textContent ?? '')) pieces.push(child);
    }
  };
  visit(svg);
  return pieces;
}

/** The text a frame drawn as `svg` is set around, or undefined for any other drawing: text set to a measure, in few pieces. */
export function framedText(svg: Element): Element[] | undefined {
  const pieces = piecesOf(svg);
  const framed =
    pieces.length <= MAX_FRAME_PIECES &&
    pieces.some((piece) => piece.querySelector('.ltx_minipage') !== null);
  return framed ? pieces : undefined;
}

/** Reads nodes as blocks: the walk over a page's content, which what it calls can hand content back to. */
export type FlowReader = (nodes: Node[], ctx: LatexmlContext) => Block[];

/** Prose set in a frame, as a box of its title and its parts in order. */
export function framedBox(svg: Element, ctx: LatexmlContext, readFlow: FlowReader): BoxBlock {
  const id = svg.getAttribute('id') ?? undefined;
  return {
    type: 'box',
    ...(id && { id }),
    blocks: (framedText(svg) ?? []).flatMap((piece) => readFlow(childNodes(piece), ctx)),
    sections: [],
  };
}

/** The text of a drawing that reads as part of a line: a frame's, or the one word or number set in a shape (`①`). */
export function textInLine(svg: Element): Element[] | undefined {
  const pieces = piecesOf(svg);
  return pieces.length === 1 ? pieces : framedText(svg);
}

/** Whether an element between `node` and `root`, which holds it, passes `test`. */
export function isWithin(
  node: Element,
  root: Element,
  test: (around: Element) => boolean,
): boolean {
  for (let at = node.parentElement; at && at !== root; at = at.parentElement)
    if (test(at)) return true;
  return false;
}

/** Whether `node` is a part of a drawing that `root` holds. */
export function isDrawn(node: Element, root: Element): boolean {
  return isWithin(node, root, (around) => tagOf(around) === 'svg');
}

/** Whether `node` stands in a cell of a tabular that `root` holds. */
export function isInCell(node: Element, root: Element): boolean {
  return isWithin(node, root, (around) => hasClass(around, 'ltx_tabular'));
}

/** The drawings in `element` that {@link hasContent}, outermost and in order, but for those in a tabular, whose cells read their own. */
export function drawingsIn(element: Element): Element[] {
  return Array.from(element.querySelectorAll('svg')).filter(
    (svg) => hasContent(svg) && !isDrawn(svg, element) && !isInCell(svg, element),
  );
}

/** Whether a drawing holds text or a picture, as a rule, a swatch, or an icon doesn't. */
export function hasContent(svg: Element): boolean {
  return /\S/.test(svg.textContent ?? '') || svg.querySelector('img') !== null;
}

/** Report a drawing that is left out, once. */
export function warnDrawing(svg: Element, ctx: LatexmlContext): void {
  if (ctx.reportedDrawings.has(svg)) return;
  ctx.reportedDrawings.add(svg);
  const where = svg.getAttribute('id') || svg.closest('figure')?.getAttribute('id') || undefined;
  ctx.diag.warn('unhandled-element', 'A drawing (SVG) is left out, with the text set in it', where);
}
