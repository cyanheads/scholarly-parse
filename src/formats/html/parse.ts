/**
 * @fileoverview `parseHtml`: a publisher or preprint-server article page →
 * `ScholarlyDocument`. Front matter comes from the page's `citation_*` and Dublin Core
 * tags; the article container is the smallest page region holding nearly all of its
 * prose; headings inside it become the section tree. Structure is inferred from
 * presentation, so the result is `partial` quality.
 * @module src/formats/html/parse
 */

import {
  childNodes,
  isElement,
  loadBoundedDocument,
  textOfElement,
  truncatedNestingMessage,
} from '../../html/dom.js';
import { standInFailure } from '../../html/interstitial.js';
import { createDiagnostics } from '../../model/diagnostics.js';
import type { Abstract, Block, ScholarlyDocument, Section } from '../../model/document.js';
import { append } from '../../model/extremes.js';
import { decodeText, exceedsBudget } from '../../model/input.js';
import {
  failed,
  guardAsync,
  type ParseOptions,
  type ParseResult,
  parsed,
} from '../../model/result.js';
import { issueId } from '../../model/section-ids.js';
import { kindFromTitle } from '../../model/section-kinds.js';
import { createGridBudget } from '../../model/table-grid.js';
import { collapseInline } from '../../render/inline.js';
import {
  abstractKind,
  abstractScope,
  namesAbstractAlone,
  readAbstract,
  withTagAbstracts,
} from './abstracts.js';
import { flowBlocks, isLinkList } from './blocks.js';
import { createSubtreeFacts, type HtmlContext, isFurniture, nameTokens } from './context.js';
import { inlineMarkdown, inlineText } from './inline.js';
import {
  extractMetadata,
  isCoverPage,
  metaReferences,
  readMetaTags,
  titleTag,
} from './metadata.js';
import {
  buildOutline,
  contentRoot,
  findTitleHeading,
  type Outline,
  type RawSection,
} from './outline.js';
import {
  extractReferences,
  isReferenceBox,
  longestList,
  type ReferenceList,
} from './references.js';
import { convert, namedBox, plainTitle, significant } from './sections.js';
import { BELOW, below } from './subtree.js';

/** Options for {@link parseHtml}. */
export interface HtmlOptions extends ParseOptions {
  /** The page's URL, so relative image and link targets resolve. */
  baseUrl?: string;
}

const DEFAULT_MAX_INPUT_BYTES = 32 * 1024 * 1024;

/** Parse a publisher article page. Requires the optional `linkedom` peer. */
export function parseHtml(
  input: string | Uint8Array,
  options: HtmlOptions = {},
): Promise<ParseResult> {
  return guardAsync(() => readHtml(input, options));
}

async function readHtml(input: string | Uint8Array, options: HtmlOptions): Promise<ParseResult> {
  const maxBytes = options.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES;
  if (exceedsBudget(input, maxBytes))
    return failed('too-large', `Input exceeds the ${maxBytes}-byte budget`);
  const source = decodeText(input);
  if (!/<(?:html|body|head|meta|div|p|article)[\s>]/i.test(source)) {
    return failed('wrong-format', 'Not an HTML page: no html, head, or body markup');
  }
  const standIn = standInFailure(source);
  if (standIn) return failed(standIn.reason, standIn.message);

  const { document, droppedTags } = await loadBoundedDocument(source);
  const ctx: HtmlContext = {
    baseUrl: options.baseUrl,
    diag: createDiagnostics(),
    elementIds: new Set(
      Array.from(
        document.querySelectorAll('[id]'),
        (element) => element.getAttribute('id') ?? '',
      ).filter(Boolean),
    ),
    footnotes: [],
    gridBudget: createGridBudget(),
    sectionIds: new Set(),
    subtrees: createSubtreeFacts(),
  };
  if (droppedTags > 0) ctx.diag.warn('truncated-input', truncatedNestingMessage(droppedTags));
  const tags = readMetaTags(document);
  const root = contentRoot(document);
  const titleHeading = root ? findTitleHeading(root, titleTag(tags), ctx) : undefined;
  const metadata = extractMetadata(
    document,
    tags,
    titleHeading ? inlineText(titleHeading, ctx) : undefined,
  );

  const outline = root
    ? buildOutline(root, titleHeading, ctx)
    : { beforeTitle: 0, lead: [], leadLists: [], sections: [] };
  const page = classify(outline, titleHeading !== undefined, ctx);
  const { back, references } = page;
  const body = isCoverPage(tags) ? [] : page.body;
  const abstracts = await withTagAbstracts(page.abstracts, tags, ctx);
  const finalReferences = references.length > 0 ? references : metaReferences(tags);

  if (!metadata.title && abstracts.length === 0 && body.length === 0) {
    return failed('empty', 'The page carries no title, abstract, or article text');
  }
  if (!metadata.title) ctx.diag.warn('no-title', 'The page names no title');
  if (abstracts.length === 0) ctx.diag.warn('no-abstract', 'The page has no abstract');
  if (body.length === 0) {
    ctx.diag.warn(
      'no-body',
      abstracts.length > 0
        ? 'The page has an abstract but no article text: a landing page'
        : 'The page has no article text',
    );
  }
  ctx.diag.warn('structure-inferred', 'Sections were inferred from the page headings');

  const result: ScholarlyDocument = {
    abstracts,
    back,
    body,
    diagnostics: ctx.diag.finish('partial'),
    floats: [],
    footnotes: ctx.footnotes,
    format: 'html',
    metadata,
    references: finalReferences,
  };
  return parsed(result);
}

// ─── Classification ─────────────────────────────────────────────────────────

const REFERENCES_TITLE =
  /^(?:(?:(?:online )?methods?|additional|supplement(?:ary|al)|supporting(?: information)?|extended data) references?|references?(?: and notes| cited)?|bibliography|literature cited|works cited|reference list|cited literature|notes and references)$/i;

/** Titles over lists of works the article does not cite, whatever their box is named. */
const UNCITED_TITLE =
  /^(?:(?:similar|related|recommended)(?: \S.*)?|citations?|cited by.*|you may also.*)$/i;

/** The box a section's heading opens, when the page marks it as a reference list. */
function referenceBox(raw: RawSection, ctx: HtmlContext): Element | undefined {
  const box = raw.container;
  return box && !UNCITED_TITLE.test(plainTitle(raw)) && isReferenceBox(box, ctx) ? box : undefined;
}

/**
 * True for a section that is a reference list: by its title, by the box its heading opens,
 * or, whatever language its title is in, by holding nothing but marked lists.
 */
function isReferenceSection(raw: RawSection, ctx: HtmlContext): boolean {
  if (REFERENCES_TITLE.test(plainTitle(raw)) || referenceBox(raw, ctx)) return true;
  return (
    raw.lists.length > 0 &&
    !UNCITED_TITLE.test(plainTitle(raw)) &&
    raw.sections.length === 0 &&
    significant(raw.nodes).length === 0
  );
}

const markedList = (list: Element): ReferenceList => ({ marked: true, nodes: [list] });

/**
 * A reference section's lists, in page order: the ones the page marks, else its own
 * content, then each list under a lower heading of its own. In a marked box every lower
 * heading (`Primary sources`) is over a list; elsewhere one with no reference title can be
 * a page tool, so its content is only searched along with the section's.
 */
function referenceLists(raw: RawSection, ctx: HtmlContext): ReferenceList[] {
  const box = referenceBox(raw, ctx);
  const further: RawSection[] = [];
  const own: RawSection = { ...raw, sections: [] };
  for (const sub of raw.sections)
    (isReferenceSection(sub, ctx) || box?.contains(sub.heading) ? further : own.sections).push(sub);
  const nodes = box ? raw.nodes.filter((node) => box.contains(node)) : allNodes(own);
  // Beside a list the page marks by itself, only a marked box's other lists hold entries.
  const holdsMore = raw.lists.length === 0 || (box && longestList(nodes, ctx));
  return [
    ...(holdsMore ? [{ marked: box !== undefined, nodes }] : []),
    ...raw.lists.map(markedList),
    ...further.flatMap((sub) => referenceLists(sub, ctx)),
  ];
}

/** What a section inside a body section sets after its reference list, which goes on with the text around it. */
function afterList(raw: RawSection, ctx: HtmlContext): Node[] {
  const box = referenceBox(raw, ctx);
  if (box) return raw.nodes.filter((node) => !box.contains(node));
  if (raw.lists.length > 0) return raw.nodes;
  const list = longestList(raw.nodes, ctx);
  return list ? raw.nodes.slice(raw.nodes.findIndex((node) => node.contains(list)) + 1) : [];
}

/**
 * A section without the reference lists set inside it, each appended to `lists` in page
 * order. A lower heading titled as a reference list is one only over a list. Text after a
 * list stays where the page reads it: at the end of the section or subsection before it.
 */
function withoutLists(raw: RawSection, lists: ReferenceList[], ctx: HtmlContext): RawSection {
  const uncited = UNCITED_TITLE.test(plainTitle(raw));
  const nodes = uncited ? [...raw.nodes, ...raw.lists] : [...raw.nodes];
  const isInside = (list: Element) => raw.container?.contains(list) ?? true;
  if (!uncited) append(lists, raw.lists.filter(isInside).map(markedList));
  const sections: RawSection[] = [];
  for (const sub of raw.sections) {
    const box = referenceBox(sub, ctx);
    if (
      !isReferenceSection(sub, ctx) ||
      !(box || sub.lists.length > 0 || longestList(sub.nodes, ctx))
    ) {
      sections.push(withoutLists(sub, lists, ctx));
      continue;
    }
    const isList = (s: RawSection) => isReferenceSection(s, ctx) || box?.contains(s.heading);
    append(lists, referenceLists({ ...sub, sections: sub.sections.filter(isList) }, ctx));
    append(sections.at(-1)?.nodes ?? nodes, afterList(sub, ctx));
    for (const kept of sub.sections)
      if (!isList(kept)) sections.push(withoutLists(kept, lists, ctx));
  }
  // A list outside the section's box comes after everything in it.
  if (!uncited) append(lists, raw.lists.filter((list) => !isInside(list)).map(markedList));
  return { ...raw, lists: [], nodes, sections };
}

/** The marked lists met in a section or its subsections but set outside `box`, the one the section's heading opens: they follow the section. */
function listsOutside(raw: RawSection, box = raw.container): Element[] {
  if (UNCITED_TITLE.test(plainTitle(raw))) return [];
  return [
    ...raw.lists.filter((list) => !box?.contains(list)),
    ...raw.sections.flatMap((sub) => listsOutside(sub, box)),
  ];
}

/**
 * True when a section's `box` is set beside `list`, the reference list's, and shares a
 * class with it. A manuscript can print its methods and figure legends after the
 * references, each in a section box like the list's (Highwire's `section`); a summary
 * card, recommendations, and page tools are boxes of another kind.
 */
function isBoxBeside(box: Element | undefined, list: Element | undefined): boolean {
  if (!box || !list || box === list || box.parentElement !== list.parentElement) return false;
  return Array.from(box.classList).some((name) => list.classList.contains(name));
}

/** Page furniture that arrives with a heading of its own. */
const FURNITURE_TITLE =
  /^(?:ask a research question|information|article details|similar (?:content|articles).*|related (?:articles|content|research)|recommended(?: articles)?|comments?|explore related subjects|about this article|rights and permissions|cite this article|article metrics|metrics|share(?: this article)?|author information|authors? and affiliations|associated data|download references|outline|keywords?|subjects?|article (?:information|info)|citations?|cited by|further reading|you may also (?:like|be interested in)|metadata|bibtex)$/i;

/** Titles of a page tool listing the article's figures and tables, or, in a box beside the reference list, of a manuscript's own section of them. */
const FLOATS_TITLE = /^(?:figures?|tables?|figures and tables)$/i;

/** A section of page furniture. */
interface Furniture {
  /** The box it fills. */
  box: Element | undefined;
  /** The box is named for a part of the page's record of the article. */
  isRecord: boolean;
}

/**
 * A section as page furniture, or undefined for one that is not: by its title, or by a box
 * named for a part of the page's record when the title names nothing the article has.
 */
function furniture(raw: RawSection, ctx: HtmlContext): Furniture | undefined {
  const title = plainTitle(raw);
  const named = namedBox(raw, ctx);
  const record = named?.kind === 'record' ? named.box : undefined;
  if (FURNITURE_TITLE.test(title) || FLOATS_TITLE.test(title))
    return { box: record ?? raw.container, isRecord: record !== undefined };
  if (!record || kindFromTitle(title) || abstractKind(raw, ctx) || isReferenceSection(raw, ctx))
    return;
  return { box: record, isRecord: true };
}

/** What a section sets after `box`, the one its furniture fills, link lists left out. */
function afterBox(raw: RawSection, box: Element, ctx: HtmlContext): Node[] {
  return raw.nodes.filter(
    (node) => !box.contains(node) && !(isElement(node) && isLinkList(node, ctx)),
  );
}

/**
 * A section, or one of page furniture and the sections under lower headings outside its box:
 * a theme sets a hidden `<h2>Authors</h2>` over a list of names, then the abstract's `<h3>`
 * in a box of its own. Article text after the box keeps them, as subsections of its own.
 */
function parted(raw: RawSection, ctx: HtmlContext): RawSection[] {
  const box = furniture(raw, ctx)?.box;
  if (!box || holdsProse(afterBox(raw, box, ctx), ctx)) return [raw];
  const inside = (sub: RawSection) => box.contains(sub.heading);
  return [
    { ...raw, sections: raw.sections.filter(inside) },
    ...raw.sections.filter((sub) => !inside(sub)).flatMap((sub) => parted(sub, ctx)),
  ];
}

interface Classified {
  abstracts: Abstract[];
  back: Section[];
  body: Section[];
  references: ReturnType<typeof extractReferences>;
}

/**
 * Sort the outline's top-level sections: abstracts ahead of the body, the reference
 * lists, back matter by title, and furniture dropped. After the last reference list set
 * outside a section only back matter and the sections set beside that list are kept;
 * publishers put recommendations, comments, and licensing boxes there.
 */
function classify(outline: Outline, hasTitleHeading: boolean, ctx: HtmlContext): Classified {
  const result: Classified = { abstracts: [], back: [], body: [], references: [] };
  const queue = outline.sections.slice(outline.beforeTitle).flatMap((raw) => parted(raw, ctx));
  const hasAbstractHeading = opensWithAbstract(queue, ctx);

  // Content ahead of the first heading is the article's byline and dates when the page has a title heading or an abstract.
  let lead: Block[] = [];
  if (!hasTitleHeading && !hasAbstractHeading) {
    lead = flowBlocks(outline.lead, ctx);
  } else if (!hasAbstractHeading && !namesAbstract(outline.lead)) {
    // With a title and no abstract, the run after the byline can open the article: kept from its first prose paragraph.
    const kept = outline.lead.filter((node) => !(isElement(node) && isLinkList(node, ctx)));
    lead = fromProse(flowBlocks(kept, ctx));
  }
  if (lead.length > 0) {
    const id = issueId(ctx.sectionIds, undefined, 's0');
    result.body.push({ blocks: lead, id, kind: 'body', sections: [] });
  }

  let seenAbstract = false;
  let seenBody = false;
  // OpenEdition sets the work a review is of, marked as a reference list, ahead of the review's text.
  let listBox = outline.leadLists.at(-1);
  const lists: ReferenceList[] = outline.leadLists.map(markedList);
  const endsInList = (raw: RawSection) =>
    isReferenceSection(raw, ctx) || listsOutside(raw).length > 0;
  /** Sections still to come that are a top-level reference list or are followed by one. */
  let listsToCome = queue.filter(endsInList).length;
  let seenList = lists.length > 0;
  /** The only lists so far are ahead of the article's text, so prose is not past its end. */
  let onlyLeadLists = seenList;
  let notes = 0;
  for (let at = 0; at < queue.length; at++) {
    const raw = queue[at] as RawSection;
    const title = plainTitle(raw);
    const afterReferences =
      seenList && listsToCome === 0 && !(onlyLeadLists && holdsProse(allNodes(raw), ctx));
    const besideList = isBoxBeside(raw.container, listBox);
    const listed = isReferenceSection(raw, ctx);
    const outside = listsOutside(raw);
    if (listed || outside.length > 0) listsToCome--;
    const filled = furniture(raw, ctx);
    // Past the article's first text, a section is an abstract only when it is named one: a translation set at the end.
    const abstract =
      filled || (seenBody && !namesAbstractAlone(raw, ctx)) ? undefined : abstractKind(raw, ctx);
    // With an abstract heading on the page, headings ahead of it belong to the byline (author names, article type).
    if (hasAbstractHeading && !seenAbstract && !abstract) continue;
    if (listed || outside.length > 0) {
      seenList = true;
      onlyLeadLists = false;
    }
    if (listed) {
      listBox = raw.container ?? raw.lists[0];
      append(lists, referenceLists(raw, ctx));
      continue;
    }
    if (outside.length > 0) listBox = outside.at(-1);
    // SciELO sets the article's notes after its list, each under a heading that is its number. A count of views is not the next one.
    if (afterReferences && !filled && title === String(notes + 1)) {
      notes++;
      const text = collapseInline(
        allNodes(raw)
          .map((node) => inlineMarkdown([node], ctx))
          .join(' '),
      );
      if (text) ctx.footnotes.push({ label: title, text });
      continue;
    }
    const kind = kindFromTitle(title);
    const isTool = filled && !(besideList && FLOATS_TITLE.test(title));
    if (isTool || (afterReferences && !kind && !besideList)) {
      append(lists, outside.map(markedList));
      // Furniture with a box of its own: what follows the box, before the next heading, is article text; among the parts of a page's record, only from prose on.
      const box = filled?.box;
      if (box && !afterReferences) {
        const following = flowBlocks(afterBox(raw, box, ctx), ctx);
        const blocks = filled.isRecord ? fromProse(following) : following;
        const sections = raw.sections
          .filter((sub) => !box.contains(sub.heading))
          .map((sub) => convert(withoutLists(sub, lists, ctx), 'body', ctx))
          .filter((sub) => sub !== undefined);
        if (blocks.length > 0 || sections.length > 0) {
          const id = issueId(ctx.sectionIds, undefined, `s${ctx.sectionIds.size + 1}`);
          result.body.push({ blocks, id, kind: 'body', sections });
          seenBody = true;
        }
      }
      continue;
    }
    if (abstract) {
      seenAbstract = true;
      const { after, scope } = abstractScope(raw);
      const number = result.abstracts.length + 1;
      const read = readAbstract(withoutLists(scope, lists, ctx), abstract, number, ctx);
      if (read) result.abstracts.push(read);
      listsToCome += after.filter(endsInList).length;
      queue.splice(at + 1, 0, ...after);
      continue;
    }
    const section = convert(withoutLists(raw, lists, ctx), kind ?? 'body', ctx);
    if (!section) continue;
    if (kind) {
      result.back.push(section);
    } else {
      result.body.push(section);
      seenBody = true;
    }
  }
  result.references = extractReferences(lists, ctx);
  return result;
}

/**
 * True when the page has an abstract heading, with only the byline's headings ahead of it.
 * One past a section of prose heads the article's end instead: a `Summary`, or a translation.
 */
function opensWithAbstract(sections: RawSection[], ctx: HtmlContext): boolean {
  const at = sections.findIndex((raw) => !furniture(raw, ctx) && abstractKind(raw, ctx));
  return (
    at !== -1 &&
    !sections.slice(0, at).some((raw) => !furniture(raw, ctx) && holdsProse(raw.nodes, ctx))
  );
}

/** True when an element among `nodes`, or inside one, with no block of its own is worded as article prose. */
function holdsProse(nodes: Node[], ctx: HtmlContext): boolean {
  return nodes.some((node) => {
    if (!isElement(node) || isFurniture(node)) return false;
    return below(node, ctx).kinds & BELOW.block
      ? holdsProse(childNodes(node), ctx)
      : isWordedAsProse(textOfElement(node));
  });
}

/** A run of blocks from its first paragraph of article prose on, past any byline; empty when it has none. */
function fromProse(blocks: Block[]): Block[] {
  const start = blocks.findIndex((block) => block.type === 'paragraph' && readsAsProse(block.text));
  return start === -1 ? [] : blocks.slice(start);
}

/** True when an element among `nodes`, or one inside them, has `abstract` as a class or ID token. One pass. */
function namesAbstract(nodes: Node[]): boolean {
  const named = (element: Element) =>
    nameTokens(element.getAttribute('class')).includes('abstract') ||
    nameTokens(element.getAttribute('id')).includes('abstract');
  return nodes.some(
    (node) =>
      isElement(node) &&
      (named(node) || Array.from(node.querySelectorAll('[class], [id]')).some(named)),
  );
}

/** Labels that open a front-matter statement, not article prose. */
const FRONT_MATTER_LABEL =
  /^(?:©|(?:copyright|citation|received|accepted|published|editor|funding|competing interests|licen[cs]e|keywords|correspondence)(?!\p{L}))/iu;

/**
 * True for a paragraph's inline Markdown that reads as article prose: worded as prose, with
 * a sentence's stop at the end, citation markers, brackets, and quotes after it set aside.
 */
function readsAsProse(markdown: string): boolean {
  return isWordedAsProse(markdown) && /[.?!:]/.test(markdown.charAt(sentenceEnd(markdown) - 1));
}

/**
 * True for text that is no byline, affiliation, or front-matter statement: 20 or more
 * words, fewer than half of them capitalized, and no front-matter label opening it.
 */
function isWordedAsProse(text: string): boolean {
  const words = text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
  if (words.length < 20) return false;
  const capitalized = words.filter((word) => /^[^\p{L}\p{N}]*\p{Lu}/u.test(word)).length;
  return (
    capitalized * 2 < words.length && !FRONT_MATTER_LABEL.test(text.replace(/^[\s*_\\[(]+/, ''))
  );
}

/** Closing marks that can follow a sentence's stop: brackets, quotes, emphasis, and spaces. */
const AFTER_STOP = /[\s)\]"'”’»*_]/;

/** Longest citation marker set aside at a paragraph's end: `[12,13]`, `^{a}`. */
const MAX_MARKER = 32;

/**
 * Where a paragraph's sentence ends: before the citation markers (`[12]`, `^{3}`, `^a`)
 * and closing marks after its stop. Each step looks back a bounded distance, so the
 * scan is linear in what it sets aside.
 */
function sentenceEnd(text: string): number {
  let end = text.length;
  while (end > 0) {
    const char = text.charAt(end - 1);
    const open = char === ']' ? '[' : char === '}' ? '^{' : undefined;
    const window = Math.max(0, end - MAX_MARKER);
    const at = open ? text.slice(window, end - 1).lastIndexOf(open) : -1;
    if (open && at !== -1) end = window + at;
    else if (text.charAt(end - 2) === '^' && /[\p{L}\p{N}*]/u.test(char)) end -= 2;
    else if (AFTER_STOP.test(char)) end--;
    else break;
  }
  return end;
}

/** Every node of a raw section, its subsections' headings and content included. */
function allNodes(raw: RawSection): Node[] {
  return [...raw.nodes, ...raw.sections.flatMap((sub) => [sub.heading, ...allNodes(sub)])];
}
