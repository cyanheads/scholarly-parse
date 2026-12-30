/**
 * @fileoverview LaTeXML floats → figure and table blocks. A float's caption and content
 * decide what it is, not its tag, and each picture and tabular in it belongs to the
 * innermost caption that covers it. A picture set outside any float is a figure too when
 * it stands alone, and a table's caption in a float of its own names the table beside it.
 * @module src/formats/latexml/floats
 */

import {
  childNodes,
  childWhere,
  hasClass,
  isElement,
  resolveUrl,
  tagOf,
  textOfElement,
} from '../../html/dom.js';
import { readHtmlTable } from '../../html/tables.js';
import type { Block, FigureBlock, TableBlock } from '../../model/document.js';
import { append } from '../../model/extremes.js';
import { groupBy } from '../../model/lists.js';
import { tableName, truncatedGridMessage } from '../../model/table-grid.js';
import { escapeInline } from '../../render/escape.js';
import { image } from '../../render/inline.js';
import type { LatexmlContext } from './context.js';
import {
  drawingsIn,
  type FlowReader,
  framedBox,
  framedText,
  hasContent,
  isDrawn,
  isInCell,
  isWithin,
  textInLine,
  warnDrawing,
} from './drawings.js';
import { inlineRun, inlineText } from './inline.js';

/**
 * Float classes. LaTeXML writes a float met in inline context as a `<span>` rather than
 * a `<figure>` (`<span class="ltx_table">` with a `<span class="ltx_caption">`); the
 * class, not the tag, makes it one.
 */
const FLOAT_CLASSES = ['ltx_figure', 'ltx_table', 'ltx_float'];

/** Whether an element is a float by its tag or its class. */
function isMarkedFloat(element: Element): boolean {
  return tagOf(element) === 'figure' || FLOAT_CLASSES.some((name) => hasClass(element, name));
}

export function isFloat(element: Element): boolean {
  return isMarkedFloat(element) || isCaptionedPicture(element);
}

/** A float's caption: `<figcaption>`, or the `ltx_caption` span of a float written as a span. */
function isCaption(element: Element): boolean {
  return tagOf(element) === 'figcaption' || hasClass(element, 'ltx_caption');
}

/**
 * True for a box that holds a picture, its `\caption`, and no other text: a figure set in a
 * minipage rather than a figure environment.
 */
function isCaptionedPicture(element: Element): boolean {
  const caption = childWhere(element, isCaption);
  return (
    caption !== undefined &&
    element.querySelector(GRAPHICS) !== null &&
    childNodes(element).every((node) => node === caption || !/\S/.test(node.textContent ?? ''))
  );
}

/** What a float or a panel is called by, as a block's fields. */
interface Named {
  caption?: string;
  id?: string;
  label?: string;
}

/** The ID of a float or panel, its caption's printed tag (`Figure 3:`, `Table 1:`) as a label, and the rest as the caption. */
function namedBy(element: Element, ctx: LatexmlContext): Named {
  const id = element.getAttribute('id');
  const caption = childWhere(element, isCaption);
  const tagSpan = caption?.querySelector('.ltx_tag');
  const label = textOfElement(tagSpan)
    .replace(/[:.]\s*$/, '')
    .trim();
  const text =
    caption &&
    inlineRun(
      childNodes(caption).filter((n) => n !== tagSpan),
      ctx,
    );
  return { ...(id && { id }), ...(label && { label }), ...(text && { caption: text }) };
}

/** A float's caption as a paragraph of its own, heading content that is not a figure. */
export function captionHead(float: Element, ctx: LatexmlContext): Block[] {
  const { caption, label } = namedBy(float, ctx);
  if (!label && !caption) return [];
  const text = [label && `**${escapeInline(label)}.**`, caption].filter(Boolean).join(' ');
  return [{ text, type: 'paragraph' }];
}

/** The graphics of a paper: `<img>`, or the `<object>` LaTeXML embeds an SVG with. */
const GRAPHICS = 'img, object.ltx_graphics';

/** The graphics in `element`, itself included, in order. Those drawn into an `<svg>` are parts of its drawing. */
export function graphicsIn(element: Element): Element[] {
  if (element.matches(GRAPHICS)) return [element];
  if (tagOf(element) === 'svg') return [];
  return Array.from(element.querySelectorAll(GRAPHICS)).filter(
    (graphic) => !isDrawn(graphic, element),
  );
}

/** A graphic and the address of its picture. */
interface Picture {
  graphic: Element;
  href: string;
}

/** The pictures of `graphics`, in order. One LaTeXML could not convert has no address, and shows none. */
function picturesOf(graphics: readonly Element[], ctx: LatexmlContext): Picture[] {
  return graphics.flatMap((graphic) => {
    const source = graphic.getAttribute('src') || graphic.getAttribute('data');
    return source ? [{ graphic, href: resolveUrl(source, ctx.baseUrl) }] : [];
  });
}

/**
 * The tabulars a float sets, but for one nested in another. One in a drawing is read with the
 * frame it stands in, or left out with the diagram, unless a table float sets no other: then
 * the frame is drawn around the float's table.
 */
function tabularsOf(float: Element): Element[] {
  const top = Array.from(float.querySelectorAll('.ltx_tabular')).filter(
    (tabular) => !tabular.parentElement?.closest('.ltx_tabular'),
  );
  const own = top.filter((tabular) => !isDrawn(tabular, float));
  if (own.length > 0 || !isTableFloat(float)) return own;
  const frames = new Set(drawingsIn(float).filter(framedText));
  return top.filter((tabular) => {
    const drawing = tabular.closest('svg');
    return drawing && frames.has(drawing) && !isWithin(tabular, float, isMarkedFloat);
  });
}

/** The panels of a float: every `<figure>` inside it but those in a drawing, at any depth, in document order. */
interface Panels {
  /** The panels with a caption of their own. */
  captioned: ReadonlySet<Element>;
  list: Element[];
  /** What the caption covering `element` belongs to: the innermost captioned panel around it, or the float. */
  ownerOf(element: Element): Element;
  /** The panel straight around `element`, captioned or not, or the float. */
  panelOf(element: Element): Element;
}

function panelsOf(float: Element): Panels {
  const list = Array.from(float.querySelectorAll('figure')).filter(
    (panel) => !isDrawn(panel, float),
  );
  const captioned = new Set(list.filter((panel) => childWhere(panel, isCaption)));
  const owners = new Map([[float, float]]);
  const panelOf = (element: Element) => {
    const panel = element.parentElement?.closest('figure');
    return panel && owners.has(panel) ? panel : float;
  };
  const ownerOf = (element: Element) => owners.get(panelOf(element)) ?? float;
  // The panel around each one comes before it, so its owner is known.
  for (const panel of list) owners.set(panel, captioned.has(panel) ? panel : ownerOf(panel));
  return { captioned, list, ownerOf, panelOf };
}

/** The class of a caption's printed tag, which says what the source calls the float: `ltx_tag_table`. */
function tagClass(float: Element): string {
  return childWhere(float, isCaption)?.querySelector('.ltx_tag')?.className ?? '';
}

/** True for a float that sets an algorithm: a caption over a listing. */
export function isAlgorithm(float: Element): boolean {
  return (
    hasClass(float, 'ltx_float_algorithm') ||
    (/ltx_tag_float/.test(tagClass(float)) && float.querySelector('.ltx_listing') !== null)
  );
}

/** Whether the source calls a float a table. */
function isTableFloat(float: Element): boolean {
  return hasClass(float, 'ltx_table') || /ltx_tag_table/.test(tagClass(float));
}

/** What a float holds. */
interface FloatContent {
  drawings: Element[];
  graphics: Element[];
  panels: Panels;
  readFlow: FlowReader;
  tabulars: Element[];
}

/**
 * The blocks of a figure or table float: tables for one that holds a tabular and no image
 * or drawing, or that the source calls a table ({@link tableBlocks}), else a figure
 * ({@link pictureBlocks}).
 */
export function floatBlocks(float: Element, ctx: LatexmlContext, readFlow: FlowReader): Block[] {
  const graphics = graphicsIn(float);
  const drawings = drawingsIn(float);
  const content = {
    drawings,
    graphics,
    panels: panelsOf(float),
    readFlow,
    tabulars: tabularsOf(float),
  };
  const isTable = graphics.length + drawings.length === 0 || isTableFloat(float);
  return content.tabulars.length > 0 && isTable
    ? tableBlocks(float, content, ctx)
    : pictureBlocks(float, content, ctx);
}

/**
 * A table float: its tabulars, named by its caption when that covers them all, else by the
 * captions of the panels around them, with the float's own heading them. A captioned panel
 * beside them that holds no tabular is a figure, or the caption of the tabular next to it:
 * with one for each tabular, the float's own covers none.
 */
function tableBlocks(
  float: Element,
  { drawings, graphics, panels, readFlow, tabulars }: FloatContent,
  ctx: LatexmlContext,
): Block[] {
  const { captioned, list, ownerOf } = panels;
  const owners = new Set(tabulars.map(ownerOf));
  const pictures = groupBy(picturesOf(graphics, ctx), ({ graphic }) => ownerOf(graphic));
  const beside = new Set(
    list.filter((panel) => captioned.has(panel) && !owners.has(panel) && !isInCell(panel, float)),
  );
  const apart = [...beside].filter(isTableCaption).length;
  const coversAll = owners.size === 1 && owners.has(float) && apart < tabulars.length;
  const blocks: Block[] = coversAll ? [] : captionHead(float, ctx);
  /** What a caption already written belongs to. */
  const named = new Set(coversAll ? [] : [float]);
  const top = new Set(tabulars);
  for (const element of Array.from(float.querySelectorAll('figure, .ltx_tabular'))) {
    if (top.has(element)) {
      const owner = ownerOf(element);
      const name = named.has(owner) ? {} : namedBy(owner, ctx);
      named.add(owner);
      addBlocks(blocks, [table(element, ctx, name)], ctx);
      // The frame around it is read below for the prose in it, which it is no part of.
      if (isDrawn(element, float)) element.remove();
    } else if (beside.has(element)) {
      const shown = pictures.get(element);
      addBlocks(
        blocks,
        shown ? [figure(namedBy(element, ctx), shown)] : captionAlone(element, ctx),
        ctx,
      );
    }
  }
  append(blocks, drawnBlocks(drawings.filter(hasContent), readFlow, ctx));
  return blocks;
}

/** Whether a captioned float is a table's caption set apart from its rows: the source calls it a table, and it shows nothing. */
function isTableCaption(float: Element): boolean {
  return isTableFloat(float) && drawingsIn(float).length + graphicsIn(float).length === 0;
}

/** A float or captioned panel that shows nothing: a figure of its name, or a table waiting for its rows. */
function captionAlone(float: Element, ctx: LatexmlContext): Block[] {
  const named = namedBy(float, ctx);
  if ((!named.label && !named.caption) || !isTableCaption(float)) return [figure(named)];
  const alone: TableBlock = {
    type: 'table',
    ...named,
    headerRows: 0,
    rows: [],
    unextractable: 'no-rows',
  };
  ctx.captionTables.add(alone);
  return [alone];
}

/** The frames of prose among `drawings`, and the words of a drawing with one piece of text. The others are left out, with a warning. */
function drawnBlocks(
  drawings: readonly Element[],
  readFlow: FlowReader,
  ctx: LatexmlContext,
): Block[] {
  return drawings.flatMap((svg): Block[] => {
    if (framedText(svg)) return [framedBox(svg, ctx, readFlow)];
    const words = textInLine(svg);
    if (!words) warnDrawing(svg, ctx);
    return (words ?? []).flatMap((piece) => readFlow(childNodes(piece), ctx));
  });
}

/**
 * A figure float: the figure, then its panels, each with its pictures and any caption of
 * its own, and the tables its caption covers, in order. A picture in a captioned panel is
 * that panel's alone. A float or captioned panel shows the pictures straight in it, or with
 * none there, those of the first uncaptioned panel it covers; each other uncaptioned panel
 * is a figure with only its pictures. A float with no picture and no caption of its own
 * only sets what it holds side by side, and that stands without it. Prose in a frame, and
 * the text of a float with nothing else in it, follow the caption that covers them.
 */
function pictureBlocks(
  float: Element,
  { drawings, graphics, panels, readFlow, tabulars }: FloatContent,
  ctx: LatexmlContext,
): Block[] {
  const { captioned, list, ownerOf, panelOf } = panels;
  const pictures = groupBy(picturesOf(graphics, ctx), ({ graphic }) => panelOf(graphic));
  for (const panel of list) {
    const own = pictures.get(panel);
    if (!own || captioned.has(panel) || pictures.has(ownerOf(panel))) continue;
    pictures.set(ownerOf(panel), own);
    pictures.delete(panel);
  }
  const tabularsBy = groupBy(tabulars, ownerOf);
  const drawingsBy = groupBy(drawings, ownerOf);
  // A tabular holding no text only lays the images out. The figure shows those of any other.
  const besidePictures = (some: readonly Element[]) =>
    some.filter(textOfElement).map((tabular) => table(tabular, ctx, {}, inlineText));
  const drawn = (owner: Element) => drawnBlocks(drawingsBy.get(owner) ?? [], readFlow, ctx);
  const panelBlocks = (panel: Element): Block[] => {
    const shown = pictures.get(panel);
    if (!captioned.has(panel)) return shown ? [figure(namedBy(panel, ctx), shown)] : [];
    const set = tabularsBy.get(panel);
    if (shown) return [figure(namedBy(panel, ctx), shown), ...besidePictures(set ?? [])];
    return set ? tables(set, namedBy(panel, ctx), ctx) : captionAlone(panel, ctx);
  };

  const parts: Block[] = [];
  const own = new Set(tabularsBy.get(float));
  const inside = new Set(list);
  const inOrder = own.size > 0 ? float.querySelectorAll('figure, .ltx_tabular') : list;
  for (const element of Array.from(inOrder)) {
    if (own.has(element)) addBlocks(parts, besidePictures([element]), ctx);
    else if (inside.has(element))
      addBlocks(parts, [...panelBlocks(element), ...drawn(element)], ctx);
  }
  const shown = pictures.get(float);
  if (!shown && list.length + tabulars.length + drawings.length === 0) {
    // A prompt or a listing set in a float with no environment of its own.
    const text = readFlow(
      childNodes(float).filter((node) => !isElement(node) || !isCaption(node)),
      ctx,
    );
    return text.length > 0 ? [figure(namedBy(float, ctx)), ...text] : captionAlone(float, ctx);
  }
  const named = namedBy(float, ctx);
  const frames = drawn(float);
  const onlySets = !shown && !named.label && !named.caption && parts.length + frames.length > 0;
  return [...(onlySets ? [] : [figure(named, shown)]), ...parts, ...frames];
}

/** What LaTeXML writes as an image's `alt` when the source describes nothing. */
const PLACEHOLDER_ALT = /^(?:Refer to caption|\[Uncaptioned image\])$/;

/** What the source says a graphic shows, or undefined when it says nothing. */
function describedAs(graphic: Element | undefined): string | undefined {
  const alt = graphic?.getAttribute('alt')?.trim();
  return alt && !PLACEHOLDER_ALT.test(alt) ? alt : undefined;
}

/** A figure showing `pictures`, described as the first of them is. */
function figure(named: Named, pictures: readonly Picture[] = []): FigureBlock {
  const [first] = pictures;
  const alt = describedAs(first?.graphic);
  return {
    type: 'figure',
    ...named,
    ...(first && { href: first.href }),
    ...(pictures.length > 1 && { hrefs: pictures.map(({ href }) => href) }),
    ...(alt && { alt }),
  };
}

/** The pictures of a paragraph that holds nothing else, as one figure waiting for a caption ({@link addBlocks}). */
export function looseFigure(graphics: readonly Element[], ctx: LatexmlContext): FigureBlock[] {
  const pictures = picturesOf(graphics, ctx);
  if (pictures.length === 0) return [];
  const loose = figure({}, pictures);
  ctx.looseFigures.add(loose);
  return [loose];
}

/** Add `more` to `blocks`, a caption set apart from what it names joined to it ({@link joined}). */
export function addBlocks(blocks: Block[], more: readonly Block[], ctx: LatexmlContext): void {
  const [first, ...rest] = more;
  const one = first && joined(blocks.at(-1), first, ctx);
  if (one) blocks.pop();
  append(blocks, one ? [one, ...rest] : more);
}

/**
 * The one block that `last` and the block straight after it make where the source sets a
 * caption apart from what it names (`\captionof`, or a float with only a caption in it): a
 * picture set in the text before its caption, or a table on either side of its own.
 */
function joined(last: Block | undefined, next: Block, ctx: LatexmlContext): Block | undefined {
  if (last?.type === 'figure' && ctx.looseFigures.has(last)) {
    if (next.type === 'table' && ctx.captionTables.delete(next))
      return { ...last, ...nameOf(next) };
    if (next.type === 'figure' && !next.href && (next.label || next.caption))
      return { ...next, ...last };
  }
  if (last?.type !== 'table' || next.type !== 'table') return;
  const [caption, rows] = ctx.captionTables.has(next) ? [next, last] : [last, next];
  if (rows.label || rows.caption || !ctx.captionTables.delete(caption)) return;
  return { ...rows, ...nameOf(caption) };
}

/** What a table is called by. */
function nameOf({ caption, id, label }: TableBlock): Named {
  return { ...(id && { id }), ...(label && { label }), ...(caption && { caption }) };
}

/** Report each table that is still a caption alone at the page's end. */
export function warnCaptionTables(ctx: LatexmlContext): void {
  for (const { id, label } of ctx.captionTables)
    ctx.diag.warn('table-unextractable', `${tableName(label)} has no rows`, id);
}

/** Tabulars one caption covers, as tables: the first carries it. */
function tables(tabulars: readonly Element[], named: Named, ctx: LatexmlContext): TableBlock[] {
  return tabulars.map((tabular, i) => table(tabular, ctx, i === 0 ? named : {}));
}

/**
 * A cell as inline Markdown: its text, or its pictures when it holds nothing else, which
 * would otherwise come out as a cell with no data. A picture beside text is an icon.
 */
function cellMarkdown(cell: Element, ctx: LatexmlContext): string {
  return (
    inlineText(cell, ctx) ||
    picturesOf(graphicsIn(cell), ctx)
      .map(({ graphic, href }) => image(describedAs(graphic) ?? 'image', href))
      .filter(Boolean)
      .join(' ')
  );
}

/** A tabular as a table, each cell read by `readCell`. */
export function table(
  tabular: Element,
  ctx: LatexmlContext,
  named: Named = {},
  readCell = cellMarkdown,
): TableBlock {
  const { headerRows, rows, truncated } = readHtmlTable(
    tabular,
    (cell) => readCell(cell, ctx),
    ctx.gridBudget,
    { boldHeaders: true },
  );
  const name = tableName(named.label);
  if (truncated) ctx.diag.warn('truncated-input', truncatedGridMessage(name), named.id);
  if (rows.length === 0) ctx.diag.warn('table-unextractable', `${name} has no rows`, named.id);
  return {
    type: 'table',
    ...named,
    headerRows,
    rows,
    ...(rows.length === 0 && { unextractable: 'no-rows' as const }),
  };
}
