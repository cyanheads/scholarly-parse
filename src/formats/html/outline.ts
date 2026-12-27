/**
 * @fileoverview A publisher page's article region and its heading tree: the smallest page
 * region holding nearly all of the prose, split into sections at the headings inside it,
 * with each reference list the page marks but gives no heading taken out of the text
 * around it.
 * @module src/formats/html/outline
 */

import {
  CDATA_SECTION_NODE,
  childElements,
  childNodes,
  isElement,
  TEXT_NODE,
  tagOf,
  textOfElement,
} from '../../html/dom.js';
import { largest } from '../../model/extremes.js';
import { floatKind } from './blocks.js';
import { type HtmlContext, isFurniture } from './context.js';
import { isReferenceBox } from './references.js';
import { BELOW, below, plainText, textIs, textLength } from './subtree.js';

// ─── Article region ─────────────────────────────────────────────────────────

/** Regions whose paragraphs are not article prose. */
const ASIDE_TAGS: ReadonlySet<string> = new Set(['aside', 'nav', 'footer']);
const ASIDE_ROLES: ReadonlySet<string> = new Set(['complementary', 'contentinfo', 'navigation']);

function isAside(element: Element): boolean {
  const role = element.getAttribute('role');
  return ASIDE_TAGS.has(tagOf(element)) || (role !== null && ASIDE_ROLES.has(role));
}

/** How much a region holds: the text of its paragraphs outside asides, and all its text. */
interface RegionSize {
  prose: number;
  text: number;
}

/**
 * The size of each of `regions`, every one under `body`, from one walk of the body: a
 * region's size adds up its children's, so no subtree is read once per region around it.
 * A `<template>`'s paragraphs are not prose, as a selector query leaves them out.
 */
function regionSizes(body: Element, regions: ReadonlySet<Element>): Map<Element, RegionSize> {
  const sizes = new Map<Element, RegionSize>();
  const measure = (element: Element, inAside: boolean): RegionSize => {
    const size: RegionSize = { prose: 0, text: 0 };
    for (const node of childNodes(element)) {
      if (!isElement(node)) {
        if (node.nodeType === TEXT_NODE || node.nodeType === CDATA_SECTION_NODE)
          size.text += (node.textContent ?? '').length;
        continue;
      }
      const inner = measure(node, inAside || isAside(node) || tagOf(node) === 'template');
      size.prose += inner.prose + (tagOf(node) === 'p' && !inAside ? inner.text : 0);
      size.text += inner.text;
    }
    if (regions.has(element)) sizes.set(element, size);
    return size;
  };
  let inAside = false;
  for (let el: Element | null = body; el && !inAside; el = el.parentElement) inAside = isAside(el);
  measure(body, inAside);
  return sizes;
}

/**
 * The page's `<body>`; for a page without the tag, which HTML lets it leave out, its
 * `<html>`, else a new body around all of it. Not `document.body`: `linkedom` returns a
 * new, empty one unless the `<body>` comes straight after the `<head>`.
 */
function bodyOf(document: Document): Element | undefined {
  const found = document.querySelector('body') ?? document.querySelector('html');
  if (found) return found;
  // The doctype stays: moving one leaves `linkedom`'s node list with a loop in it.
  const content = childNodes(document).filter(
    (node) => isElement(node) || node.nodeType === TEXT_NODE,
  );
  if (!content.some(isElement)) return;
  const body = document.createElement('body');
  for (const node of content) body.appendChild(node);
  document.appendChild(body);
  return body;
}

/**
 * The article region: of the page's `<article>` and `<main>` regions and the body, the
 * smallest one holding at least 90% of the prose the richest one holds. A related-article
 * card is an `<article>` too, but holds little prose.
 */
export function contentRoot(document: Document): Element | undefined {
  const body = bodyOf(document);
  if (!body) return;
  const candidates = [body, ...Array.from(body.querySelectorAll('main, article, [role="main"]'))];
  const sizes = regionSizes(body, new Set(candidates));
  const scored = candidates.map((element) => ({
    element,
    ...(sizes.get(element) ?? { prose: 0, text: 0 }),
  }));
  const best = largest(scored.map((c) => c.prose));
  return scored.filter((c) => c.prose >= best * 0.9).sort((a, b) => a.text - b.text)[0]?.element;
}

// ─── Headings ───────────────────────────────────────────────────────────────

const HEADING = /^h([1-6])$/;
const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6';

/** Longest text of a `<div>` styled as a heading that is one. */
const MAX_HEADING_LENGTH = 300;

/**
 * An element's heading level, or undefined when it is not a heading. A short `<div>` with
 * no block inside it and a class named for a heading tag is one (Copernicus heads its
 * sections `<div class="h1">`); a `<p class="h5">` is a label (Frontiers' `Keywords`).
 */
function headingLevel(element: Element, ctx: HtmlContext): number | undefined {
  const tag = tagOf(element);
  const level = HEADING.exec(tag)?.[1];
  if (level) return Number(level);
  if (tag !== 'div') return;
  const styled = Array.from(element.classList).find((name) => HEADING.test(name));
  if (!styled || below(element, ctx).kinds & BELOW.block) return;
  return textLength(element, ctx) <= MAX_HEADING_LENGTH ? Number(styled.slice(1)) : undefined;
}

/** True when a heading's text is `title`, whitespace collapsed and case ignored. */
function readsAs(heading: Element, title: string, ctx: HtmlContext): boolean {
  return (
    textLength(heading, ctx) === title.length &&
    plainText(heading, ctx).toLowerCase() === title.toLowerCase()
  );
}

/**
 * The page's article-title heading: the outline `<h1>` whose text is the title the tags
 * name (Digital Commons sets the journal's name in an `<h1>` ahead of it), else the first
 * one, else the first outline heading with that text (a landing page can set the title in
 * an `<h3>`).
 */
export function findTitleHeading(
  root: Element,
  tagTitle: string | undefined,
  ctx: HtmlContext,
): Element | undefined {
  const title = tagTitle?.replace(/\s+/g, ' ').trim();
  const h1s = Array.from(root.querySelectorAll('h1'));
  const h1 =
    (title && h1s.find((h) => readsAs(h, title, ctx) && isOutlineHeading(h, root, ctx))) ||
    h1s.find((h) => isOutlineHeading(h, root, ctx));
  if (h1 || !title) return h1;
  return Array.from(root.querySelectorAll(HEADING_SELECTOR)).find(
    (h) => readsAs(h, title, ctx) && isOutlineHeading(h, root, ctx),
  );
}

/** True when nothing between `heading` and `root` is furniture or a figure or table. */
function isOutlineHeading(heading: Element, root: Element, ctx: HtmlContext): boolean {
  for (let el: Element | null = heading; el && el !== root; el = el.parentElement) {
    if (isFurniture(el) || (el !== heading && floatKind(el, ctx))) return false;
  }
  return true;
}

/** True when an element before `element` in its parent holds text. */
export function hasTextBefore(element: Element, ctx: HtmlContext): boolean {
  for (let before = element.previousElementSibling; before; before = before.previousElementSibling)
    if (textLength(before, ctx) > 0) return true;
  return false;
}

/** The element a heading opens, as {@link RawSection.container}. */
function openedContainer(heading: Element, ctx: HtmlContext): Element | undefined {
  const length = textLength(heading, ctx);
  for (
    let el = heading, parent = el.parentElement;
    parent;
    el = parent, parent = el.parentElement
  ) {
    if (hasTextBefore(el, ctx)) return;
    if (textLength(parent, ctx) > length) return parent;
  }
  return;
}

// ─── Heading tree ───────────────────────────────────────────────────────────

export interface RawSection {
  /** The box the heading opens: the nearest element around it holding more text, when none of that comes before it. A wrapper around the heading alone is not it. */
  container: Element | undefined;
  heading: Element;
  level: number;
  /** The reference lists the page marks in the section and gives no heading of their own, in page order. */
  lists: Element[];
  /** The section's content, its lists and subsections left out. */
  nodes: Node[];
  sections: RawSection[];
}

export interface Outline {
  /** How many top-level sections precede the title heading: page-level, not article. */
  beforeTitle: number;
  /** Content before the first section heading, after the title heading when there is one. */
  lead: Node[];
  /** The marked reference lists with no heading in the lead, in page order. */
  leadLists: Element[];
  sections: RawSection[];
}

/** What {@link splitPoints} finds. */
interface SplitPoints {
  /** The elements that hold a heading or a marked reference list, so they are split around it. */
  holders: ReadonlySet<Element>;
  /** The marked reference lists that hold no heading. One inside another is not looked at. */
  lists: ReadonlySet<Element>;
}

/**
 * Where the region under `root` splits: at a heading `isSplit` accepts, with no furniture,
 * figure, or table between, and at a reference list the page marks but gives no heading.
 * Found in one walk, so no subtree is searched once per element around it.
 */
function splitPoints(
  root: Element,
  isSplit: (heading: Element) => boolean,
  ctx: HtmlContext,
): SplitPoints {
  const holders = new Set<Element>();
  const lists = new Set<Element>();
  const walk = (element: Element): 'heading' | 'list' | undefined => {
    let found: 'heading' | 'list' | undefined;
    for (const child of childElements(element)) {
      if (isFurniture(child)) continue;
      if (headingLevel(child, ctx) && isSplit(child)) found = 'heading';
      const inner = walk(child);
      if (inner && !floatKind(child, ctx)) found = found === 'heading' ? found : inner;
    }
    if (found !== 'heading' && isReferenceBox(element, ctx)) {
      lists.add(element);
      return 'list';
    }
    if (found) holders.add(element);
    return found;
  };
  walk(root);
  return { holders, lists };
}

/**
 * The region as a heading tree. Each element is either split around the section
 * headings, the title heading, and the marked reference lists inside it or, when it holds
 * none, kept whole as section content. The lead starts over at the title heading: what
 * comes before it is the page's header. A list with no heading belongs to the section it
 * is met in, which goes on after it.
 */
export function buildOutline(
  root: Element,
  titleHeading: Element | undefined,
  ctx: HtmlContext,
): Outline {
  const outline: Outline = { beforeTitle: 0, lead: [], leadLists: [], sections: [] };
  const stack: RawSection[] = [];
  const append = (node: Node) => (stack.at(-1)?.nodes ?? outline.lead).push(node);

  const titleText = textOfElement(titleHeading);
  // Pages repeat the title in a sticky header; every heading reading as the title is the title.
  const isTitle = (el: Element) =>
    el === titleHeading ||
    (titleText !== '' && headingLevel(el, ctx) !== undefined && textIs(el, ctx, titleText));
  const { holders, lists } = splitPoints(root, (h) => h === titleHeading || !isTitle(h), ctx);
  const visit = (parent: Element) => {
    for (const node of childNodes(parent)) {
      if (!isElement(node)) {
        append(node);
        continue;
      }
      if (isTitle(node)) {
        if (node !== titleHeading) continue;
        outline.beforeTitle = outline.sections.length;
        outline.lead = [];
        outline.leadLists = [];
        stack.length = 0;
        continue;
      }
      if (isFurniture(node)) continue;
      // An empty heading (a label left to the stylesheet) marks no boundary.
      const level = headingLevel(node, ctx);
      if (level && textLength(node, ctx) > 0) {
        const section: RawSection = {
          container: openedContainer(node, ctx),
          heading: node,
          level,
          lists: [],
          nodes: [],
          sections: [],
        };
        while ((stack.at(-1)?.level ?? 0) >= section.level) stack.pop();
        (stack.at(-1)?.sections ?? outline.sections).push(section);
        stack.push(section);
      } else if (lists.has(node)) {
        // One outside the boxes of every open section comes after them: it goes to the top one.
        const section =
          stack.findLast(({ container }) => container?.contains(node) ?? true) ?? stack[0];
        (section?.lists ?? outline.leadLists).push(node);
      } else if (holders.has(node) && !floatKind(node, ctx)) {
        visit(node);
      } else {
        append(node);
      }
    }
  };
  visit(root);
  return outline;
}
