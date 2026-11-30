/**
 * @fileoverview Body-text agreement: a candidate parse's running text measured
 * paragraph by paragraph against the reference (JATS) parse of the same work.
 *
 * Body text is the paragraphs of every section whose kind is `body`, in the body or the
 * back matter, with list items and the paragraphs inside quotes and boxes. Text compares
 * as word tokens: Markdown and math notation removed, NFKC-normalized, lowercased, each
 * a letter followed by letters or digits and at least two characters long, so numbering,
 * citation markers, punctuation, and single-letter variables do not count.
 *
 * Each reference paragraph is aligned to the candidate's paragraphs by shared word
 * trigrams and classed:
 * - `matched`: one candidate paragraph holds at least 90% of its trigrams, and at least
 *   90% of that paragraph's trigrams are its own
 * - `merged`: one candidate paragraph holds 90% of it, but carries other text as well (a
 *   neighbouring paragraph, a caption, a running header)
 * - `split`: 90% of it is found, spread over several candidate paragraphs
 * - `partial`: between half and 90% of it is found anywhere in the candidate's body
 * - `missing`: less than half
 *
 * Each candidate paragraph whose trigrams are less than half covered by the reference
 * body is `extra`, attributed to where its text does come from in the reference: the
 * abstract, front matter, captions and tables, the reference list, footnotes, other back
 * matter, or nowhere (page furniture, garbled text).
 *
 * Word level: multiset recall and precision of body words, and two tokenization
 * diagnostics — `brokenWords`, adjacent candidate tokens that join into a reference word
 * neither half is (an unrepaired hyphenation or a split glyph run), and `joinedWords`,
 * candidate tokens no reference word spells that two adjacent reference words do.
 * @module scripts/corpus/body-agreement
 */
import type { Block, ScholarlyDocument, Section } from '../../src/model/document.js';
import { stripInline } from '../../src/render/text.js';

export const PARAGRAPH_CLASSES = ['matched', 'merged', 'split', 'partial', 'missing'] as const;
export type ParagraphClass = (typeof PARAGRAPH_CLASSES)[number];

export const EXTRA_ORIGINS = [
  'abstract',
  'front matter',
  'captions and tables',
  'references',
  'footnotes',
  'back matter',
  'unknown',
] as const;
export type ExtraOrigin = (typeof EXTRA_ORIGINS)[number];

/** A paragraph's text, kept short for a report. */
export interface Sample {
  candidate?: string;
  reference?: string;
}

export interface BodyAgreement {
  brokenWords: number;
  /** Reference paragraphs by class. */
  classes: Record<ParagraphClass, number>;
  /** Candidate paragraphs that are not reference body text, by where their text comes from. */
  extra: Record<ExtraOrigin, number>;
  /** Words in the extra paragraphs. */
  extraWords: number;
  joinedWords: number;
  /** Candidate body paragraphs. */
  paragraphs: number;
  /** Reference body paragraphs. */
  referenceParagraphs: number;
  referenceWords: number;
  /** Up to {@link SAMPLES} examples of each paragraph class and extra origin other than `matched`. */
  samples: Partial<Record<ParagraphClass | `extra: ${ExtraOrigin}`, Sample[]>>;
  /** Share of reference body words the candidate's body has, counted with multiplicity. */
  wordPrecision: number;
  wordRecall: number;
  words: number;
}

const FULL = 0.9;
const HALF = 0.5;
const SAMPLES = 3;
const SAMPLE_CHARS = 240;

/** Inline math (`$…$`) and sub- or superscript groups (`_{…}`, `^{…}`): notation, which each format spells its own way. */
const NOTATION = /\$[^$]*\$|[_^]\{[^}]*\}/g;

function tokens(text: string): string[] {
  const words = stripInline(text)
    .replace(NOTATION, ' ')
    .normalize('NFKC')
    .toLowerCase()
    .match(/\p{L}[\p{L}\p{N}]*/gu);
  // A single letter is a variable or a list label more often than a word.
  return words?.filter((word) => word.length > 1) ?? [];
}

/** Word trigrams of a token run; a run shorter than three words is one shingle of itself. */
function shingles(words: string[]): Set<string> {
  if (words.length < 3) return new Set(words.length ? [words.join(' ')] : []);
  const out = new Set<string>();
  for (let i = 0; i + 2 < words.length; i++) out.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  return out;
}

/** The text of one block as paragraphs: a list item, quote, or box contributes its own. */
function blockParagraphs(block: Block, out: string[]): void {
  switch (block.type) {
    case 'paragraph':
      out.push(block.text);
      break;
    case 'list':
      for (const item of block.items) {
        const texts: string[] = [];
        for (const inner of item) blockParagraphs(inner, texts);
        if (texts.length) out.push(texts.join(' '));
      }
      break;
    case 'quote':
      for (const inner of block.blocks) blockParagraphs(inner, out);
      break;
    case 'box':
      for (const inner of block.blocks) blockParagraphs(inner, out);
      for (const section of block.sections) sectionParagraphs(section, out, () => true);
      break;
    default:
      break;
  }
}

function sectionParagraphs(
  section: Section,
  out: string[],
  include: (section: Section) => boolean,
): void {
  if (include(section)) for (const block of section.blocks) blockParagraphs(block, out);
  for (const sub of section.sections) sectionParagraphs(sub, out, include);
}

/** Body paragraphs: sections of kind `body`, wherever the parser placed them. */
function bodyParagraphs(document: ScholarlyDocument): string[] {
  const out: string[] = [];
  for (const section of [...document.body, ...document.back])
    sectionParagraphs(section, out, (s) => s.kind === 'body');
  return out.filter((text) => tokens(text).length > 0);
}

/** The reference's non-body text, by origin, as shingle sets for attributing extra paragraphs. */
function otherText(document: ScholarlyDocument): Map<Exclude<ExtraOrigin, 'unknown'>, Set<string>> {
  const collect = (texts: string[]) => {
    const out = new Set<string>();
    for (const text of texts) for (const shingle of shingles(tokens(text))) out.add(shingle);
    return out;
  };
  const abstract: string[] = [];
  for (const a of document.abstracts)
    for (const s of a.sections) sectionParagraphs(s, abstract, () => true);
  const { metadata } = document;
  const front = [
    metadata.title ?? '',
    metadata.subtitle ?? '',
    ...(metadata.authors ?? []).map((author) => author.name),
    ...(metadata.affiliations ?? []),
    ...(metadata.keywords ?? []),
  ];
  const floats: string[] = [];
  const visit = (blocks: Block[]) => {
    for (const block of blocks) {
      if (block.type === 'figure' || block.type === 'supplement') {
        floats.push(block.caption ?? '');
      } else if (block.type === 'table') {
        floats.push(block.caption ?? '', ...(block.footnotes ?? []));
        for (const row of block.rows) floats.push(row.join(' '));
      } else if (block.type === 'list') {
        for (const item of block.items) visit(item);
      } else if (block.type === 'quote' || block.type === 'box') {
        visit(block.blocks);
      }
    }
  };
  const visitSections = (sections: Section[]) => {
    for (const section of sections) {
      visit(section.blocks);
      visitSections(section.sections);
    }
  };
  visitSections([...document.body, ...document.back]);
  visit(document.floats);
  const back: string[] = [];
  for (const section of [...document.body, ...document.back])
    sectionParagraphs(section, back, (s) => s.kind !== 'body');
  return new Map([
    ['abstract', collect(abstract)],
    ['front matter', collect(front)],
    ['captions and tables', collect(floats)],
    ['references', collect(document.references.map((r) => r.text))],
    ['footnotes', collect(document.footnotes.map((f) => f.text))],
    ['back matter', collect(back)],
  ]);
}

function counts(words: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const word of words) out.set(word, (out.get(word) ?? 0) + 1);
  return out;
}

const clip = (text: string) => {
  const plain = stripInline(text).replace(/\s+/g, ' ').trim();
  return plain.length > SAMPLE_CHARS ? `${plain.slice(0, SAMPLE_CHARS)}…` : plain;
};

export function bodyAgreement(
  reference: ScholarlyDocument,
  candidate: ScholarlyDocument,
): BodyAgreement {
  const refParagraphs = bodyParagraphs(reference);
  const candParagraphs = bodyParagraphs(candidate);
  const refTokens = refParagraphs.map(tokens);
  const candTokens = candParagraphs.map(tokens);
  const refShingles = refTokens.map(shingles);
  const candShingles = candTokens.map(shingles);

  const index = new Map<string, number[]>();
  for (const [i, set] of candShingles.entries()) {
    for (const shingle of set) {
      const hits = index.get(shingle);
      if (hits) hits.push(i);
      else index.set(shingle, [i]);
    }
  }

  const samples: BodyAgreement['samples'] = {};
  const sample = (key: keyof BodyAgreement['samples'], value: Sample) => {
    const list = samples[key] ?? [];
    if (list.length < SAMPLES) samples[key] = [...list, value];
  };

  const classes = Object.fromEntries(PARAGRAPH_CLASSES.map((c) => [c, 0])) as Record<
    ParagraphClass,
    number
  >;
  for (const [i, set] of refShingles.entries()) {
    const shared = new Map<number, number>();
    let found = 0;
    for (const shingle of set) {
      const hits = index.get(shingle);
      if (!hits) continue;
      found++;
      for (const hit of hits) shared.set(hit, (shared.get(hit) ?? 0) + 1);
    }
    let best: number | undefined;
    for (const [hit, n] of shared)
      if (best === undefined || n > (shared.get(best) ?? 0)) best = hit;
    const bestShared = best === undefined ? 0 : (shared.get(best) ?? 0);
    const recall = set.size ? bestShared / set.size : 0;
    const precision = best === undefined ? 0 : bestShared / (candShingles[best]?.size || 1);
    const coverage = set.size ? found / set.size : 0;
    const cls: ParagraphClass =
      recall >= FULL
        ? precision >= FULL
          ? 'matched'
          : 'merged'
        : coverage >= FULL
          ? 'split'
          : coverage >= HALF
            ? 'partial'
            : 'missing';
    classes[cls]++;
    if (cls !== 'matched')
      sample(cls, {
        reference: clip(refParagraphs[i] ?? ''),
        ...(best !== undefined ? { candidate: clip(candParagraphs[best] ?? '') } : {}),
      });
  }

  const refAll = new Set(refShingles.flatMap((set) => [...set]));
  const others = otherText(reference);
  const extra = Object.fromEntries(EXTRA_ORIGINS.map((o) => [o, 0])) as Record<ExtraOrigin, number>;
  let extraWords = 0;
  for (const [i, set] of candShingles.entries()) {
    if (!set.size) continue;
    const covered = [...set].filter((shingle) => refAll.has(shingle)).length / set.size;
    if (covered >= HALF) continue;
    let origin: ExtraOrigin = 'unknown';
    let bestShare = 0;
    for (const [name, shingleSet] of others) {
      const share = [...set].filter((shingle) => shingleSet.has(shingle)).length / set.size;
      if (share > bestShare) [origin, bestShare] = [name, share];
    }
    if (bestShare < HALF) origin = 'unknown';
    extra[origin]++;
    extraWords += candTokens[i]?.length ?? 0;
    sample(`extra: ${origin}`, { candidate: clip(candParagraphs[i] ?? '') });
  }

  const refWords = refTokens.flat();
  const candWords = candTokens.flat();
  const refCounts = counts(refWords);
  const candCounts = counts(candWords);
  let common = 0;
  for (const [word, n] of candCounts) common += Math.min(n, refCounts.get(word) ?? 0);

  const refBigrams = new Set<string>();
  for (const words of refTokens)
    for (let i = 0; i + 1 < words.length; i++) refBigrams.add(`${words[i]}${words[i + 1]}`);
  let brokenWords = 0;
  let joinedWords = 0;
  for (const words of candTokens) {
    for (const [i, word] of words.entries()) {
      const next = words[i + 1];
      if (next && !(refCounts.has(word) && refCounts.has(next)) && refCounts.has(word + next))
        brokenWords++;
      if (!refCounts.has(word) && refBigrams.has(word)) joinedWords++;
    }
  }

  return {
    brokenWords,
    classes,
    extra,
    extraWords,
    joinedWords,
    paragraphs: candParagraphs.length,
    referenceParagraphs: refParagraphs.length,
    referenceWords: refWords.length,
    samples,
    wordPrecision: candWords.length ? common / candWords.length : 0,
    wordRecall: refWords.length ? common / refWords.length : 1,
    words: candWords.length,
  };
}
