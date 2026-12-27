/**
 * @fileoverview LaTeXML floats → figure and table blocks. A float's caption and content
 * decide what it is, not its tag, and each picture and tabular in it belongs to the
 * innermost caption that covers it. A picture set outside any float is a figure too when
 * it stands alone.
 * @module src/formats/latexml/floats
 */

import {
  childNodes,
  childWhere,
  hasClass,
  resolveUrl,
  tagOf,
  textOfElement,
} from '../../html/dom.js';
import { readHtmlTable } from '../../html/tables.js';
import type { Block, FigureBlock, TableBlock } from '../../model/document.js';
import { append } from '../../model/extremes.js';
import { groupBy } from '../../model/lists.js';
import { truncatedGridMessage } from '../../model/table-grid.js';
import { escapeInline } from '../../render/escape.js';
import { image } from '../../render/inline.js';
import type { LatexmlContext } from './context.js';
import { inlineRun, inlineText } from './inline.js';

/**
 * Float classes. LaTeXML writes a float met in inline context as a `<span>` rather than
 * a `<figure>` (`<span class="ltx_table">` with a `<span class="ltx_caption">`); the
 * class, not the tag, makes it one.
 */
const FLOAT_CLASSES = ['ltx_figure', 'ltx_table', 'ltx_float'];

export function isFloat(element: Element): boolean {
  return (
    tagOf(element) === 'figure' ||
    FLOAT_CLASSES.some((name) => hasClass(element, name)) ||
    isCaptionedPicture(element)
  );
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
  const graphics = element.matches(GRAPHICS)
    ? [element]
    : Array.from(element.querySelectorAll(GRAPHICS));
  return graphics.filter((graphic) => !graphic.closest('svg'));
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

/** Top-level tabulars in a figure: those not nested inside another tabular. */
function topTabulars(figure: Element): Element[] {
  return Array.from(figure.querySelectorAll('.ltx_tabular')).filter(
    (tabular) => !tabular.parentElement?.closest('.ltx_tabular'),
  );
}

/** The panels of a float: every `<figure>` inside it, at any depth, in document order. */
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
  const list = Array.from(float.querySelectorAll('figure'));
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

/**
 * The blocks of a figure or table float: tables for one that holds a tabular and no image,
 * or that the source calls a table, else a figure ({@link pictureBlocks}). A subtable
 * panel's caption names its table.
 */
export function floatBlocks(float: Element, ctx: LatexmlContext): Block[] {
  const graphics = Array.from(float.querySelectorAll(GRAPHICS));
  const tabulars = topTabulars(float);
  const panels = panelsOf(float);
  const isTable =
    graphics.length === 0 || hasClass(float, 'ltx_table') || /ltx_tag_table/.test(tagClass(float));
  if (tabulars.length === 0 || !isTable)
    return pictureBlocks(float, { graphics, panels, tabulars }, ctx);

  if (tabulars.every((tabular) => panels.ownerOf(tabular) === float))
    return tables(tabulars, namedBy(float, ctx), ctx);
  /** What a caption already written belongs to. */
  const named = new Set([float]);
  return [
    ...captionHead(float, ctx),
    ...tabulars.map((tabular) => {
      const owner = panels.ownerOf(tabular);
      if (named.has(owner)) return table(tabular, ctx);
      named.add(owner);
      return table(tabular, ctx, namedBy(owner, ctx));
    }),
  ];
}

/** What a figure float holds. */
interface FigureContent {
  graphics: Element[];
  panels: Panels;
  tabulars: Element[];
}

/**
 * A figure float: the figure, then its panels, each with its pictures and any caption of
 * its own, then the tables its caption covers. A picture in a captioned panel is that
 * panel's alone. A float or captioned panel shows the pictures straight in it, or with
 * none there, those of the first uncaptioned panel it covers; each other uncaptioned panel
 * is a figure with only its pictures. A float with no picture and no caption of its own
 * only sets its panels side by side, and they stand without it.
 */
function pictureBlocks(
  float: Element,
  { graphics, panels, tabulars }: FigureContent,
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
  // A tabular holding no text only lays the images out. The figure shows those of any other.
  const besidePictures = (owner: Element) =>
    (tabularsBy.get(owner) ?? [])
      .filter(textOfElement)
      .map((tabular) => table(tabular, ctx, {}, inlineText));

  const named = namedBy(float, ctx);
  const own = pictures.get(float);
  const inPanels = list.flatMap((panel): Block[] => {
    const shown = pictures.get(panel);
    if (!captioned.has(panel)) return shown ? [figure(namedBy(panel, ctx), shown)] : [];
    const set = tabularsBy.get(panel);
    if (set && !shown) return tables(set, namedBy(panel, ctx), ctx);
    return [figure(namedBy(panel, ctx), shown), ...besidePictures(panel)];
  });
  const onlyPanels = inPanels.length > 0 && !own && !named.label && !named.caption;
  return [...(onlyPanels ? [] : [figure(named, own)]), ...inPanels, ...besidePictures(float)];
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

/**
 * Add `more` to `blocks`. A picture set in the text straight before a figure that has a
 * caption and no picture is that figure's: `\captionof` writes the two apart.
 */
export function addBlocks(blocks: Block[], more: readonly Block[], ctx: LatexmlContext): void {
  const last = blocks.at(-1);
  const [first, ...rest] = more;
  const joins =
    last?.type === 'figure' &&
    ctx.looseFigures.has(last) &&
    first?.type === 'figure' &&
    !first.href &&
    (first.label || first.caption);
  if (joins) blocks.pop();
  append(blocks, joins ? [{ ...first, ...last }, ...rest] : more);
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
  const name = `Table ${named.label ?? ''}`.trim();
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
