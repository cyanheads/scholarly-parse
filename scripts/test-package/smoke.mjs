/**
 * @fileoverview The packed-package smoke, shared by the Node, Bun, and workerd entries.
 * Imports the package root and every subpath by name, then parses each fixture through
 * its format's subpath and through `parse()` and compares both renders with the
 * fixture's `expected.md`, puts one picture inline, and loads a figure from the PDF it is in.
 * `scripts/test-package.ts` copies
 * this directory into a temp app with the tarball installed, so every import resolves to
 * the installed copy.
 * @module scripts/test-package/smoke
 */
import { inlineImages, parse, toMarkdown } from 'scholarly-parse';
import { parseHtml } from 'scholarly-parse/html';
import { parseJats } from 'scholarly-parse/jats';
import { parseLatexml } from 'scholarly-parse/latexml';
import { parsePdf, pdfImageLoader } from 'scholarly-parse/pdf';
import { parseTei } from 'scholarly-parse/tei';

const PARSERS = {
  html: (bytes, baseUrl) => parseHtml(bytes, { baseUrl }),
  jats: (bytes) => parseJats(bytes),
  latexml: (bytes, baseUrl) => parseLatexml(bytes, { baseUrl }),
  pdf: (bytes) => parsePdf(bytes),
  tei: (bytes) => parseTei(bytes),
};

/**
 * @typedef {object} Fixture
 * @property {string} name `<format>/<id>`
 * @property {keyof typeof PARSERS} format
 * @property {string} baseUrl Where the fixture was retrieved (`meta.json` `url`)
 * @property {string} source The source file, base64
 * @property {string} expected The fixture's `expected.md`
 */

/**
 * Parse every fixture both ways, put a picture inline, and load a figure from its PDF.
 * @param {{ documents: Fixture[], figurePdf: string }} fixtures `figurePdf` is a PDF, base64
 * @returns {Promise<{ lines: string[], ok: boolean }>} One line per check; `ok` when all match
 */
export async function smoke({ documents, figurePdf }) {
  const lines = [];
  let ok = true;
  for (const { baseUrl, expected, format, name, source } of documents) {
    // Fresh bytes per parse, in case a parser hands its buffer off.
    const bytes = () => decoded(source);
    const viaSubpath = compare(await PARSERS[format](bytes(), baseUrl), expected);
    const viaParse = compare(await parse(bytes(), { baseUrl }), expected);
    ok &&= viaSubpath === 'match' && viaParse === 'match';
    lines.push(`${name}: subpath ${viaSubpath}, parse() ${viaParse}`);
  }
  const images = await inlinesAnImage();
  ok &&= images;
  lines.push(`inlineImages: ${images ? 'match' : 'MISMATCH'}`);
  const figure = await loadsAFigure(decoded(figurePdf));
  ok &&= figure === 'Figure 2, 1192x460';
  lines.push(`pdfImageLoader: ${figure}`);
  return { lines, ok };
}

/** The first figure whose picture the PDF gives, with the size in the picture's PNG header. */
async function loadsAFigure(bytes) {
  const result = await parsePdf(bytes, { baseUrl: 'https://a.co/p.pdf' });
  if (!result.ok) return `FAILED (${result.error.message})`;
  const parts = await inlineImages(toMarkdown(result.document), pdfImageLoader(bytes));
  const picture = parts.find((part) => part.type === 'image');
  if (!picture) return 'NO PICTURE';
  const header = new DataView(decoded(picture.data).buffer);
  return `${picture.alt}, ${header.getUint32(16)}x${header.getUint32(20)}`;
}

function decoded(base64) {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

/** Whether a picture comes back base64-encoded after its link; the encoder is the runtime's own. */
async function inlinesAnImage() {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const parts = await inlineImages('![Figure 1](https://a.co/1.png)\n', () =>
    Uint8Array.from(signature),
  );
  const outline = parts.map((part) => (part.type === 'text' ? part.text : part.data));
  return outline.join('|') === '![Figure 1](https://a.co/1.png)|iVBORw0KGgo=|\n';
}

/** `match`, or how a parse result departs from the expected Markdown. */
function compare(result, expected) {
  if (!result.ok) return `FAILED (${result.error.reason}: ${result.error.message})`;
  const actual = toMarkdown(result.document).split('\n');
  const want = expected.split('\n');
  const line = want.findIndex((text, i) => text !== actual[i]);
  if (line === -1 && actual.length === want.length) return 'match';
  return `MISMATCH from line ${(line === -1 ? want.length : line) + 1}`;
}
