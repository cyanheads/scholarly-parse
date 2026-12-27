/**
 * @fileoverview A publisher page's raw sections as model sections, and what the page says
 * a section is by the name of the box around it. Themes and platforms name those boxes in
 * English whatever language the page's headings are in.
 * @module src/formats/html/sections
 */

import { isElement, TEXT_NODE, textOfElement } from '../../html/dom.js';
import type { Block, Section, SectionKind } from '../../model/document.js';
import { issueId } from '../../model/section-ids.js';
import { splitSectionNumber } from '../../model/section-kinds.js';
import { flowBlocks } from './blocks.js';
import { boxNames, type HtmlContext, isFurniture } from './context.js';
import { inlineText } from './inline.js';
import { hasTextBefore, type RawSection } from './outline.js';
import { below, textLength } from './subtree.js';

/** A section's heading text without its closing colon or period. */
export function plainTitle(raw: RawSection): string {
  return textOfElement(raw.heading).replace(/[:.]\s*$/, '');
}

/** Nodes that carry content: elements other than furniture, and text that is not only whitespace. */
export function significant(nodes: Node[]): Node[] {
  return nodes.filter((node) =>
    isElement(node)
      ? !isFurniture(node)
      : node.nodeType === TEXT_NODE && (node.textContent ?? '').trim() !== '',
  );
}

/** A section's ID in the page: its heading's, else that of the element the heading opens. */
export function sourceId({ container, heading }: RawSection): string | undefined {
  return heading.getAttribute('id') ?? container?.getAttribute('id') ?? undefined;
}

/** A raw section and its subsections as model sections; `fallback` is its ID when the page gives none. */
export function convert(
  raw: RawSection,
  kind: SectionKind,
  ctx: HtmlContext,
  fallback = `s${ctx.sectionIds.size + 1}`,
): Section | undefined {
  const { label, title } = splitSectionNumber(inlineText(raw.heading, ctx) || undefined, undefined);
  const id = issueId(ctx.sectionIds, sourceId(raw), fallback);
  const blocks: Block[] = flowBlocks(raw.nodes, ctx);
  const sections = raw.sections
    .map((sub) => convert(sub, kind, ctx))
    .filter((s) => s !== undefined);
  if (blocks.length === 0 && sections.length === 0) {
    ctx.sectionIds.delete(id);
    return;
  }
  return { blocks, id, kind, ...(label && { label }), sections, ...(title && { title }) };
}

// ─── Named boxes ────────────────────────────────────────────────────────────

/** How many boxes a section can be in, from the one its heading opens, for one's name to say what it is: themes set padding boxes and items between. */
const MAX_BOXES = 3;

/** Most words at the end of a name that say what a box is. */
const NAME_WORDS = 6;

/** A class or ID that names an abstract by its last word: `abstract`, `article-details-abstract`. */
const ABSTRACT_NAME = /(?:^| )abstract$/;

/**
 * A class or ID that names a part of the page's record of the article, not of the article:
 * Open Journal Systems' `item authors`, `item galleys`, and `articlesBySameAuthorList`, its
 * themes' `article-details-license`, LIPIcs' `metadata cite-as`, bepress's
 * `distribution_license`.
 */
const RECORD_NAME =
  /(?:^| )(?:authors?|author (?:bios?|details)|by (?:same author|similarity) list|citation|cite|cite as|copyright|doi|galleys|identifiers|keywords|licen[cs]e|record files)$/;

/** Names of a record's parts that name larger things too, so only over text as short as a date or an issue's name. */
const SHORT_RECORD_NAME = /(?:^| )(?:issue|published)$/;
const SHORT_RECORD = 300;

/**
 * Whether `box` holds a heading as high as `raw`'s besides it, and so more than one part of
 * a record. WordPress writes a post's tags and categories as classes of the box around the
 * whole article (`tag-copyright`, `category-citation`).
 */
function holdsMoreThan(raw: RawSection, box: Element, ctx: HtmlContext): boolean {
  const { headings } = below(box, ctx);
  return (
    headings !== undefined &&
    (headings.level < raw.level || (headings.level === raw.level && headings.count > 1))
  );
}

/** What a page says a section is by the name of the box it is in. */
interface NamedBox {
  box: Element;
  /** `abstract`, or `record`: the article's authors, identifiers, license, files, or citation. */
  kind: 'abstract' | 'record';
}

/**
 * The innermost box around a section whose name says what it is, or undefined. A box named
 * for an abstract counts only for the heading that opens it: a later one inside it, or
 * inside a wrapper named for the page's first section, is a section of its own.
 */
export function namedBox(raw: RawSection, ctx: HtmlContext): NamedBox | undefined {
  let opened = raw.container !== undefined;
  let box = raw.container ?? raw.heading.parentElement;
  for (let depth = 0; box && depth < MAX_BOXES; depth++) {
    const names = boxNames(box).map((words) => words.slice(-NAME_WORDS).join(' '));
    if (opened && names.some((name) => ABSTRACT_NAME.test(name))) return { box, kind: 'abstract' };
    if (
      (names.some((name) => RECORD_NAME.test(name)) && !holdsMoreThan(raw, box, ctx)) ||
      (names.some((name) => SHORT_RECORD_NAME.test(name)) && textLength(box, ctx) <= SHORT_RECORD)
    )
      return { box, kind: 'record' };
    opened &&= !hasTextBefore(box, ctx);
    box = box.parentElement;
  }
  return;
}
