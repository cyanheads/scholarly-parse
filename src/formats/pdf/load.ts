/**
 * @fileoverview PDF → positioned text runs through the optional `unpdf` peer (a
 * serverless pdf.js build), loaded on first use, with where each page paints images and
 * paths. No page is rendered and no image is decoded into output. Font names come from each
 * page's operator list, which is what makes bold and italic runs recognizable, and which
 * tells the text a page's clips hide. A page set sideways is read turned upright. Reading stops
 * at document-wide budgets on text items, characters, and operators, at a page pdf.js
 * cannot read, or at the page boundary after a caller's signal is aborted, and keeps what
 * was read before it.
 * @module src/formats/pdf/load
 */

import { MissingPeerError } from '../../model/result.js';
import { type FontFace, fontFace } from './font-face.js';
import { type HiddenTest, hiddenFormText } from './form-text.js';
import { type Box, type Matrix, mapBox, multiply, type OperatorList } from './operators.js';
import { MAX_IMAGE_PIXELS, type PageGraphics, pageGraphics } from './page-images.js';
import { type CellBudget, createCellBudget } from './painted-cells.js';
import type { ReadBudgets } from './read-budgets.js';
import { pageTurn, turnOf, upright } from './turn.js';

/** A run of text in one font at one position, in PDF points with the origin at the page's bottom left. */
export interface Run {
  bold: boolean;
  italic: boolean;
  /** Set in a math font (Computer Modern math, STIX, Cambria Math, Symbol). */
  math: boolean;
  size: number;
  text: string;
  width: number;
  x: number;
  y: number;
}

/** A page as it reads: one set sideways is turned upright, its height and width with it. */
export interface Page {
  /** Its pictures and where its paths paint, on a page with a picture a figure could be. */
  graphics?: PageGraphics;
  height: number;
  number: number;
  runs: Run[];
  width: number;
}

/** What the PDF says about itself: the Info dictionary and XMP, lowercased keys. */
interface PdfMetadata {
  info: Record<string, unknown>;
  xmp: Record<string, unknown>;
}

type TextBudget = 'maxTextChars' | 'maxTextItems';

/** Why reading ended before the last page it would have read. */
export type ReadStop =
  | { budget: 'maxOperators' | TextBudget; page: number }
  | { error: string; page: number }
  /** The signal was aborted before `page` was read. */
  | { aborted: true; page: number };

export interface LoadedPdf {
  metadata: PdfMetadata;
  pageCount: number;
  /** The pages read; a text budget's page is kept up to the item where reading stopped. */
  pages: Page[];
  stop?: ReadStop;
}

/** Why pdf.js could not open the file. */
interface PdfOpenFailure {
  message: string;
  reason: 'blocked' | 'malformed';
}

type UnpdfModule = typeof import('unpdf');
export type PdfjsDocument = Awaited<ReturnType<UnpdfModule['getDocumentProxy']>>;
export type PdfjsPage = Awaited<ReturnType<PdfjsDocument['getPage']>>;
type PdfjsOps = Awaited<ReturnType<UnpdfModule['getResolvedPDFJS']>>['OPS'];
type TextContent = Awaited<ReturnType<PdfjsPage['getTextContent']>>;
type TextItem = Extract<TextContent['items'][number], { str: string }>;

/** What the pages read so far add up to, counted against the {@link ReadBudgets}. */
interface Tally {
  chars: number;
  items: number;
  operators: number;
}

let unpdf: Promise<UnpdfModule> | undefined;

/** Load `unpdf`. Throws when it is not installed — a setup error, not a property of the input. */
export function loadUnpdf(): Promise<UnpdfModule> {
  unpdf ??= import('unpdf').catch((error: unknown) => {
    unpdf = undefined;
    throw new MissingPeerError('Install "unpdf" to parse PDF: bun add unpdf', { cause: error });
  });
  return unpdf;
}

/**
 * Symbol fonts embedded without a Unicode map, whose codes pdf.js reads as Latin-1: the
 * TeX math symbol font as some typesetters embed it sets `(1) = a + b − c` as `ð1Þ ¼ a þ b \0 c`.
 */
const SYMBOL_CODES: [RegExp, Record<string, string>][] = [
  [/TeX_CM_Maths_Symbols/i, { '\u0000': '−', ð: '(', Þ: ')', '¼': '=', þ: '+' }],
];

/** Text without control characters (a symbol font's unmapped codes); a tab becomes a space. */
function printable(text: string): string {
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 9) out += ' ';
    else if (code >= 32 && code !== 127) out += char;
  }
  return out;
}

interface FontStyle extends FontFace {
  /** Code-to-character fixes for a symbol font pdf.js cannot map. */
  codes?: Record<string, string>;
  /** How far below and above their origin the font's glyphs show, in ems. */
  reach: Reach;
}

type Reach = readonly [low: number, high: number];

/** Where letters show, short of a descender's tip and of the accent on a capital. */
const LETTER_REACH: Reach = [-0.1, 0.9];

/**
 * How far a font's glyphs show: as letters do, unless its box says they hang from their
 * origin, as TeX's math extension sets a tall delimiter three ems below its own.
 */
function reachOf({ bbox, fontMatrix }: LoadedFont): Reach {
  const em = fontMatrix?.[3] ?? 0.001;
  const [low, high] = [(bbox?.[1] ?? 0) * em, (bbox?.[3] ?? 0) * em];
  return high < 0.5 && low < -1 ? [low, high] : LETTER_REACH;
}

/** What pdf.js records of a font, as far as it is read here. */
interface LoadedFont {
  bbox?: ArrayLike<number>;
  bold?: boolean;
  fontMatrix?: ArrayLike<number>;
  italic?: boolean;
  name?: string;
}

function fontStyle(page: PdfjsPage, fontName: string, cache: Map<string, FontStyle>): FontStyle {
  const cached = cache.get(fontName);
  if (cached) return cached;
  const font = page.commonObjs.has(fontName)
    ? (page.commonObjs.get(fontName) as LoadedFont | undefined)
    : undefined;
  const name = font?.name ?? '';
  const codes = SYMBOL_CODES.find(([pattern]) => pattern.test(name))?.[1];
  const face = fontFace(name);
  const style: FontStyle = {
    ...face,
    bold: font?.bold === true || face.bold,
    ...(codes && { codes }),
    italic: font?.italic === true || face.italic,
    reach: font ? reachOf(font) : LETTER_REACH,
  };
  cache.set(fontName, style);
  return style;
}

/**
 * The box on the page a run shows in: its advance, by how far its font's glyphs reach. The
 * first and last glyph may lean a fifth of an em past the advance.
 */
function glyphBox({ transform, width }: TextItem, [low, high]: Reach): Box {
  const matrix = transform as unknown as Matrix;
  const advance = width / (Math.hypot(matrix[0], matrix[1]) || 1);
  return mapBox([-0.2, low, advance + 0.2, high], matrix);
}

/** The XMP fields the metadata reader uses. */
const XMP_FIELDS = ['dc:title', 'dc:creator', 'prism:doi'];

/** Open a PDF with pdf.js, whose images past {@link MAX_IMAGE_PIXELS} are neither decoded nor listed. */
export async function openPdf(
  bytes: Uint8Array,
  options: Parameters<UnpdfModule['getDocumentProxy']>[1],
): Promise<PdfjsDocument> {
  const { getDocumentProxy } = await loadUnpdf();
  // pdf.js takes ownership of the buffer it is given; a copy leaves the caller's intact.
  return getDocumentProxy(bytes.slice(), {
    maxImageSize: MAX_IMAGE_PIXELS,
    verbosity: 0,
    ...options,
  });
}

/** A page's operator list, with what reading it takes: pdf.js's operator codes and the page's own box. */
export async function readOperators(
  page: PdfjsPage,
): Promise<{ box: Box; list: OperatorList; ops: PdfjsOps }> {
  const { argsArray, fnArray } = await page.getOperatorList();
  // unpdf memoizes the resolved pdf.js build.
  const { OPS: ops } = await (await loadUnpdf()).getResolvedPDFJS();
  const [left = 0, bottom = 0, right = 0, top = 0] = page.view;
  const list = { argsArray: argsArray as unknown[][], fnArray };
  return { box: { bottom, left, right, top }, list, ops };
}

/**
 * Open a PDF and read the text runs of its pages until a budget, a page pdf.js cannot
 * read, or an aborted `signal` stops it, or say why it could not be opened.
 *
 * pdf.js interprets a page without giving control back, so no timer fires while a page is
 * read. With a `signal`, each page waits one turn of the event loop first, in which a due
 * timer (an `AbortSignal.timeout`) can abort it; without one, no turn is taken.
 */
export async function loadPdf(
  bytes: Uint8Array,
  budgets: ReadBudgets,
  signal?: AbortSignal,
): Promise<LoadedPdf | PdfOpenFailure> {
  await loadUnpdf();
  let document: PdfjsDocument;
  try {
    // From pdf.js 6 a font's PostScript name, which marks bold, italic, and math runs, reaches
    // `commonObjs` only with `fontExtraProperties`.
    document = await openPdf(bytes, { fontExtraProperties: true });
  } catch (error) {
    const name = (error as { name?: string }).name ?? '';
    if (name === 'PasswordException')
      return { message: 'The PDF is password-protected', reason: 'blocked' };
    return { message: `The PDF could not be opened: ${messageOf(error)}`, reason: 'malformed' };
  }
  try {
    // Before any page: once a text budget stops a page mid-stream, only `destroy()` follows.
    const metadata = await readMetadata(document);
    const tally: Tally = { chars: 0, items: 0, operators: 0 };
    const cells = createCellBudget();
    const pages: Page[] = [];
    const count = Math.min(document.numPages, budgets.maxPages);
    let stop: ReadStop | undefined;
    for (let number = 1; number <= count && !stop; number++) {
      if (signal) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (signal.aborted) {
          stop = { aborted: true, page: number };
          break;
        }
      }
      let read: PageRead;
      try {
        read = await readPage(document, number, tally, budgets, cells);
      } catch (error) {
        stop = { error: messageOf(error), page: number };
        break;
      }
      pages.push(pageOf(read, number));
      read.page.cleanup();
      if (read.stop) stop = { budget: read.stop, page: number };
      else if (tally.operators > budgets.maxOperators && number < count)
        stop = { budget: 'maxOperators', page: number };
    }
    return { metadata, pageCount: document.numPages, pages, ...(stop && { stop }) };
  } finally {
    await document.loadingTask.destroy();
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The Info dictionary and the XMP fields the metadata reader uses. */
async function readMetadata(document: PdfjsDocument): Promise<PdfMetadata> {
  const meta = await document.getMetadata().catch(() => ({ info: {}, metadata: null }));
  const info = Object.fromEntries(
    Object.entries((meta.info ?? {}) as Record<string, unknown>).map(([key, value]) => [
      key.toLowerCase(),
      value,
    ]),
  );
  const xmp = Object.fromEntries(
    XMP_FIELDS.map((field) => [field, meta.metadata?.get(field) as unknown]).filter(
      ([, value]) => value != null,
    ),
  );
  return { info, xmp };
}

interface PageRead {
  graphics?: PageGraphics;
  /** Tells a run the page draws outside its clip, such as a form XObject's text past its box. */
  hidden?: HiddenTest;
  items: TextItem[];
  page: PdfjsPage;
  stop?: TextBudget;
}

/** One page's pdf.js work: its text items, counted as they stream, then its operator list. */
async function readPage(
  document: PdfjsDocument,
  number: number,
  tally: Tally,
  budgets: ReadBudgets,
  cells: CellBudget,
): Promise<PageRead> {
  const page = await document.getPage(number);
  const { items, stop } = await readText(page, tally, budgets);
  // The operator list loads the page's fonts, whose names mark bold, italic, and math runs.
  // Where a text budget stopped reading, the rest of the page is left unread.
  if (stop) return { items, page, stop };
  const { box, list, ops } = await readOperators(page);
  tally.operators += list.fnArray.length;
  const hidden = hiddenFormText(list.fnArray, list.argsArray, ops);
  const graphics = pageGraphics(list, ops, box, cells);
  return { items, page, ...(graphics && { graphics }), ...(hidden && { hidden }) };
}

/** Stream a page's text items, each counted toward the text budgets as it arrives. */
async function readText(
  page: PdfjsPage,
  tally: Tally,
  budgets: ReadBudgets,
): Promise<{ items: TextItem[]; stop?: TextBudget }> {
  const reader = (
    page.streamTextContent() as ReadableStream<Pick<TextContent, 'items'>>
  ).getReader();
  const items: TextItem[] = [];
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return { items };
    const stop = take(chunk.value.items, items, tally, budgets);
    if (stop) {
      // Cancel before the loading task is destroyed: pdf.js waiting for an unread stream to
      // drain never finishes `destroy()`. pdf.js asserts the reason is an Error; without one
      // the stream stays open on its side and its next chunk throws unhandled.
      reader.cancel(new Error(`The ${stop} budget was reached`)).catch(() => {});
      return { items, stop };
    }
  }
}

/** Keep items while they fit the text budgets; the first that does not fit stops reading. */
function take(
  incoming: TextContent['items'],
  kept: TextItem[],
  tally: Tally,
  budgets: ReadBudgets,
): TextBudget | undefined {
  for (const item of incoming) {
    if (tally.items >= budgets.maxTextItems) return 'maxTextItems';
    tally.items++;
    const text = 'str' in item ? item.str : '';
    const room = budgets.maxTextChars - tally.chars;
    if (text.length > room) {
      // The item that reaches the budget keeps what fits, without splitting a surrogate pair.
      const cut = text.slice(0, Math.max(0, room)).replace(/[\uD800-\uDBFF]$/, '');
      if ('str' in item && cut)
        kept.push({ ...item, str: cut, width: (item.width * cut.length) / text.length });
      tally.chars += cut.length;
      return 'maxTextChars';
    }
    tally.chars += text.length;
    if ('str' in item) kept.push(item);
  }
  return;
}

/**
 * A page as the reader sees it: its text items as runs, the page's fonts naming their styles,
 * less those its clips hide, and all of it turned upright when most of it is set sideways.
 */
function pageOf({ graphics, hidden, items, page }: PageRead, number: number): Page {
  const fonts = new Map<string, FontStyle>();
  const shown = items.filter(
    (item) =>
      item.str.trim() !== '' &&
      !hidden?.(item.fontName, glyphBox(item, fontStyle(page, item.fontName, fonts).reach)),
  );
  // The page's own box, not the viewport's: text is placed on the page before `/Rotate`.
  const turn = pageTurn(shown);
  const { height, matrix, width } = upright(turn, page.view);
  const runs: Run[] = [];
  for (const item of shown) {
    const [a, b, c, d, x, y] = multiply(item.transform as unknown as Matrix, matrix);
    // Text turned from the rest (a margin stamp, a chart's axis title, the running header of a
    // page set sideways) is page furniture; a skew is synthetic italic.
    if (turnOf(a, b) !== 0) continue;
    const { codes, reach: _, ...style } = fontStyle(page, item.fontName, fonts);
    const text = printable(
      codes ? item.str.replace(/./gsu, (char) => codes[char] ?? char) : item.str,
    );
    if (!text.trim()) continue;
    runs.push({
      ...style,
      italic: style.italic || Math.abs(c) > 0.01,
      size: Math.abs(d),
      text,
      width: item.width,
      x,
      y,
    });
  }
  // A turned page's pictures are left out: their boxes are in the page's own coordinates.
  return { height, number, runs, width, ...(graphics && turn === 0 && { graphics }) };
}
