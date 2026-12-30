/**
 * @fileoverview LaTeXML HTML → typed blocks and sections. LaTeXML marks every construct
 * with an `ltx_*` class — `ltx_para`, `ltx_equation`, `ltx_theorem`, `ltx_tabular` —
 * and those classes, not the HTML tags, decide what a node is.
 * @module src/formats/latexml/blocks
 */

import {
  childElements,
  childNodes,
  childWhere,
  hasClass,
  isElement,
  TEXT_NODE,
  tagOf,
  textOfElement,
} from '../../html/dom.js';
import { domMathTex } from '../../html/math.js';
import type {
  Block,
  BoxBlock,
  FormulaBlock,
  ListBlock,
  Section,
  SectionKind,
} from '../../model/document.js';
import { append } from '../../model/extremes.js';
import { issueId } from '../../model/section-ids.js';
import { splitSectionNumber } from '../../model/section-kinds.js';
import { trimTrailing } from '../../model/trailing.js';
import { escapeInline } from '../../render/escape.js';
import { collapseInline, emphasis, joinInlineSeams } from '../../render/inline.js';
import { type LatexmlContext, SKIP_TAGS } from './context.js';
import { framedBox, framedText } from './drawings.js';
import {
  addBlocks,
  captionHead,
  floatBlocks,
  graphicsIn,
  isAlgorithm,
  isFloat,
  looseFigure,
  table,
} from './floats.js';
import { inlineMarkdown, inlineRun, inlineText } from './inline.js';

const BLOCK_TAGS: ReadonlySet<string> = new Set([
  'article',
  'blockquote',
  'div',
  'dl',
  'figure',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul',
]);

/** Lists, which LaTeXML writes as spans in inline context: in a frame, or in a paragraph it left open. */
const LIST_CLASSES = ['ltx_itemize', 'ltx_enumerate', 'ltx_description'];

/** Whether an element is a list by its class, whatever its tag. */
function isClassedList(element: Element): boolean {
  return LIST_CLASSES.some((name) => hasClass(element, name));
}

/** True for anything that must not be flattened into a sentence. */
function isBlock(element: Element): boolean {
  if (tagOf(element) === 'svg') return framedText(element) !== undefined;
  return (
    BLOCK_TAGS.has(tagOf(element)) ||
    isFloat(element) ||
    hasClass(element, 'ltx_tabular') ||
    hasClass(element, 'ltx_equation') ||
    hasClass(element, 'ltx_equationgroup') ||
    isClassedList(element) ||
    // A frame's paragraphs are spans too.
    (hasClass(element, 'ltx_p') && element.closest('svg') !== null)
  );
}

/**
 * True when a block sits anywhere below the element. Each element's answer is kept, so
 * a chain of inline wrappers around a block is read once, not once per wrapper above it.
 */
function holdsBlock(element: Element, ctx: LatexmlContext): boolean {
  const known = ctx.blockHolders.get(element);
  if (known !== undefined) return known;
  // A drawing that is no frame is read as a piece of its line, whatever is set in it.
  const holds = childElements(element).some(
    (child) => isBlock(child) || (tagOf(child) !== 'svg' && holdsBlock(child, ctx)),
  );
  ctx.blockHolders.set(element, holds);
  return holds;
}

/** Notes are inline even when they contain blocks: their content becomes a footnote. */
function isNote(element: Element): boolean {
  return hasClass(element, 'ltx_note');
}

interface Flow {
  blocks: Block[];
  /** The graphics met since the run began, while it holds no text. */
  graphics: Element[];
  run: string;
  /** Whether the run holds anything but whitespace, kept as it grows rather than read back. */
  runHasText: boolean;
}

/** Add inline Markdown to the run. */
function addToRun(flow: Flow, markdown: string): void {
  flow.run += markdown;
  if (!flow.runHasText) flow.runHasText = /\S/.test(markdown);
}

/** Close the run: a paragraph of its text, or a figure of its pictures when it has none. One beside text is an icon. */
function flushRun(flow: Flow, ctx: LatexmlContext): void {
  const text = collapseInline(flow.run);
  if (text) flow.blocks.push({ text, type: 'paragraph' });
  else append(flow.blocks, looseFigure(flow.graphics, ctx));
  flow.graphics = [];
  flow.run = '';
  flow.runHasText = false;
}

/**
 * What an IEEE paper sets between its title and its text (`\IEEEaftertitletext`), which
 * LaTeXML makes a note: a teaser figure, or front matter, left out, when it shows no picture.
 */
function afterTitle(note: Element, ctx: LatexmlContext): Block[] {
  const content = note.querySelector('.ltx_note_content');
  if (!content || graphicsIn(content).length === 0) return [];
  for (const child of childElements(content))
    if (hasClass(child, 'ltx_note_mark') || hasClass(child, 'ltx_note_type')) child.remove();
  return flowBlocks([content], ctx);
}

function walk(nodes: Node[], flow: Flow, ctx: LatexmlContext): void {
  for (const node of nodes) {
    if (node.nodeType === TEXT_NODE) {
      addToRun(flow, escapeInline(node.textContent ?? ''));
      continue;
    }
    if (!isElement(node) || SKIP_TAGS.has(tagOf(node))) continue;
    if (hasClass(node, 'ltx_role_aftertitle')) {
      flushRun(flow, ctx);
      addBlocks(flow.blocks, afterTitle(node, ctx), ctx);
    } else if (isNote(node) && !flow.runHasText) {
      // A note outside any paragraph (author notes set between the front matter and §1)
      // has no text for its mark to follow: its content is still collected.
      inlineMarkdown([node], ctx);
    } else if (!isNote(node) && isBlock(node)) {
      flushRun(flow, ctx);
      addBlocks(flow.blocks, renderBlock(node, ctx), ctx);
    } else if (!isNote(node) && !['math', 'svg'].includes(tagOf(node)) && holdsBlock(node, ctx)) {
      walk(childNodes(node), flow, ctx);
    } else {
      addToRun(flow, inlineMarkdown([node], ctx));
      if (!flow.runHasText) append(flow.graphics, graphicsIn(node));
    }
  }
}

/** Blocks for a node list, in document order. */
export function flowBlocks(nodes: Node[], ctx: LatexmlContext): Block[] {
  const flow: Flow = { blocks: [], graphics: [], run: '', runHasText: false };
  walk(nodes, flow, ctx);
  flushRun(flow, ctx);
  return flow.blocks;
}

function renderBlock(element: Element, ctx: LatexmlContext): Block[] {
  const tag = tagOf(element);
  if (tag === 'svg') return [framedBox(element, ctx, flowBlocks)];
  if (hasClass(element, 'ltx_pagination') || tag === 'hr') return [];
  if (hasClass(element, 'ltx_equation') || hasClass(element, 'ltx_equationgroup'))
    return equations(element);
  if (hasClass(element, 'ltx_theorem') || hasClass(element, 'ltx_proof'))
    return [theorem(element, ctx)];
  if (hasClass(element, 'ltx_listing')) return nonEmpty(listing(element));
  if (isFloat(element)) {
    if (!isAlgorithm(element)) return floatBlocks(element, ctx, flowBlocks);
    const code = listing(element.querySelector('.ltx_listing') ?? element);
    return [...captionHead(element, ctx), ...nonEmpty(code)];
  }
  if (tag === 'table' || hasClass(element, 'ltx_tabular')) {
    // A bare tabular holding nothing (a rule set as a spacer) is layout, not a table.
    if (!textOfElement(element) && !element.querySelector('img, math')) return [];
    return [table(element, ctx)];
  }
  if (tag === 'dl' || hasClass(element, 'ltx_description')) return descriptionList(element, ctx);
  if (tag === 'ul' || tag === 'ol' || isClassedList(element)) return listBlock(element, ctx);
  if (tag === 'pre') {
    const text = (element.textContent ?? '').replace(/^\n/, '').trimEnd();
    return text ? [{ text, type: 'code' }] : [];
  }
  if (tag === 'blockquote')
    return [{ blocks: flowBlocks(childNodes(element), ctx), type: 'quote' }];
  if (/^h[1-6]$/.test(tag)) {
    const title = inlineText(element, ctx);
    return title ? [{ text: emphasis(title, '**'), type: 'paragraph' }] : [];
  }
  return flowBlocks(childNodes(element), ctx);
}

function nonEmpty(block: Block | undefined): Block[] {
  return block ? [block] : [];
}

/**
 * Display equations: one formula per equation row. Aligned rows split an equation
 * across cells (`a` | `= b`); their TeX joins in order. The row's number cell is its label.
 */
function equations(element: Element): Block[] {
  const rows = Array.from(element.querySelectorAll('tr'));
  const formulas: FormulaBlock[] = [];
  for (const row of rows.length > 0 ? rows : [element]) {
    const cells = childElements(row).filter((cell) => !hasClass(cell, 'ltx_eqn_eqno'));
    const tex = cells
      .flatMap((cell) => Array.from(cell.querySelectorAll('math')))
      .map(domMathTex)
      .filter(Boolean)
      .join(' ');
    const text = tex ? '' : cells.map(textOfElement).filter(Boolean).join(' ');
    if (!tex && !text) continue;
    const label = textOfElement(row.querySelector('.ltx_eqn_eqno')) || undefined;
    const id = row.getAttribute('id') ?? undefined;
    formulas.push({
      type: 'formula',
      ...(id && { id }),
      ...(label && { label }),
      ...(tex ? { tex } : { text }),
    });
  }
  const [first] = formulas;
  const tableId = element.getAttribute('id');
  if (formulas.length === 1 && first && !first.id && tableId) first.id = tableId;
  return formulas;
}

/**
 * A theorem-like environment or proof: its run-in heading becomes the label and title.
 * The rendered heading is bold as a whole, so the source's own bold is dropped, and so
 * is the closing `.` it sets in a span of its own (bold for a theorem, italic for a
 * remark).
 */
function theorem(element: Element, ctx: LatexmlContext): BoxBlock {
  const heading = childWhere(element, (c) => /^h[1-6]$/.test(tagOf(c)));
  const tagSpan = heading?.querySelector('.ltx_tag');
  const label = textOfElement(tagSpan).replace(/[.:]\s*$/, '') || undefined;
  const parts = heading ? childNodes(heading).filter((n) => n !== tagSpan) : [];
  const punctuation = (node: Node | undefined) => /^[\s.:]*$/.test(node?.textContent ?? '');
  while (parts.length > 0 && punctuation(parts[0])) parts.shift();
  while (parts.length > 0 && punctuation(parts.at(-1))) parts.pop();
  const title = joinInlineSeams(
    trimTrailing(
      inlineMarkdown(parts, ctx)
        .replace(/\*\*/g, '')
        .replace(/\s+/g, ' ')
        .replace(/^[\s.:]+/, ''),
      /[\s.:]/,
    ),
  );
  const id = element.getAttribute('id') ?? undefined;
  return {
    type: 'box',
    ...(id && { id }),
    ...(label && { label }),
    ...(title && { title }),
    blocks: flowBlocks(
      childNodes(element).filter((n) => n !== heading),
      ctx,
    ),
    sections: [],
  };
}

/**
 * A listing line's text: math as its TeX (none when it has none), the printed line
 * number and the page's own layout whitespace (a run holding a line break) dropped.
 * Spaces the listing prints arrive as no-break spaces. Each whitespace run is read once,
 * whether or not it breaks a line.
 */
function listingText(node: Node): string {
  if (node.nodeType === TEXT_NODE)
    return (node.textContent ?? '').replace(/[ \t\r\n]+/g, (run) =>
      run.includes('\n') ? '' : run,
    );
  if (!isElement(node) || hasClass(node, 'ltx_tag_listingline')) return '';
  if (tagOf(node) === 'math') {
    const tex = domMathTex(node);
    return tex && `$${tex}$`;
  }
  return childNodes(node).map(listingText).join('');
}

/** A LaTeXML listing (algorithms, code): one line per `ltx_listingline`. */
function listing(element: Element): Block | undefined {
  const lines = Array.from(element.querySelectorAll('.ltx_listingline')).map((line) =>
    listingText(line).replace(/ /g, ' ').trimEnd(),
  );
  const text = (lines.length > 0 ? lines.join('\n') : (element.textContent ?? ''))
    .replace(/^\n+/, '')
    .trimEnd();
  return text ? { text, type: 'code' } : undefined;
}

/** Bullet characters an unordered item's tag can hold. */
const BULLETS = /^[•∙◦▪‣⁃–—\-∗*·]$/;

/**
 * An itemize or enumerate list. Printed tags that are custom (`(i)`, `(a)`) lead each
 * item's text and the list renders unordered, so they stay the only numbering.
 */
function listBlock(element: Element, ctx: LatexmlContext): Block[] {
  const items: Block[][] = [];
  let custom = false;
  let expected = 1;
  for (const item of childElements(element).filter(
    (c) => tagOf(c) === 'li' || hasClass(c, 'ltx_item'),
  )) {
    const tagSpan = childWhere(item, (c) => hasClass(c, 'ltx_tag'));
    const tagText = textOfElement(tagSpan);
    const blocks = flowBlocks(
      childNodes(item).filter((n) => n !== tagSpan),
      ctx,
    );
    const sequential = tagText === `${expected}.` || tagText === `${expected})`;
    expected += 1;
    if (tagText && !BULLETS.test(tagText) && !sequential) {
      custom = true;
      const [first] = blocks;
      if (first?.type === 'paragraph') first.text = `${escapeInline(tagText)} ${first.text}`;
      else blocks.unshift({ text: escapeInline(tagText), type: 'paragraph' });
    }
    if (blocks.length > 0) items.push(blocks);
  }
  if (items.length === 0) return [];
  const ordered = tagOf(element) === 'ol' || hasClass(element, 'ltx_enumerate');
  const list: ListBlock = { type: 'list', items, ordered: ordered && !custom };
  return [list];
}

/** A term of a description list: a `<dt>`, or, in a list written as spans, an item with only its tag in it. */
function isTerm(item: Element): boolean {
  return (
    tagOf(item) === 'dt' ||
    (hasClass(item, 'ltx_item') &&
      item.childElementCount > 0 &&
      childElements(item).every((part) => hasClass(part, 'ltx_tag')))
  );
}

/** A description list: `**term** — definition` per item. */
function descriptionList(element: Element, ctx: LatexmlContext): Block[] {
  const items: Block[][] = [];
  let term = '';
  for (const child of childElements(element)) {
    // The source sets most terms in bold itself.
    if (isTerm(child)) term = inlineText(child, ctx).replace(/\*\*/g, '');
    else if (tagOf(child) === 'dd' || hasClass(child, 'ltx_item')) {
      const blocks = flowBlocks(childNodes(child), ctx);
      const [first] = blocks;
      if (term && first?.type === 'paragraph')
        first.text = `${emphasis(term, '**')} — ${first.text}`;
      else if (term) blocks.unshift({ text: emphasis(term, '**'), type: 'paragraph' });
      if (blocks.length > 0) items.push(blocks);
      term = '';
    }
  }
  return items.length > 0 ? [{ type: 'list', items, ordered: false }] : [];
}

// ─── Sections ───────────────────────────────────────────────────────────────

/** The section's heading: a direct `ltx_title` heading child. */
function headingOf(section: Element): Element | undefined {
  return childWhere(section, (c) => /^h[1-6]$/.test(tagOf(c)) && hasClass(c, 'ltx_title'));
}

/** Parse a `<section>`: its heading's tag is the label, the rest the title. */
export function parseSection(
  element: Element,
  ctx: LatexmlContext,
  kind: SectionKind,
  fallbackId: string,
): Section | undefined {
  const id = issueId(ctx.sectionIds, element.getAttribute('id') ?? undefined, fallbackId);
  const heading = headingOf(element);
  const tagSpan = heading?.querySelector('.ltx_tag');
  const label = textOfElement(tagSpan).replace(/[.:]\s*$/, '') || undefined;
  const title = heading
    ? inlineRun(
        childNodes(heading).filter((n) => n !== tagSpan),
        ctx,
      ) || undefined
    : undefined;

  const blocks: Block[] = [];
  const sections: Section[] = [];
  for (const child of childNodes(element)) {
    if (child === heading) continue;
    if (isElement(child) && tagOf(child) === 'section') {
      const sub = parseSection(child, ctx, kind, `${id}.${sections.length + 1}`);
      if (sub) sections.push(sub);
      continue;
    }
    addBlocks(blocks, flowBlocks([child], ctx), ctx);
  }
  if (blocks.length === 0 && sections.length === 0) {
    ctx.sectionIds.delete(id);
    return;
  }
  const printed = splitSectionNumber(title, label);
  return {
    blocks,
    id,
    kind,
    ...(printed.label && { label: printed.label }),
    sections,
    ...(printed.title && { title: printed.title }),
  };
}
