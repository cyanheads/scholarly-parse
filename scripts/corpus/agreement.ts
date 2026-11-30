#!/usr/bin/env bun
/**
 * @fileoverview Cross-format agreement. Each work's JATS parse is the reference, and
 * every other format's parse of the same work is measured against it:
 *
 * - titles: share of the reference's section titles the format also has (recall), and
 *   share of the format's titles the reference has (precision); titles compare with
 *   numbering, case, and punctuation removed
 * - abstract: word overlap of the main abstracts (shared distinct words over all
 *   distinct words in either)
 * - references, tables, figures: the format's count, then the reference's
 * - body: body text compared paragraph by paragraph (`body-agreement.ts`): the share of
 *   the reference's body paragraphs the format reproduces as one paragraph, and the
 *   recall and precision of body words
 *
 * Two inputs:
 * - the rosetta set (default): works the corpus stores in several formats (fixtures
 *   tagged `rosetta`, grouped by DOI)
 * - `--set tuning|heldout`: the PMC PDF set (`corpus/sets/pmc-pdf.json`), each
 *   article's PDF against its JATS, from the files `pmc-set.ts fetch` cached. Reports
 *   the set's means, the paragraph classes and extra-paragraph origins in total, the
 *   body score by layout and by publisher, and one row per article. `--json <file>`
 *   also writes every article's measures with sample paragraphs for each class.
 *
 * Read-only; prints a Markdown report. Measures, not a gate: the bar a format must meet
 * is set from what these numbers show.
 *
 * ```sh
 * bun run corpus:agreement [--set tuning|heldout] [--json <file>]
 * ```
 * @module scripts/corpus/agreement
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { parseJats } from '../../src/formats/jats/index.js';
import { parsePdf } from '../../src/formats/pdf/index.js';
import type { Block, ScholarlyDocument, Section } from '../../src/model/document.js';
import { splitSectionNumber } from '../../src/model/section-kinds.js';
import { stripInline } from '../../src/render/text.js';
import { type CorpusFormat, fixtureMetaSchema, listFixtures } from '../../tests/corpus/fixtures.js';
import { PARSERS } from '../../tests/corpus/parsers.js';
import { countBlocks } from '../../tests/corpus/walk.js';
import {
  type BodyAgreement,
  bodyAgreement,
  EXTRA_ORIGINS,
  PARAGRAPH_CLASSES,
} from './body-agreement.js';
import { cachedPaths, readManifest, type SetEntry } from './pmc-set.js';

/** Formats in report order; JATS first, as the reference. */
const ORDER: CorpusFormat[] = ['jats', 'latexml', 'tei', 'html', 'pdf'];

interface Parsed {
  document: ScholarlyDocument;
  fixture: string;
  format: CorpusFormat;
}

/** A title reduced for comparison: no numbering, case, punctuation, or extra spaces. */
function normalizeTitle(title: string): string {
  return stripInline(splitSectionNumber(title, undefined).title ?? title)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function titles(document: ScholarlyDocument): Set<string> {
  const out = new Set<string>();
  const visit = (sections: Section[]) => {
    for (const section of sections) {
      const title = section.title && normalizeTitle(section.title);
      if (title) out.add(title);
      visit(section.sections);
    }
  };
  visit([...document.body, ...document.back]);
  return out;
}

/** Distinct words of the main abstract, or of the first one when none is marked main. */
function abstractWords(document: ScholarlyDocument): Set<string> {
  const abstract = document.abstracts.find((a) => a.kind === 'main') ?? document.abstracts[0];
  const text: string[] = [];
  const visitBlocks = (blocks: Block[]) => {
    for (const block of blocks) if (block.type === 'paragraph') text.push(block.text);
  };
  const visit = (sections: Section[]) => {
    for (const section of sections) {
      visitBlocks(section.blocks);
      visit(section.sections);
    }
  };
  visit(abstract?.sections ?? []);
  return new Set(
    stripInline(text.join(' '))
      .toLowerCase()
      .match(/\p{L}[\p{L}\p{N}'-]*/gu) ?? [],
  );
}

function overlap(a: Set<string>, b: Set<string>): number {
  const shared = [...a].filter((word) => b.has(word)).length;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 1 : shared / union;
}

const percent = (value: number) => `${Math.round(value * 100)}%`;
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

/** Everything measured for one candidate parse against its reference. */
interface Measures {
  abstract: number;
  body: BodyAgreement;
  figures: [number, number];
  precision: number;
  recall: number;
  references: [number, number];
  tables: [number, number];
}

/** Candidate body paragraphs that are not reference body text, over every origin. */
const extraCount = (body: BodyAgreement) => Object.values(body.extra).reduce((a, b) => a + b, 0);

/** Share of reference body paragraphs reproduced as exactly one candidate paragraph. */
const bodyScore = (body: BodyAgreement) =>
  body.referenceParagraphs ? body.classes.matched / body.referenceParagraphs : 1;

function measure(reference: ScholarlyDocument, document: ScholarlyDocument): Measures {
  const refTitles = titles(reference);
  const found = titles(document);
  const shared = [...refTitles].filter((title) => found.has(title)).length;
  const ratio = (type: Block['type']): [number, number] => [
    countBlocks(document, type),
    countBlocks(reference, type),
  ];
  return {
    abstract: overlap(abstractWords(reference), abstractWords(document)),
    body: bodyAgreement(reference, document),
    figures: ratio('figure'),
    precision: found.size === 0 ? 0 : shared / found.size,
    recall: refTitles.size === 0 ? 1 : shared / refTitles.size,
    references: [document.references.length, reference.references.length],
    tables: ratio('table'),
  };
}

const pair = ([a, b]: [number, number]) => `${a} / ${b}`;

// ── Rosetta set ─────────────────────────────────────────────────────────────

async function parseFixture(fixture: ReturnType<typeof listFixtures>[number]): Promise<Parsed> {
  const parse = PARSERS[fixture.format];
  if (!parse) throw new Error(`no parser for ${fixture.format} (${fixture.name})`);
  const { url } = fixtureMetaSchema.parse(fixture.meta);
  const result = await parse(new Uint8Array(readFileSync(fixture.sourcePath)), url);
  if (!result.ok)
    throw new Error(`${fixture.name}: ${result.error.reason}: ${result.error.message}`);
  return { document: result.document, fixture: fixture.name, format: fixture.format };
}

async function rosetta(): Promise<string[]> {
  const works = new Map<string, Parsed[]>();
  for (const fixture of listFixtures()) {
    const meta = fixtureMetaSchema.parse(fixture.meta);
    const doi = meta.identifiers.doi?.toLowerCase();
    if (!doi || !meta.features.includes('rosetta')) continue;
    works.set(doi, [...(works.get(doi) ?? []), await parseFixture(fixture)]);
  }

  const lines = [
    '# Cross-format agreement',
    '',
    'Each format measured against the same work parsed from JATS. Titles: recall / precision of section titles. Abstract: word overlap. References, tables, figures: this format / JATS. Body: share of JATS body paragraphs reproduced as one paragraph; body words: recall / precision.',
  ];
  const byFormat = new Map<CorpusFormat, Measures[]>();

  for (const [doi, parsed] of [...works].sort(([a], [b]) => a.localeCompare(b))) {
    const reference = parsed.find((p) => p.format === 'jats');
    if (!reference) {
      console.error(`agreement: ${doi} has no JATS fixture to measure against; skipped`);
      continue;
    }
    lines.push(
      '',
      `## ${doi}`,
      '',
      '| Format | Fixture | Titles | Abstract | References | Tables | Figures | Body | Body words |',
      '|:---|:---|:---|---:|:---|:---|:---|---:|:---|',
    );
    const others = parsed
      .filter((p) => p !== reference)
      .sort((a, b) => ORDER.indexOf(a.format) - ORDER.indexOf(b.format));
    for (const { document, fixture, format } of others) {
      const m = measure(reference.document, document);
      byFormat.set(format, [...(byFormat.get(format) ?? []), m]);
      lines.push(
        `| ${format} | ${fixture} | ${percent(m.recall)} / ${percent(m.precision)} | ${percent(m.abstract)} | ${pair(m.references)} | ${pair(m.tables)} | ${pair(m.figures)} | ${percent(bodyScore(m.body))} | ${percent(m.body.wordRecall)} / ${percent(m.body.wordPrecision)} |`,
      );
    }
  }

  lines.push(
    '',
    '## By format',
    '',
    'Means over the works above.',
    '',
    '| Format | Works | Title recall | Title precision | Abstract overlap | Body paragraphs | Body word recall | Body word precision |',
    '|:---|---:|---:|---:|---:|---:|---:|---:|',
  );
  for (const format of ORDER) {
    const stats = byFormat.get(format);
    if (!stats) continue;
    const avg = (pick: (m: Measures) => number) => percent(mean(stats.map(pick)));
    lines.push(
      `| ${format} | ${stats.length} | ${avg((m) => m.recall)} | ${avg((m) => m.precision)} | ${avg((m) => m.abstract)} | ${avg((m) => bodyScore(m.body))} | ${avg((m) => m.body.wordRecall)} | ${avg((m) => m.body.wordPrecision)} |`,
    );
  }
  return lines;
}

// ── PMC PDF set ─────────────────────────────────────────────────────────────

interface ArticleResult {
  entry: SetEntry;
  /** Why the PDF parse produced nothing to measure. */
  failure?: string;
  measures?: Measures;
}

async function measureArticle(entry: SetEntry): Promise<ArticleResult> {
  const paths = cachedPaths(entry);
  if (!existsSync(paths.pdf) || !existsSync(paths.xml))
    throw new Error(
      `${entry.pmcid} is not cached; run: bun run scripts/corpus/pmc-set.ts fetch --split ${entry.split}`,
    );
  const jats = parseJats(new Uint8Array(readFileSync(paths.xml)));
  if (!jats.ok) throw new Error(`${entry.pmcid}: JATS: ${jats.error.message}`);
  const pdf = await parsePdf(new Uint8Array(readFileSync(paths.pdf)));
  if (!pdf.ok) return { entry, failure: `${pdf.error.reason}: ${pdf.error.message}` };
  return { entry, measures: measure(jats.document, pdf.document) };
}

function setReport(split: SetEntry['split'], results: ArticleResult[]): string[] {
  const measured = results.flatMap((r) => (r.measures ? [{ ...r, measures: r.measures }] : []));
  const failed = results.filter((r) => r.failure);
  const all = measured.map((r) => r.measures);
  const avg = (pick: (m: Measures) => number, of = all) =>
    percent(of.length ? mean(of.map(pick)) : 0);
  const sum = (pick: (m: Measures) => number) => all.reduce((total, m) => total + pick(m), 0);
  const refParagraphs = sum((m) => m.body.referenceParagraphs);
  const candParagraphs = sum((m) => m.body.paragraphs);
  /**
   * References, tables, or figures found: each article's PDF count capped at its JATS count,
   * so a duplicate never stands in for a miss, then the PDF count past JATS.
   */
  const found = (pick: (m: Measures) => [number, number]) => {
    const capped = sum((m) => Math.min(...pick(m)));
    const extra = sum((m) => Math.max(0, pick(m)[0] - pick(m)[1]));
    return `${percent(capped / (sum((m) => pick(m)[1]) || 1))} (${extra} past JATS)`;
  };

  const lines = [
    `# PDF agreement: ${split === 'tuning' ? 'tuning' : 'held-out'} set`,
    '',
    `${results.length} PMC articles, each PDF parse measured against the same article's JATS parse; ${failed.length} PDF parses failed and score zero on body text.`,
    '',
    '## Scores',
    '',
    'Means over the articles. Body paragraphs: share of JATS body paragraphs the PDF reproduces as one paragraph (failed parses count as 0).',
    '',
    '| Measure | Mean |',
    '|:---|---:|',
    `| Body paragraphs | ${percent(measured.reduce((t, r) => t + bodyScore(r.measures.body), 0) / (results.length || 1))} |`,
    `| Body word recall | ${avg((m) => m.body.wordRecall)} |`,
    `| Body word precision | ${avg((m) => m.body.wordPrecision)} |`,
    `| Title recall | ${avg((m) => m.recall)} |`,
    `| Title precision | ${avg((m) => m.precision)} |`,
    `| Abstract overlap | ${avg((m) => m.abstract)} |`,
    `| References found (PDF / JATS, capped per article) | ${found((m) => m.references)} |`,
    `| Tables found (PDF / JATS, capped per article) | ${found((m) => m.tables)} |`,
    `| Figures found (PDF / JATS, capped per article) | ${found((m) => m.figures)} |`,
    '',
    '## JATS body paragraphs by class',
    '',
    `${refParagraphs} paragraphs across the measured articles.`,
    '',
    '| Class | Paragraphs | Share | Articles with any |',
    '|:---|---:|---:|---:|',
    ...PARAGRAPH_CLASSES.map((cls) => {
      const n = sum((m) => m.body.classes[cls]);
      const articles = all.filter((m) => m.body.classes[cls] > 0).length;
      return `| ${cls} | ${n} | ${percent(n / (refParagraphs || 1))} | ${articles} |`;
    }),
    '',
    '## PDF body paragraphs that are not JATS body text',
    '',
    `${sum((m) => extraCount(m.body))} of ${candParagraphs} PDF body paragraphs (${sum((m) => m.body.extraWords)} words), by where their text comes from in the JATS.`,
    '',
    '| Origin | Paragraphs | Articles with any |',
    '|:---|---:|---:|',
    ...EXTRA_ORIGINS.map(
      (origin) =>
        `| ${origin} | ${sum((m) => m.body.extra[origin])} | ${all.filter((m) => m.body.extra[origin] > 0).length} |`,
    ),
    '',
    `Word diagnostics: ${sum((m) => m.body.brokenWords)} broken words (adjacent PDF tokens that join into a JATS word) in ${all.filter((m) => m.body.brokenWords > 0).length} articles; ${sum((m) => m.body.joinedWords)} joined words (a PDF token that two adjacent JATS words spell) in ${all.filter((m) => m.body.joinedWords > 0).length} articles.`,
  ];

  const groupTable = (title: string, key: (entry: SetEntry) => string) => {
    const groups = new Map<string, ArticleResult[]>();
    for (const r of results) {
      const name = key(r.entry);
      const group = groups.get(name);
      if (group) group.push(r);
      else groups.set(name, [r]);
    }
    lines.push(
      '',
      `## By ${title}`,
      '',
      `| ${title[0]?.toUpperCase()}${title.slice(1)} | Articles | Failed | Body paragraphs | Body word recall | Body word precision |`,
      '|:---|---:|---:|---:|---:|---:|',
    );
    for (const [name, group] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
      const ok = group.flatMap((r) => (r.measures ? [r.measures] : []));
      lines.push(
        `| ${name} | ${group.length} | ${group.length - ok.length} | ${percent(ok.reduce((t, m) => t + bodyScore(m.body), 0) / group.length)} | ${avg((m) => m.body.wordRecall, ok)} | ${avg((m) => m.body.wordPrecision, ok)} |`,
      );
    }
  };
  groupTable('layout', (entry) => entry.layout);
  groupTable('publisher', (entry) => entry.publisher);

  lines.push(
    '',
    '## Articles',
    '',
    '| PMCID | Journal | Layout | Body | Body words | Matched / merged / split / partial / missing | Extra | Titles | Abstract | References |',
    '|:---|:---|:---|---:|:---|:---|---:|:---|---:|:---|',
  );
  for (const { entry, failure, measures: m } of results) {
    if (!m) {
      lines.push(
        `| ${entry.pmcid} | ${entry.journal} | ${entry.layout} | parse failed: ${failure} | | | | | | |`,
      );
      continue;
    }
    const { classes } = m.body;
    lines.push(
      `| ${entry.pmcid} | ${entry.journal} | ${entry.layout} | ${percent(bodyScore(m.body))} | ${percent(m.body.wordRecall)} / ${percent(m.body.wordPrecision)} | ${PARAGRAPH_CLASSES.map((c) => classes[c]).join(' / ')} | ${extraCount(m.body)} | ${percent(m.recall)} / ${percent(m.precision)} | ${percent(m.abstract)} | ${pair(m.references)} |`,
    );
  }
  return lines;
}

const { values } = parseArgs({
  options: { json: { type: 'string' }, set: { type: 'string' } },
});

if (values.set === undefined) {
  process.stdout.write(`${(await rosetta()).join('\n')}\n`);
} else {
  const split = values.set;
  if (split !== 'tuning' && split !== 'heldout')
    throw new Error(`--set takes tuning or heldout, got "${split}"`);
  const results: ArticleResult[] = [];
  for (const entry of readManifest().filter((e) => e.split === split))
    results.push(await measureArticle(entry));
  if (values.json) writeFileSync(values.json, `${JSON.stringify(results, null, 2)}\n`);
  process.stdout.write(`${setReport(split, results).join('\n')}\n`);
}
