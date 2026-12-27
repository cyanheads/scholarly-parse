/**
 * @fileoverview A publisher page's abstracts: which sections are one, by title or by the
 * name of the box they are in; their parts; and the abstracts only the page's tags hold,
 * such as the one in the language the page is not shown in.
 * @module src/formats/html/abstracts
 */

import {
  childNodes,
  isElement,
  loadBoundedDocument,
  tagOf,
  textOfElement,
  truncatedNestingMessage,
} from '../../html/dom.js';
import type { Abstract, AbstractKind, Block, Section } from '../../model/document.js';
import { issueId } from '../../model/section-ids.js';
import { escapeInline } from '../../render/escape.js';
import { flowBlocks } from './blocks.js';
import { type HtmlContext, nameTokens } from './context.js';
import { inlineText } from './inline.js';
import {
  abstractTags,
  languageTag,
  type MetaTag,
  primaryLanguage,
  sameLanguage,
} from './metadata.js';
import type { RawSection } from './outline.js';
import { convert, namedBox, plainTitle, significant, sourceId } from './sections.js';

const ABSTRACT_TITLES: [RegExp, AbstractKind][] = [
  [/^(?:abstract|summary|structured abstract)$/i, 'main'],
  [
    /^(?:author summary|lay summary|plain[- ]language summary|significance(?: statement)?|executive summary|non-technical summary|in brief|editor'?s summary|synopsis)$/i,
    'plain-language',
  ],
  [/^graphical abstract$/i, 'graphical'],
  [/^(?:highlights|research highlights|key points|key findings)$/i, 'other'],
];

/**
 * The word journals print over an abstract in other languages, and the language when the
 * word is one language's alone: `Abstrakt` is Czech, Danish, German, Polish, or Slovak.
 */
const TITLES_ELSEWHERE: ReadonlyMap<string, string | undefined> = new Map([
  ['abstrak', 'id'],
  ['abstrakt', undefined],
  ['resum', 'ca'],
  ['resumen', 'es'],
  ['resumo', 'pt'],
  ['riassunto', 'it'],
  ['résumé', 'fr'],
  ['santrauka', 'lt'],
  ['streszczenie', 'pl'],
  ['tóm tắt', 'vi'],
  ['zusammenfassung', 'de'],
  ['özet', 'tr'],
  ['анотація', 'uk'],
  ['аннотация', 'ru'],
  ['摘要', 'zh'],
  ['초록', 'ko'],
]);

/** The kind of abstract an English title names. */
function abstractTitleKind(title: string): AbstractKind | undefined {
  return ABSTRACT_TITLES.find(([pattern]) => pattern.test(title))?.[1];
}

/** What kind of abstract a section is, or undefined: by its title, in whatever language, else by the box its heading opens. */
export function abstractKind(raw: RawSection, ctx: HtmlContext): AbstractKind | undefined {
  const title = plainTitle(raw);
  return (
    abstractTitleKind(title) ??
    (TITLES_ELSEWHERE.has(title.toLowerCase()) || namedBox(raw, ctx)?.kind === 'abstract'
      ? 'main'
      : undefined)
  );
}

/**
 * True for an abstract section whose title or box names an abstract and nothing else.
 * `Summary`, `Zusammenfassung`, and `Key points` also head sections at an article's end.
 */
export function namesAbstractAlone(raw: RawSection, ctx: HtmlContext): boolean {
  const title = plainTitle(raw).toLowerCase();
  return (
    title.endsWith('abstract') ||
    (TITLES_ELSEWHERE.has(title) && title !== 'zusammenfassung') ||
    namedBox(raw, ctx)?.kind === 'abstract'
  );
}

/**
 * An abstract ends with its own container when the heading opens one (`<div class=
 * "abstract"><h2>Abstract</h2>…</div>`): the article information a page sets after
 * that container, before the next heading, is not part of the abstract, and a lower
 * heading after it opens a section of the page's own (`after`), as the declarations a
 * bioRxiv or medRxiv landing page sets as `<h3>`s after the abstract's `<div>`.
 */
export function abstractScope(raw: RawSection): { after: RawSection[]; scope: RawSection } {
  const { container } = raw;
  if (!container) return { after: [], scope: raw };
  const inside = (sub: RawSection) => container.contains(sub.heading);
  return {
    after: raw.sections.filter((sub) => !inside(sub)),
    scope: {
      ...raw,
      nodes: raw.nodes.filter((node) => container.contains(node)),
      sections: raw.sections.filter(inside),
    },
  };
}

/** The abstract a section is, `number`th on the page, or undefined when it holds nothing. */
export function readAbstract(
  raw: RawSection,
  kind: AbstractKind,
  number: number,
  ctx: HtmlContext,
): Abstract | undefined {
  const sections = abstractSections(raw, number, ctx);
  if (sections.length === 0) return;
  const title = plainTitle(raw);
  return {
    kind,
    sections,
    ...(!/^abstract$/i.test(title) && { title: inlineText(raw.heading, ctx) || title }),
  };
}

const partId = (number: number, m: number) => `abstract-${number}-${m}`;

/**
 * The sections of the page's `number`th abstract, its parts at the top level as a JATS
 * abstract's `<sec>`s are: content ahead of the first part is an untitled part of its
 * own. A page that sets the parts without headings — sibling blocks each led by a bold
 * label, as Cambridge's `<div class="sec"><span class="bold">Background</span><p>…` — has
 * them read as parts. A part the page gives no ID is `abstract-<number>-<m>`, as in JATS.
 */
function abstractSections(raw: RawSection, number: number, ctx: HtmlContext): Section[] {
  const labelled = raw.sections.length === 0 ? labelledParts(raw.nodes, number, ctx) : undefined;
  if (labelled) return labelled;
  const parts: Section[] = [];
  const blocks = flowBlocks(raw.nodes, ctx).flatMap(asProse);
  if (blocks.length > 0) {
    const id = issueId(ctx.sectionIds, sourceId(raw), partId(number, 1));
    parts.push({ blocks, id, kind: 'body', sections: [] });
  }
  for (const sub of raw.sections) {
    const part = convert(sub, 'body', ctx, partId(number, parts.length + 1));
    if (part) parts.push(part);
  }
  return parts;
}

/** An abstract's block, a `<pre>` read as the paragraphs it sets: an abstract holds no code. */
function asProse(block: Block): Block[] {
  if (block.type !== 'code') return [block];
  return block.text
    .split(/\n[^\S\n]*\n/)
    .map((text) => text.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((text) => ({ text: escapeInline(text), type: 'paragraph' }));
}

/** A part's label: a short bold element opening `element`, with a paragraph after it. */
function partLabel(element: Element): Element | undefined {
  const [first, ...rest] = significant(childNodes(element));
  if (!first || !isElement(first)) return;
  const bold =
    tagOf(first) === 'b' ||
    tagOf(first) === 'strong' ||
    nameTokens(first.getAttribute('class')).includes('bold');
  const label = textOfElement(first);
  if (!bold || !label || label.length > 60) return;
  return rest.some((node) => isElement(node) && tagOf(node) === 'p') ? first : undefined;
}

/** The nodes the parts sit among, single wrappers (`div.abstract-content > div.abstract`) looked through. */
function partSiblings(nodes: Node[]): Node[] {
  const children = significant(nodes);
  const [only] = children;
  return children.length === 1 && only && isElement(only) && !partLabel(only)
    ? partSiblings(childNodes(only))
    : children;
}

/**
 * Sibling blocks each led by a bold label, as titled sections, the `m`th one's ID
 * {@link partId}'s unless it has its own; undefined unless there are two or more and
 * nothing else. Every sibling's label is checked before any part is read, since reading
 * one issues its ID and counts its warnings.
 */
function labelledParts(nodes: Node[], number: number, ctx: HtmlContext): Section[] | undefined {
  const siblings = partSiblings(nodes);
  const parts = siblings.filter(isElement).flatMap((element) => {
    const label = partLabel(element);
    return label ? [{ element, label }] : [];
  });
  if (parts.length < 2 || parts.length < siblings.length) return;
  return parts.map((part, index) => {
    const content = childNodes(part.element).filter((node) => node !== part.label);
    const title = inlineText(part.label, ctx).replace(/[:.]\s*$/, '');
    const ownId = part.element.getAttribute('id') ?? undefined;
    return {
      blocks: flowBlocks(content, ctx),
      id: issueId(ctx.sectionIds, ownId, partId(number, index + 1)),
      kind: 'body',
      sections: [],
      ...(title && { title }),
    };
  });
}

// ─── Abstracts in the page's tags ───────────────────────────────────────────

/** How much of an abstract's text two copies of it, one in the page and one in a tag, are matched by. */
const KEY_LENGTH = 60;

/** The first letters and digits of a text, past tags and an `Abstract` label: the same for two copies of it. */
function textKey(text: string): string {
  return text
    .replace(/<[^<>]*>/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .toLowerCase()
    .replace(/^abstract/, '')
    .slice(0, KEY_LENGTH);
}

/** The {@link textKey} of an abstract's first paragraph. */
function abstractKey({ sections }: Abstract): string {
  const block = sections[0]?.blocks[0];
  return block?.type === 'paragraph' ? textKey(block.text) : '';
}

/**
 * A document's abstracts, main first: the page's own, then those only its tags hold. A page
 * with none has the one its tags carry. One whose tags repeat its abstract and declare its
 * language, as Open Journal Systems' do, also has those they declare in other languages.
 */
export async function withTagAbstracts(
  page: Abstract[],
  tags: MetaTag[],
  ctx: HtmlContext,
): Promise<Abstract[]> {
  const articleLanguage = languageTag(tags);
  /** The languages the abstracts so far are in, each of a text the tags give in several. */
  const had = new Set<string>();
  const texts = tagTexts(tags, articleLanguage);
  const abstracts = page.map((abstract): Abstract => {
    const key = abstractKey(abstract);
    const text = texts.get(key);
    texts.delete(key);
    for (const language of text?.languages ?? []) had.add(language);
    return text?.language ? { ...abstract, language: text.language } : abstract;
  });
  if (abstracts.length > 0 && had.size === 0) return ranked(abstracts, articleLanguage);
  for (const { content, language, languages } of texts.values()) {
    // Beside another, a text in no declared language or in one had already is that one cut or reworded.
    if (abstracts.length > 0 && (!language || had.has(primaryLanguage(language)))) continue;
    const blocks = await tagBlocks(content, ctx);
    if (blocks.length === 0) continue;
    const id = issueId(ctx.sectionIds, undefined, partId(abstracts.length + 1, 1));
    const sections: Section[] = [{ blocks, id, kind: 'body', sections: [] }];
    abstracts.push({ kind: 'main', ...(language && { language }), sections });
    for (const each of languages) had.add(each);
    if (!language) had.add(primaryLanguage(articleLanguage ?? 'en'));
  }
  return ranked(abstracts, articleLanguage);
}

/** A text the page's tags give as an abstract. */
interface TagText {
  content: string;
  /** The tag of the language it is given in, the article's when that is one of several. */
  language: string | undefined;
  /** Every {@link primaryLanguage} it is given in. */
  languages: Set<string>;
}

/** The distinct texts the page's tags give as an abstract, by {@link textKey}, the best-named tag's first. */
function tagTexts(tags: MetaTag[], articleLanguage: string | undefined): Map<string, TagText> {
  const texts = new Map<string, TagText>();
  for (const { content, language } of abstractTags(tags)) {
    const key = textKey(content);
    if (!key) continue;
    const text = texts.get(key) ?? { content, language, languages: new Set() };
    texts.set(key, text);
    if (!language) continue;
    text.languages.add(primaryLanguage(language));
    if (!text.language || sameLanguage(language, articleLanguage)) text.language = language;
  }
  return texts;
}

/** An abstract's language: declared, or the one its title is in. */
function languageOf({ language, title }: Abstract): string | undefined {
  if (language) return primaryLanguage(language);
  if (title === undefined) return 'en';
  const name = title.toLowerCase();
  return TITLES_ELSEWHERE.has(name) || abstractTitleKind(name) !== 'main'
    ? TITLES_ELSEWHERE.get(name)
    : 'en';
}

/**
 * The abstracts with one main, first: of several, the one in the article's language, else the
 * page's first. Another in a language of its own is a translation.
 */
function ranked(abstracts: Abstract[], articleLanguage: string | undefined): Abstract[] {
  const candidates = abstracts.filter(({ kind }) => kind === 'main');
  const main =
    candidates.find((abstract) => sameLanguage(languageOf(abstract), articleLanguage)) ??
    candidates[0];
  if (!main) return abstracts;
  const language = languageOf(main);
  const others = abstracts
    .filter((abstract) => abstract !== main)
    .map((abstract): Abstract => {
      if (abstract.kind !== 'main') return abstract;
      const own = languageOf(abstract);
      return { ...abstract, kind: own && language && own !== language ? 'translated' : 'other' };
    });
  return [main, ...others];
}

/** Markup or an entity left in a tag's value: the value is HTML. A bare `<` or `&` in text is neither. */
const MARKUP =
  /<\/?(?:a|b|br|div|em|h[1-6]|i|li|ol|p|span|strong|sub|sup|u|ul)\b[^<>]*>|&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/i;

/** An `Abstract` label opening a tag's text: a paragraph of its own, in bold, or before a colon or stop. */
const LABEL = /^(?:(\*{1,2})abstract[.:]?\1[.:]?(?:\s+|$)|abstract(?:[.:]\s+|$))/i;

/** A tag's abstract as blocks. Copernicus and Highwire put HTML in the tag, with a heading or label of its own. */
async function tagBlocks(content: string, ctx: HtmlContext): Promise<Block[]> {
  let blocks: Block[] = [{ text: escapeInline(content), type: 'paragraph' }];
  if (MARKUP.test(content)) {
    const { document, droppedTags } = await loadBoundedDocument(`<body>${content}</body>`);
    if (droppedTags > 0) ctx.diag.warn('truncated-input', truncatedNestingMessage(droppedTags));
    blocks = flowBlocks(childNodes(document.querySelector('body') ?? document), ctx);
  }
  const [first, ...rest] = blocks;
  if (first?.type !== 'paragraph') return blocks;
  const text = first.text.replace(LABEL, '');
  return text ? [{ ...first, text }, ...rest] : rest;
}
