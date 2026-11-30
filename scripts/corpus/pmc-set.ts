#!/usr/bin/env bun
/**
 * @fileoverview The PMC PDF set: about 300 open-access PubMed Central articles that have
 * both a PDF and JATS XML, drawn evenly from 30 journals chosen to vary publisher, field,
 * and page layout, and split into a tuning set and a held-out set. `corpus:agreement
 * --set` measures each article's PDF parse against its JATS parse.
 *
 * The papers are not committed. `corpus/sets/pmc-pdf.json` records each article's PMC
 * version and the MD5 of both files, so `fetch` downloads the same bytes every time.
 *
 * ```sh
 * bun run scripts/corpus/pmc-set.ts select [--per-journal 10] [--seed 20261130]
 * bun run scripts/corpus/pmc-set.ts fetch [--split tuning|heldout|all]
 * ```
 *
 * - `select` draws candidates per journal from Europe PMC (research articles published
 *   2019–2025, CC BY or CC0), confirms each one in PMC's article datasets on S3
 *   (`pmc-oa-opendata`: open access, CC BY or CC0, not an author manuscript, not
 *   retracted, not scanned, both a PDF and XML), downloads both files, and keeps it when
 *   the XML has a body of at least `MIN_BODY_PARAGRAPHS` paragraphs and the PDF opens
 *   with a text layer. Each kept article's layout is measured from the PDF: two-column
 *   when a third of its lines after the first page sit in a right-hand column. Every
 *   third article of each journal goes to the held-out set. Writes the
 *   manifest and caches the files it downloaded.
 * - `fetch` downloads every listed article not already cached, checking each file's MD5.
 *
 * Files are cached under `.corpus-cache/pmc-set/<PMCID>.<version>/` (gitignored).
 * Requests are paced per upstream (`http.ts`).
 * @module scripts/corpus/pmc-set
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { layout } from '../../src/formats/pdf/layout.js';
import { loadPdf } from '../../src/formats/pdf/load.js';
import { DEFAULT_BUDGETS } from '../../src/formats/pdf/parse.js';
import { decode, request } from './http.js';

const ROOT = resolve(import.meta.dirname, '../..');
const MANIFEST_PATH = join(ROOT, 'corpus/sets/pmc-pdf.json');
const CACHE_DIR = join(ROOT, '.corpus-cache/pmc-set');

const EPMC_REST = 'https://www.ebi.ac.uk/europepmc/webservices/rest';
const S3 = 'https://pmc-oa-opendata.s3.amazonaws.com';

/** A JATS body shorter than this has too little running text to measure. */
const MIN_BODY_PARAGRAPHS = 8;
/** A PDF larger than this is skipped: a scan or a supplement-heavy file, not a typical article. */
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const LICENSES = new Set(['CC BY', 'CC0']);
const YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025];

interface Journal {
  field: string;
  /** Europe PMC's `JOURNAL:` value: the NLM title abbreviation. */
  name: string;
  publisher: string;
}

/** Strata: publishers and fields spread wide, one- and two-column templates both well represented. */
const JOURNALS: Journal[] = [
  { field: 'multidisciplinary', name: 'PLoS One', publisher: 'PLOS' },
  { field: 'computational biology', name: 'PLoS Comput Biol', publisher: 'PLOS' },
  { field: 'multidisciplinary', name: 'Sci Rep', publisher: 'Springer Nature' },
  { field: 'multidisciplinary', name: 'Nat Commun', publisher: 'Springer Nature' },
  { field: 'biology', name: 'Commun Biol', publisher: 'Springer Nature' },
  { field: 'social sciences', name: 'Humanit Soc Sci Commun', publisher: 'Springer Nature' },
  { field: 'bioinformatics', name: 'BMC Bioinformatics', publisher: 'BMC' },
  { field: 'public health', name: 'BMC Public Health', publisher: 'BMC' },
  { field: 'multidisciplinary', name: 'Heliyon', publisher: 'Elsevier' },
  { field: 'biology', name: 'iScience', publisher: 'Elsevier' },
  { field: 'biochemistry', name: 'J Biol Chem', publisher: 'Elsevier' },
  { field: 'clinical medicine', name: 'EBioMedicine', publisher: 'Elsevier' },
  { field: 'engineering', name: 'Sensors (Basel)', publisher: 'MDPI' },
  { field: 'physics and information theory', name: 'Entropy (Basel)', publisher: 'MDPI' },
  { field: 'materials science', name: 'Nanomaterials (Basel)', publisher: 'MDPI' },
  { field: 'psychology', name: 'Front Psychol', publisher: 'Frontiers' },
  { field: 'ecology', name: 'Ecol Evol', publisher: 'Wiley' },
  { field: 'materials science', name: 'Adv Sci (Weinh)', publisher: 'Wiley' },
  { field: 'life sciences', name: 'Elife', publisher: 'eLife' },
  { field: 'computer science', name: 'PeerJ Comput Sci', publisher: 'PeerJ' },
  { field: 'clinical medicine', name: 'BMJ Open', publisher: 'BMJ' },
  { field: 'clinical medicine', name: 'Medicine (Baltimore)', publisher: 'Wolters Kluwer' },
  { field: 'health informatics', name: 'J Med Internet Res', publisher: 'JMIR' },
  { field: 'chemistry', name: 'ACS Omega', publisher: 'ACS' },
  { field: 'chemistry', name: 'RSC Adv', publisher: 'RSC' },
  { field: 'multidisciplinary', name: 'R Soc Open Sci', publisher: 'Royal Society' },
  { field: 'molecular biology', name: 'Nucleic Acids Res', publisher: 'Oxford University Press' },
  { field: 'biomedicine', name: 'Biomed Res Int', publisher: 'Hindawi' },
  { field: 'crystallography', name: 'IUCrJ', publisher: 'IUCr' },
  { field: 'microbiology', name: 'mBio', publisher: 'ASM' },
];

const entrySchema = z
  .object({
    doi: z.string().optional(),
    field: z.string(),
    journal: z.string(),
    layout: z.enum(['one-column', 'two-column']),
    pdfMd5: z.string(),
    /** `PMCID.version`, the article's folder in PMC's article datasets. */
    pmcVersion: z.string(),
    pmcid: z.string(),
    publisher: z.string(),
    split: z.enum(['tuning', 'heldout']),
    xmlMd5: z.string(),
    year: z.number(),
  })
  .strict();
export type SetEntry = z.infer<typeof entrySchema>;

const manifestSchema = z
  .object({
    articles: z.array(entrySchema),
    description: z.string(),
    seed: z.number(),
  })
  .strict();

export function readManifest(): SetEntry[] {
  return manifestSchema.parse(JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))).articles;
}

/** Where an article's cached files sit. */
export function cachedPaths(entry: Pick<SetEntry, 'pmcVersion'>): { pdf: string; xml: string } {
  const dir = join(CACHE_DIR, entry.pmcVersion);
  return { pdf: join(dir, 'source.pdf'), xml: join(dir, 'source.xml') };
}

// ── Randomness ──────────────────────────────────────────────────────────────

/** mulberry32, as in `sample.ts`: a seed repeats a run's draws. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

// ── PMC ─────────────────────────────────────────────────────────────────────

const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('hex');

/** PMC's per-version metadata record (`<PMCID>.<n>/<PMCID>.<n>.json`). */
const pmcRecordSchema = z.object({
  doi: z.string().nullish(),
  is_historical_ocr: z.boolean(),
  is_manuscript: z.boolean(),
  is_pmc_openaccess: z.boolean(),
  is_retracted: z.boolean(),
  license_code: z.string().nullish(),
  pdf_url: z.string().nullish(),
  xml_url: z.string().nullish(),
});

/** The article's newest version folder, e.g. `PMC123.2`. */
async function latestVersion(pmcid: string): Promise<string | undefined> {
  const params = new URLSearchParams({ delimiter: '/', 'list-type': '2', prefix: `${pmcid}.` });
  const listing = await request(`${S3}/?${params}`, 'pmc', 'application/xml');
  if (listing.status !== 200) return undefined;
  const versions = [...decode(listing.bytes).matchAll(/<Prefix>(PMC\d+\.(\d+))\/<\/Prefix>/g)]
    .map((match) => ({ folder: match[1] as string, n: Number(match[2]) }))
    .sort((a, b) => b.n - a.n);
  return versions[0]?.folder;
}

/** The S3 key and MD5 of an `s3://pmc-oa-opendata/<key>?md5=<hex>` URL. */
function s3Object(url: string): { key: string; md5: string } | undefined {
  const match = /^s3:\/\/pmc-oa-opendata\/([^?]+)\?md5=([0-9a-f]{32})$/.exec(url);
  return match ? { key: match[1] as string, md5: match[2] as string } : undefined;
}

/** Download one S3 object and check it against its MD5; undefined when either fails. */
async function download(key: string, expected: string): Promise<Uint8Array | undefined> {
  const result = await request(`${S3}/${key}`, 'pmc', '*/*', {}, 180_000);
  if (result.status !== 200 || md5(result.bytes) !== expected) return undefined;
  return result.bytes;
}

function cache(pmcVersion: string, pdf: Uint8Array, xml: Uint8Array): void {
  const paths = cachedPaths({ pmcVersion });
  mkdirSync(dirname(paths.pdf), { recursive: true });
  writeFileSync(paths.pdf, pdf);
  writeFileSync(paths.xml, xml);
}

/** Paragraphs in the JATS `<body>`, counted from the markup. */
function bodyParagraphs(xml: string): number {
  const body = /<body[\s>][\s\S]*<\/body>/.exec(xml)?.[0] ?? '';
  return body.match(/<p[\s>]/g)?.length ?? 0;
}

/**
 * One- or two-column, from the lines the PDF parser lays out after the first page: a
 * two-column page puts lines in its right column (index 1), a one-column page none. A
 * third of the lines is the bar, so an odd page with a gutter (a wide table) does not
 * make a one-column article two-column.
 */
async function measureLayout(pdf: Uint8Array): Promise<SetEntry['layout'] | undefined> {
  const loaded = await loadPdf(pdf, { ...DEFAULT_BUDGETS, maxPages: 6 });
  if ('reason' in loaded) return undefined;
  const { lines } = layout(loaded.pages);
  const later = lines.filter((line) => line.page > 1);
  if (later.length < 40) return undefined;
  const right = later.filter((line) => line.column === 1).length;
  return right / later.length >= 1 / 3 ? 'two-column' : 'one-column';
}

// ── select ──────────────────────────────────────────────────────────────────

interface Hit {
  doi?: string;
  pmcid: string;
  year: number;
}

/** Europe PMC research articles in one journal and year, CC BY or CC0, with a PDF in PMC. */
async function candidates(journal: Journal, year: number): Promise<Hit[]> {
  const query = [
    'OPEN_ACCESS:y',
    'IN_PMC:y',
    'HAS_PDF:y',
    '(LICENSE:"cc by" OR LICENSE:"cc0")',
    'PUB_TYPE:"research-article"',
    `JOURNAL:"${journal.name}"`,
    `PUB_YEAR:${year}`,
  ].join(' AND ');
  const params = new URLSearchParams({
    format: 'json',
    pageSize: '100',
    query,
    resultType: 'lite',
  });
  const search = await request(`${EPMC_REST}/search?${params}`, 'epmc', 'application/json');
  if (search.status !== 200) return [];
  const results =
    (
      JSON.parse(decode(search.bytes)) as {
        resultList?: { result?: { doi?: string; journalTitle?: string; pmcid?: string }[] };
      }
    ).resultList?.result ?? [];
  // A JOURNAL: query also matches titles that contain the name; keep the exact journal.
  return results.flatMap((hit) =>
    hit.pmcid && hit.journalTitle === journal.name
      ? [{ ...(hit.doi ? { doi: hit.doi } : {}), pmcid: hit.pmcid, year }]
      : [],
  );
}

/** Confirm, download, and measure one candidate; why not, when it is rejected. */
async function admit(
  hit: Hit,
  journal: Journal,
): Promise<Omit<SetEntry, 'split'> | { rejected: string }> {
  const pmcVersion = await latestVersion(hit.pmcid);
  if (!pmcVersion) return { rejected: 'not in the PMC article datasets' };
  const meta = await request(`${S3}/${pmcVersion}/${pmcVersion}.json`, 'pmc', 'application/json');
  if (meta.status !== 200) return { rejected: `metadata HTTP ${meta.status}` };
  const record = pmcRecordSchema.safeParse(JSON.parse(decode(meta.bytes)));
  if (!record.success) return { rejected: 'unreadable metadata' };
  const r = record.data;
  if (!r.is_pmc_openaccess) return { rejected: 'not open access' };
  if (!r.license_code || !LICENSES.has(r.license_code))
    return { rejected: `license ${r.license_code ?? 'none'}` };
  if (r.is_manuscript || r.is_retracted || r.is_historical_ocr)
    return { rejected: 'manuscript, retracted, or scanned' };
  const pdfObject = r.pdf_url ? s3Object(r.pdf_url) : undefined;
  const xmlObject = r.xml_url ? s3Object(r.xml_url) : undefined;
  if (!pdfObject || !xmlObject) return { rejected: 'no PDF or no XML' };
  const xml = await download(xmlObject.key, xmlObject.md5);
  if (!xml) return { rejected: 'XML download failed' };
  if (bodyParagraphs(decode(xml)) < MIN_BODY_PARAGRAPHS) return { rejected: 'short JATS body' };
  const pdf = await download(pdfObject.key, pdfObject.md5);
  if (!pdf) return { rejected: 'PDF download failed' };
  if (pdf.length > MAX_PDF_BYTES) return { rejected: 'PDF over the size limit' };
  const measured = await measureLayout(pdf);
  if (!measured) return { rejected: 'PDF without a readable text layer' };
  cache(pmcVersion, pdf, xml);
  return {
    ...(hit.doi ? { doi: hit.doi.toLowerCase() } : {}),
    field: journal.field,
    journal: journal.name,
    layout: measured,
    pdfMd5: pdfObject.md5,
    pmcVersion,
    pmcid: hit.pmcid,
    publisher: journal.publisher,
    xmlMd5: xmlObject.md5,
    year: hit.year,
  };
}

async function select(perJournal: number, seed: number): Promise<void> {
  const random = generator(seed);
  const byJournal: Omit<SetEntry, 'split'>[][] = [];
  for (const journal of JOURNALS) {
    // Spread each journal's draw across the years: a candidate pool per year, taken in turn.
    const pools: Hit[][] = [];
    for (const year of YEARS) pools.push(shuffled(await candidates(journal, year), random));
    const kept: Omit<SetEntry, 'split'>[] = [];
    const rejected = new Map<string, number>();
    for (let round = 0; kept.length < perJournal && pools.some((pool) => pool.length); round++) {
      const pool = pools[round % pools.length] as Hit[];
      const hit = pool.shift();
      if (!hit) continue;
      const outcome = await admit(hit, journal);
      if ('rejected' in outcome)
        rejected.set(outcome.rejected, (rejected.get(outcome.rejected) ?? 0) + 1);
      else kept.push(outcome);
    }
    const reasons = [...rejected].map(([reason, n]) => `${reason} ×${n}`).join(', ');
    console.error(
      `select: ${journal.name}: kept ${kept.length}${reasons ? `; rejected ${reasons}` : ''}`,
    );
    byJournal.push(kept);
  }
  /**
   * Every third article of each journal is held out, the pattern shifted one place per
   * journal so the held-out third is not always the same draw position: both sets span
   * every journal. Articles are listed interleaved across journals.
   */
  const articles: SetEntry[] = [];
  for (let i = 0; i < perJournal; i++)
    for (const [k, kept] of byJournal.entries()) {
      const entry = kept[i];
      if (entry) articles.push({ ...entry, split: (i + k) % 3 === 2 ? 'heldout' : 'tuning' });
    }
  const manifest = {
    description:
      'PMC open-access articles with both a PDF and JATS XML, for measuring PDF parses against JATS. Written by scripts/corpus/pmc-set.ts select; files are fetched, not committed.',
    seed,
    articles,
  };
  mkdirSync(dirname(MANIFEST_PATH), { recursive: true });
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  const count = (split: SetEntry['split']) => articles.filter((a) => a.split === split).length;
  const twoColumn = articles.filter((a) => a.layout === 'two-column').length;
  console.error(
    `select: ${articles.length} articles (${count('tuning')} tuning, ${count('heldout')} held out; ${twoColumn} two-column) → ${MANIFEST_PATH}`,
  );
}

// ── fetch ───────────────────────────────────────────────────────────────────

async function fetchSet(split: 'tuning' | 'heldout' | 'all'): Promise<void> {
  const entries = readManifest().filter((entry) => split === 'all' || entry.split === split);
  let fetched = 0;
  const failed: string[] = [];
  for (const entry of entries) {
    const paths = cachedPaths(entry);
    if (existsSync(paths.pdf) && existsSync(paths.xml)) continue;
    const base = `${entry.pmcVersion}/${entry.pmcVersion}`;
    const xml = await download(`${base}.xml`, entry.xmlMd5);
    const pdf = xml && (await download(`${base}.pdf`, entry.pdfMd5));
    if (!xml || !pdf) {
      failed.push(entry.pmcid);
      continue;
    }
    cache(entry.pmcVersion, pdf, xml);
    fetched++;
  }
  console.error(
    `fetch: ${fetched} downloaded, ${entries.length - fetched - failed.length} already cached${failed.length ? `, ${failed.length} failed: ${failed.join(' ')}` : ''}`,
  );
  if (failed.length) process.exitCode = 1;
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      'per-journal': { default: '10', type: 'string' },
      seed: { default: '20261130', type: 'string' },
      split: { default: 'all', type: 'string' },
    },
  });
  const [command] = positionals;
  if (command === 'select') {
    await select(Number(values['per-journal']), Number(values.seed));
  } else if (command === 'fetch') {
    const split = values.split;
    if (split !== 'tuning' && split !== 'heldout' && split !== 'all')
      throw new Error(`--split takes tuning, heldout, or all, got "${split}"`);
    await fetchSet(split);
  } else {
    console.error('usage: pmc-set.ts select [--per-journal N] [--seed N] | fetch [--split S]');
    process.exitCode = 1;
  }
}
