/**
 * @fileoverview What a page says an element is by the words of its classes and ID: its
 * reference list, its abstract, or a part of its record of the article. Themes and
 * platforms name those boxes in English whatever language the page's headings are in.
 * Read once per element and kept for the parse, so a box's name costs the same however
 * many sections it holds.
 * @module src/formats/html/box-names
 */

import { boxNames, type HtmlContext } from './context.js';
import { below, shortText } from './subtree.js';

/** What the names of an element say it is, by the last words of each. */
export interface NamedFor {
  abstract: boolean;
  /** A reference list. */
  list: boolean;
  /** A part of the page's record of the article: its authors, identifiers, license, files, or citation. */
  record: boolean;
  /** Named as a record's part is, by a word that names larger things too. */
  shortRecord: boolean;
}

/** Most words at the end of a name that say what a box is. */
const NAME_WORDS = 6;

/** A name for an abstract by its last word: `abstract`, `article-details-abstract`. */
const ABSTRACT_NAME = /(?:^| )abstract$/;

/**
 * A name for a reference list: `ref-list` (Highwire, F1000, Copernicus), `references`
 * (PLOS, OJS), `References` (Frontiers), `c-article-references` (Springer Nature),
 * `references-list` (Cambridge). It ends there, but for a number (`ref-list-1`):
 * `References__item` is a part of a list.
 */
const LIST_NAME = /(?:^| )(?:ref(?:erences?)? list|references|bibliography)(?: \d+)?$/;

/** A name that says a region has references or shows them, not that it is the list: `has-references`. */
const ABOUT_LIST = /(?:^| )(?:has|hide|in|jump|no|show|to|toggle|view|with|without) /;

/**
 * A name for a part of the page's record of the article, not of the article: Open Journal
 * Systems' `item authors`, `item galleys`, and `articlesBySameAuthorList`, its themes'
 * `article-details-license`, LIPIcs' `metadata cite-as`, bepress's `distribution_license`.
 */
const RECORD_NAME =
  /(?:^| )(?:authors?|author (?:bios?|details)|by (?:same author|similarity) list|citation|cite|cite as|copyright|doi|galleys|identifiers|keywords|licen[cs]e|record files)$/;

/** Names of a record's parts that name larger things too. */
const SHORT_RECORD_NAME = /(?:^| )(?:issue|published)$/;

/**
 * How many words the first heading in `element` has when they include every word of its ID,
 * else 0. Pandoc, Quarto, and Sphinx make a section's ID from its title
 * (`choosing-a-license`), so there it names the section, not what kind of box it is.
 */
function titleWords(element: Element, id: string[], ctx: HtmlContext): number {
  const { firstHeading } = below(element, ctx);
  const title = firstHeading && shortText(firstHeading, ctx);
  if (!title) return 0;
  const words = title
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const known = new Set(words);
  return id.every((word) => /^\d+$/.test(word) || known.has(word)) ? words.length : 0;
}

/**
 * What an element's classes and ID say it is. An ID made from the title of the section it
 * is on says nothing, unless it is the whole of the name it would be read as; over a title
 * that says more, `copyright` is no record's part either, since a page's record is dropped.
 */
export function namedFor(element: Element, ctx: HtmlContext): NamedFor {
  const known = ctx.subtrees.names.get(element);
  if (known) return known;
  const named: NamedFor = { abstract: false, list: false, record: false, shortRecord: false };
  const read = (words: string[], isId: boolean) => {
    const name = words.slice(-NAME_WORDS).join(' ');
    const count = (match: RegExpExecArray | null) => match?.[0].trim().split(' ').length;
    const abstract = count(ABSTRACT_NAME.exec(name));
    const list = count(LIST_NAME.exec(name));
    const record = count(RECORD_NAME.exec(name));
    named.shortRecord ||= SHORT_RECORD_NAME.test(name);
    if (!abstract && !list && !record) return;
    const title = isId ? titleWords(element, words, ctx) : 0;
    const isTitle = (matched: number) => title > 0 && words.length > matched;
    if (abstract && !isTitle(abstract)) named.abstract = true;
    if (list && !isTitle(list) && !ABOUT_LIST.test(words.join(' '))) named.list = true;
    if (record && title <= record) named.record = true;
  };
  for (const words of boxNames(element.classList)) read(words, false);
  for (const words of boxNames([element.getAttribute('id')])) read(words, true);
  ctx.subtrees.names.set(element, named);
  return named;
}
