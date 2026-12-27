/**
 * @fileoverview A publisher page's reference lists → `Reference[]`. A list's entries are
 * the items of its section's longest list (or its repeated entry elements); each keeps its
 * printed label and citation text, with the lookup links publishers append ("Google
 * Scholar", "PubMed", "CrossRef") left out of the text but mined for identifiers.
 * @module src/formats/html/references
 */

import {
  childElements,
  childNodes,
  isElement,
  resolveUrl,
  TEXT_NODE,
  tagOf,
  textOfElement,
} from '../../html/dom.js';
import { arxivFromUrl, arxivInText } from '../../model/arxiv.js';
import type { Reference } from '../../model/document.js';
import { doiInText, normalizeDoi } from '../../model/doi.js';
import { trimTrailing } from '../../model/trailing.js';
import { collapseInline } from '../../render/inline.js';
import { isLinkList, LINK_LABEL } from './blocks.js';
import { type HtmlContext, isFurniture, nameTokens } from './context.js';
import { BACK_LINK, inlineMarkdown, safeDecode } from './inline.js';
import { textLength } from './subtree.js';

/** Class tokens of an element holding an entry's printed number. */
const LABEL_TOKENS = new Set(['label', 'order', 'number', 'counter', 'num']);
/** Class tokens of an element holding the citation itself. */
const TEXT_TOKENS = new Set(['citation', 'cite', 'content', 'text', 'mixed']);

/** Elements a publisher marks as a reference list. */
const LIST_TAGS: ReadonlySet<string> = new Set(['div', 'ol', 'section', 'ul']);

/**
 * A class or ID that names a reference list, as its word tokens: `ref-list` (Highwire,
 * F1000, Copernicus), `references` (PLOS, OJS), `References` (Frontiers),
 * `c-article-references` (Springer Nature), `references-list` (Cambridge). The name ends
 * there, but for a number (`ref-list-1`): `References__item` is a part of a list.
 */
const LIST_NAME = /(?:^| )(?:ref(?:erences?)? list|references|bibliography)(?: \d+)?$/;

/** A name that says a region has references or shows them, not that it is the list: `has-references`. */
const ABOUT_LIST = /(?:^| )(?:has|hide|in|jump|no|show|to|toggle|view|with|without) /;

/** Longest text an element can have and be too short for a reference. */
const SHORT_TEXT = 20;

/**
 * True for an element the page marks as a reference list by a class, its ID, or the
 * DPUB-ARIA role, and that holds more than links (a menu of in-page jumps has the name
 * too).
 */
export function isReferenceBox(element: Element, ctx: HtmlContext): boolean {
  if (!LIST_TAGS.has(tagOf(element))) return false;
  const names = [...element.classList, element.getAttribute('id') ?? ''];
  const named = names.some((name) => {
    const words = nameTokens(name).join(' ');
    return LIST_NAME.test(words) && !ABOUT_LIST.test(words);
  });
  if (!named && element.getAttribute('role') !== 'doc-bibliography') return false;
  return textLength(element, ctx) > SHORT_TEXT && !isLinkList(element, ctx);
}

/** One reference list of a page. */
export interface ReferenceList {
  /** The page marks it as one, so every list in it holds entries; else only its longest does. */
  marked: boolean;
  nodes: Node[];
}

/** A `<ul>` or `<ol>` and its items that hold more than links. */
interface ItemList {
  items: Element[];
  list: Element;
}

/** The outermost lists among `nodes` that have such items. */
function itemLists(nodes: Node[], ctx: HtmlContext): ItemList[] {
  return nodes
    .filter(isElement)
    .filter((el) => !isFurniture(el))
    .flatMap((el) =>
      ['ul', 'ol'].includes(tagOf(el)) ? [el] : Array.from(el.querySelectorAll('ul, ol')),
    )
    .filter((list) => !list.parentElement?.closest('li'))
    .map((list) => ({
      items: childElements(list).filter(
        (child) => tagOf(child) === 'li' && !isLinkList(child, ctx),
      ),
      list,
    }))
    .filter(({ items }) => items.length > 0);
}

/** The list with the most items, the first of those that tie. */
function mostItems(lists: ItemList[]): ItemList | undefined {
  return lists.toSorted((a, b) => b.items.length - a.items.length)[0];
}

/** The longest `<ul>` or `<ol>` list among `nodes`, where an unmarked section's entries are. */
export function longestList(nodes: Node[], ctx: HtmlContext): Element | undefined {
  return mostItems(itemLists(nodes, ctx))?.list;
}

/** The entry elements of a reference list. */
function entries({ marked, nodes }: ReferenceList, ctx: HtmlContext): Element[] {
  const lists = itemLists(nodes, ctx);
  if (marked && lists.length > 0) return lists.flatMap(({ items }) => items);
  const longest = mostItems(lists);
  if (longest) return longest.items;
  const elements = nodes.filter(isElement).filter((el) => !isFurniture(el));
  // No list: entries are repeated siblings (`<div class="ref">`, `<p>`), found under the deepest wrapper holding them.
  let level = elements;
  while (level.length === 1 && level[0] && childElements(level[0]).length > 0)
    level = childElements(level[0]);
  return sameShape(
    level.filter(
      (el) => !isFurniture(el) && !isLinkList(el, ctx) && textLength(el, ctx) > SHORT_TEXT,
    ),
  );
}

/**
 * Repeated entries share one element shape, tag and class. When most of them do, one
 * unlike the rest is not an entry: Cambridge follows its reference list with the
 * Figures tab, a sibling holding a copy of every figure.
 */
function sameShape(elements: Element[]): Element[] {
  const shape = (el: Element) => `${tagOf(el)}.${el.getAttribute('class') ?? ''}`;
  const counts = new Map<string, number>();
  for (const el of elements) counts.set(shape(el), (counts.get(shape(el)) ?? 0) + 1);
  const [common, count = 0] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
  return count >= 2 && count * 2 >= elements.length
    ? elements.filter((el) => shape(el) === common)
    : elements;
}

/** A leading printed number: `1.`, `[12]`, `12)`. */
const LEADING_LABEL = /^\s*\[?(\d{1,4}[a-z]?)[\].)]?\s+(?=\S)/;

function labelOf(entry: Element, labelEl: Element | undefined): string | undefined {
  const printed = textOfElement(labelEl) || entry.getAttribute('data-counter') || '';
  return printed.replace(/^\[|[\].)]$|\.$/g, '').trim() || undefined;
}

/** Elements an entry is laid out with, read through to the citation inside. */
const LAYOUT_TAGS: ReadonlySet<string> = new Set(['div', 'li', 'ol', 'p', 'ul']);

/** True for a part of an entry that is not its citation: its label, a lookup link or a list of them, a back link, or furniture. */
function isBesideCitation(part: Element, labelEl: Element | undefined, ctx: HtmlContext): boolean {
  if (part === labelEl || isFurniture(part)) return true;
  if (textLength(part, ctx) === 0) return false;
  if (tagOf(part) === 'a') {
    const text = textOfElement(part);
    if (LINK_LABEL.test(text) || BACK_LINK.test(text)) return true;
    return /\bscholar\.google\./i.test(part.getAttribute('href') ?? '');
  }
  return isLinkList(part, ctx);
}

/**
 * The element holding the citation a `<cite>` is in. HTML's `<cite>` is the title of a
 * work, and Highwire's leaves out the authors of an unnumbered entry, so it is the
 * outermost element, up to the entry, with words of the citation beside the `<cite>`.
 */
function citationAround(
  cite: Element,
  entry: Element,
  labelEl: Element | undefined,
  ctx: HtmlContext,
): Element {
  const hasWords = (node: Node) =>
    isElement(node)
      ? textLength(node, ctx) > 0 && !isBesideCitation(node, labelEl, ctx)
      : node.nodeType === TEXT_NODE && /[\p{L}\p{N}]/u.test(node.textContent ?? '');
  let around = cite;
  for (let el = cite; el !== entry && el.parentElement; el = el.parentElement) {
    if (childNodes(el.parentElement).some((node) => node !== el && hasWords(node)))
      around = el.parentElement;
  }
  return around;
}

/** Inline Markdown of an entry's citation: its text element when it has one, else the entry without label and link lists. */
function citationText(entry: Element, labelEl: Element | undefined, ctx: HtmlContext): string {
  const cite = entry.querySelector('cite');
  const textEl = cite
    ? citationAround(cite, entry, labelEl, ctx)
    : Array.from(entry.querySelectorAll('*')).find(
        (el) =>
          nameTokens(el.getAttribute('class')).some((t) => TEXT_TOKENS.has(t)) &&
          !isLinkList(el, ctx) &&
          textLength(el, ctx) > SHORT_TEXT,
      );
  const read = (element: Element): string =>
    childNodes(element)
      .map((node) => {
        if (!isElement(node)) return inlineMarkdown([node], ctx);
        if (isBesideCitation(node, labelEl, ctx)) return '';
        return LAYOUT_TAGS.has(tagOf(node)) ? ` ${read(node)} ` : inlineMarkdown([node], ctx);
      })
      .join('');
  const markdown = collapseInline(read(textEl ?? entry).replace(/\[\s*\]|\(\s*\)/g, ' '));
  return trimTrailing(markdown, /[\s|,;]/);
}

/** The DOI or PubMed ID in a Highwire resolver link: `/lookup/external-ref?access_num=31774959&link_type=MED`. */
function resolverId(href: string, linkType: 'DOI' | 'MED'): string | undefined {
  if (!/\/external-ref\?/i.test(href)) return;
  const query = new URLSearchParams(href.slice(href.indexOf('?') + 1));
  return query.get('link_type') === linkType ? (query.get('access_num') ?? undefined) : undefined;
}

/** A link to a lookup service, or an unfilled `{openurl}` template, rather than to the cited work's own page. */
const LOOKUP_LINK =
  /scholar\.google|pubmed|ncbi\.nlm\.nih\.gov|crossref\.org|doi\.org|\/lookup\/(?:external-ref|google-scholar)\b|(?:\{|%7B)openurl(?:\}|%7D)/i;

/**
 * References from a page's reference lists, given in page order. An entry whose label and
 * text repeat an earlier one is a second copy of the list.
 */
export function extractReferences(lists: ReferenceList[], ctx: HtmlContext): Reference[] {
  const seen = new Set<string>();
  return lists
    .flatMap((list) => readList(list, ctx))
    .filter(({ label = '', text }) => {
      const key = `${label}\n${text}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** The entries of one reference list. */
function readList(list: ReferenceList, ctx: HtmlContext): Reference[] {
  return entries(list, ctx).flatMap((entry) => {
    const labelEl = Array.from(entry.querySelectorAll('*')).find((el) =>
      nameTokens(el.getAttribute('class')).some((t) => LABEL_TOKENS.has(t)),
    );
    let text = citationText(entry, labelEl, ctx);
    let label = labelOf(entry, labelEl);
    const leading = LEADING_LABEL.exec(text);
    if (leading) {
      label ??= leading[1];
      text = text.slice(leading[0].length);
    }
    if (!text) return [];

    // In-page anchors and script links (`href="#"` on a "View Article" button) point nowhere.
    const hrefs = Array.from(entry.querySelectorAll('a[href]'))
      .map((a) => a.getAttribute('href') ?? '')
      .filter((href) => href && !href.startsWith('#') && !/^javascript:/i.test(href))
      .map((href) => resolveUrl(href, ctx.baseUrl));
    const plain = textOfElement(entry);
    const doi =
      normalizeDoi(
        hrefs
          .map(
            (h) =>
              resolverId(h, 'DOI') ?? /doi\.org\/(10\.\d{4,9}\/[^?#\s]+)/i.exec(safeDecode(h))?.[1],
          )
          .find(Boolean),
      ) ??
      normalizeDoi(entry.querySelector('[data-doi]')?.getAttribute('data-doi') ?? undefined) ??
      normalizeDoi(doiInText(plain));
    const pmid = hrefs
      .map((h) => {
        const link = /pubmed(?:\.ncbi\.nlm\.nih\.gov|\/)\/?(\d{4,9})\b|[?&]list_uids=(\d+)/i.exec(
          h,
        );
        return link?.[1] ?? link?.[2] ?? /^\d{4,9}$/.exec(resolverId(h, 'MED') ?? '')?.[0];
      })
      .find(Boolean);
    const pmcid = hrefs
      .map((h) => /\/(PMC\d+)\b/i.exec(h)?.[1])
      .find(Boolean)
      ?.toUpperCase();
    // The ID the entry prints, its version kept, ahead of one a link names.
    const arxiv = arxivInText(plain) ?? hrefs.map(arxivFromUrl).find(Boolean);
    const url = doi ? undefined : hrefs.find((h) => /^https?:/i.test(h) && !LOOKUP_LINK.test(h));
    const id =
      entry.getAttribute('id') ?? entry.querySelector('[id]')?.getAttribute('id') ?? undefined;
    return [
      {
        ...(id && { id }),
        ...(label && { label }),
        text,
        ...(doi && { doi }),
        ...(pmid && { pmid }),
        ...(pmcid && { pmcid }),
        ...(arxiv && { arxiv }),
        ...(url && { url }),
      },
    ];
  });
}
