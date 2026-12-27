/**
 * @fileoverview Table cells: whatever inline Markdown a cell holds, GFM reads its row as
 * the cells written, and the cell as it reads the same Markdown in a paragraph.
 * @module tests/render/table-cell.test
 */
import { describe, expect, it } from 'vitest';
import type { Block, ScholarlyDocument } from '../../src/model/document.js';
import { escapeInline } from '../../src/render/escape.js';
import { toMarkdown, toText } from '../../src/render/index.js';
import {
  collapseInline,
  emphasis,
  formulaImage,
  inlineCode,
  inlineMath,
  link,
} from '../../src/render/inline.js';
import { gfmMarkup, parseGfm } from '../gfm.js';
import { expectLinear } from '../linear.js';
import { ALPHABET, cases, failures, type Random, SEEDS, seeded } from '../property.js';

function documentOf(block: Block): ScholarlyDocument {
  return {
    abstracts: [],
    back: [],
    body: [{ blocks: [block], id: 's1', kind: 'body', sections: [] }],
    diagnostics: { quality: 'structured', unhandled: [], warnings: [] },
    floats: [],
    footnotes: [],
    format: 'jats',
    metadata: {},
    references: [],
  };
}

/** A table of one header row and one body row, `cell` first in both. */
function tableOf(cell: string): ScholarlyDocument {
  return documentOf({
    headerRows: 1,
    rows: [
      [cell, 'Value'],
      [cell, '0.5'],
    ],
    type: 'table',
  });
}

/** How `cell` is written in a row. */
function written(cell: string): string {
  const row = toMarkdown(tableOf(cell)).trimEnd().split('\n').at(-1) ?? '';
  return row.slice('| '.length, -' | 0.5 |'.length);
}

/** How `cell` reads in the plain text of a row. */
function plain(cell: string): string {
  const row = toText(tableOf(cell)).trimEnd().split('\n').at(-1) ?? '';
  return row.slice('| '.length, -' | 0.5 |'.length);
}

type Node = ReturnType<typeof parseGfm> | ReturnType<typeof parseGfm>['children'][number];

/** What a reader sees of a node: its text, and for each UTF-16 unit of it, `c` in code and `t` elsewhere. */
interface Reading {
  kinds: string;
  text: string;
}

function readingOf(node: Node): Reading {
  if (node.type === 'inlineCode') return { kinds: 'c'.repeat(node.value.length), text: node.value };
  if (node.type === 'text') return { kinds: 't'.repeat(node.value.length), text: node.value };
  const inner = 'children' in node ? node.children.map(readingOf) : [];
  return {
    kinds: inner.map(({ kinds }) => kinds).join(''),
    text: inner.map(({ text }) => text).join(''),
  };
}

/** The cells of each row GFM reads in `markdown`, or nothing when it is no table. */
function gfmRows(markdown: string): Reading[][] {
  const [table, ...rest] = parseGfm(markdown).children;
  if (table?.type !== 'table' || rest.length > 0) return [];
  return table.children.map((row) => row.children.map(readingOf));
}

describe('a pipe in a table cell', () => {
  it.each([
    // A norm's bar, `\|`, as the control word for the same symbol, which holds no pipe.
    ['\\|x\\|_2', '$\\Vert x\\Vert_2$'],
    ['\\|', '$\\Vert$'],
    ['\\left\\|v\\right\\|^2', '$\\left\\Vert v\\right\\Vert^2$'],
    ['\\|\\alpha\\| \\|2\\|', '$\\Vert\\alpha\\Vert \\Vert2\\Vert$'],
    // KaTeX reads `@` as part of a control word.
    ['\\|@', '$\\Vert @$'],
    // `\\` is a line break, so the pipe after it is a pipe.
    ['a\\\\|b', '$a\\\\\\|b$'],
    ['a\\\\\\|b', '$a\\\\\\Vert b$'],
    ['|x|', '$\\|x\\|$'],
    ['\\left|x\\middle|y\\right|', '$\\left\\|x\\middle\\|y\\right\\|$'],
    ['\\begin{array}{c|c}a\\end{array}', '$\\begin{array}{c\\|c}a\\end{array}$'],
  ])('keeps the TeX %j one formula', (tex, cell) => {
    expect(written(inlineMath(tex))).toBe(cell);
    expect(gfmRows(toMarkdown(tableOf(inlineMath(tex)))).map((row) => row.length)).toEqual([2, 2]);
  });

  it.each([
    // An even run of backslashes before the pipe, or none, leaves the escape whole.
    ['a|b', '`a\\|b`', 'ccc'],
    ['a\\\\|b', '`a\\\\\\|b`', 'ccccc'],
    ['a\\b|', '`a\\b\\|`', 'cccc'],
    // After an odd run the pipe stands between two spans.
    ['a\\|b', '`a\\`\\|`b`', 'cctc'],
    ['\\|', '`\\`\\|', 'ct'],
    ['grep "a\\|b\\|c|d"', '`grep "a\\`\\|`b\\`\\|`c\\|d"`', 'cccccccctcctcccc'],
    ['a\\\\\\||', '`a\\\\\\`\\|`\\|`', 'cccctc'],
    // The fence and the padding are each span's own.
    ['a`\\|b', '``a`\\``\\|`b`', 'ccctc'],
    ['a\\|`b', '`a\\`\\|`` `b ``', 'cctcc'],
    ['a\\| b ', '`a\\`\\|`  b  `', 'cctccc'],
  ])('keeps the code %j whole', (code, cell, kinds) => {
    expect(written(inlineCode(code))).toBe(cell);
    expect(gfmRows(toMarkdown(tableOf(inlineCode(code)))).at(-1)).toEqual([
      { kinds, text: code },
      { kinds: 'ttt', text: '0.5' },
    ]);
    expect(plain(inlineCode(code))).toBe(code);
  });

  it.each([
    [escapeInline('see https://a.co/x|y.'), 'see https://a.co/x%7Cy.', 'https://a.co/x%7Cy'],
    [escapeInline('www.a.co/|'), 'www.a.co/%7C', 'http://www.a.co/%7C'],
    [link('', 'https://a.co/x|y'), '<https://a.co/x%7Cy>', 'https://a.co/x%7Cy'],
    [link('a|b', 'https://a.co/x|y'), '[a\\|b](https://a.co/x%7Cy)', 'https://a.co/x%7Cy'],
    [link('a', 'https://a.co/x\\|y'), '[a](https://a.co/x\\\\%7Cy)', 'https://a.co/x\\%7Cy'],
  ])('percent-encodes the pipe of the URL in %j', (markdown, cell, url) => {
    expect(written(markdown)).toBe(cell);
    expect(gfmMarkup(toMarkdown(tableOf(markdown)))).toEqual([`link:${url}`, `link:${url}`]);
  });

  it('leaves one a backslash already escapes', () => {
    expect(written('a \\| b')).toBe('a \\| b');
    expect(written('a \\\\| b')).toBe('a \\\\\\| b');
  });

  it('reads as the pipe alone in plain text, in code and TeX too', () => {
    expect(plain('a | b, `c|d`, $|x|$, and [e|f](https://a.co/x|y)')).toBe(
      'a | b, c|d, $|x|$, and e|f',
    );
    expect(plain(inlineMath('\\|x\\|'))).toBe('$\\Vert x\\Vert$');
  });
});

describe('a line break in a table cell', () => {
  it.each(['a\n  b', 'a\r\nb', 'a \r b'])('folds %j into a space', (cell) => {
    expect(written(cell)).toBe('a b');
  });
});

/** What generated text and code are built from: what Markdown gives a meaning, and pipes after backslash runs. */
const CELL_ATOMS = [...ALPHABET, '|', '|', '\\|', '\\\\|', '\\\\\\|', '\\\\\\\\|'];

/**
 * What generated TeX is built from. GFM has no math, so it reads an emphasis marker, a
 * bracket, or a URL in a formula as one wherever the formula stands; none is here.
 */
const TEX_ATOMS = [
  '|',
  '\\|',
  '\\\\|',
  '\\\\\\|',
  '\\left|',
  '\\left\\|',
  '\\middle|',
  '\\right\\|',
  '\\\\',
  '\\',
  '\\{',
  '\\alpha',
  '^2',
  'x',
  '7',
  'é',
  '`',
  '$',
  '<',
];

const CELL_URLS = [
  'https://y.org/a|b',
  'https://y.org/|',
  'https://y.org/a\\|b',
  'https://y.org/a\\\\|b_c',
  'http://z.org/(x|y)',
  'https://y.org/plain',
  'www.q.org/a|b',
  'mailto:a|b@c.org',
  'javascript:alert(1|2)',
];

function some(random: Random, atoms: readonly string[], most: number): string {
  let text = '';
  for (let n = 1 + random.int(most); n > 0; n--) text += random.pick(atoms);
  return text;
}

/** One to four pieces of inline Markdown as the readers write them, nested up to two deep. */
function cellPieces(random: Random, depth = 0): string {
  let markdown = '';
  for (let n = 1 + random.int(4); n > 0; n--) markdown += cellPiece(random, depth);
  return markdown;
}

function cellPiece(random: Random, depth: number): string {
  switch (random.int(depth < 2 ? 8 : 5)) {
    case 0:
    case 1:
      return escapeInline(some(random, CELL_ATOMS, 8));
    case 2:
      return inlineCode(some(random, CELL_ATOMS, 8));
    case 3:
      return inlineMath(some(random, TEX_ATOMS, 6));
    case 4:
      return random.chance(0.5) ? formulaImage(random.pick(CELL_URLS)) : ' ';
    case 5:
      return emphasis(cellPieces(random, depth + 1), random.pick(['*', '**', '~~']));
    default:
      return link(random.chance(0.3) ? '' : cellPieces(random, depth + 1), random.pick(CELL_URLS));
  }
}

/** `\Vert` in a formula, with the space that ends the control word before a letter. */
const NORM = /\\Vert(?: (?=[A-Za-z@]))?/g;

/**
 * A reading to compare: `\Vert` as the pipe GFM reads TeX's `\|` as in a paragraph, a URL's
 * `%7C` as the pipe it encodes, and a pipe right after a backslash of a kind of its own,
 * since it may stand outside its code.
 */
function comparable({ kinds, text }: Reading): Reading {
  const unit = new RegExp(`${NORM.source}|%7C|[\\s\\S]`, 'g');
  const units = [...text.matchAll(unit)].map(({ 0: read, index }) => ({
    char: read.length > 1 ? '|' : read,
    kind: kinds.charAt(index),
  }));
  return {
    kinds: units
      .map(({ char, kind }, i) => (char === '|' && units[i - 1]?.char === '\\' ? '|' : kind))
      .join(''),
    text: units.map(({ char }) => char).join(''),
  };
}

/**
 * The markup GFM's tokenizer reads, as {@link gfmMarkup} lists it: mdast's text pass, left
 * out, links a `www.` after any punctuation on through a formula, and a cell writes some
 * formulas otherwise. Each URL is decoded, since a cell percent-encodes a pipe in one.
 */
function markup(markdown: string): string[] {
  return gfmMarkup(markdown, { textPass: false }).map((found) => {
    try {
      return decodeURIComponent(found);
    } catch {
      return found;
    }
  });
}

/** What differs between `cell` in a row and the same Markdown in a paragraph, as GFM reads each. */
function differences(cell: string): string[] {
  const paragraph = `x ${cell} x`;
  const table = toMarkdown(tableOf(paragraph));
  const rows = gfmRows(table);
  if (rows.length !== 2 || rows.some((row) => row.length !== 2)) return [`rows: ${table}`];
  const problems: string[] = [];
  const expected = comparable(readingOf(parseGfm(paragraph)));
  for (const [at, beside] of ['Value', '0.5'].entries()) {
    const [cellRead, neighbor] = rows[at] as [Reading, Reading];
    if (neighbor.text !== beside) problems.push(`the next cell reads ${neighbor.text}`);
    const read = comparable(cellRead);
    if (read.text !== expected.text) problems.push(`text: ${read.text}`);
    if (read.kinds !== expected.kinds) problems.push(`code: ${read.kinds}`);
  }
  const inTable = markup(table);
  const inParagraph = markup(paragraph);
  if (inTable.join('\n') !== [...inParagraph, ...inParagraph].join('\n'))
    problems.push(`markup: ${inTable.join(', ')}`);
  const text = toText(documentOf({ text: paragraph, type: 'paragraph' })).trimEnd();
  const inRow = plain(paragraph).replace(NORM, '\\|').replaceAll('%7C', '|');
  if (inRow !== text) problems.push(`plain: ${inRow}`);
  return problems;
}

describe('generated cells', () => {
  it.each(SEEDS)('read in a row as they read in a paragraph, seed %i', (seed) => {
    const generated = cases(seeded(seed), 1_500, (random) => collapseInline(cellPieces(random)));
    expect(failures(generated, differences)).toEqual([]);
  });
});

describe('long cells', () => {
  it.each([
    '|',
    '\\',
    '\\|',
    '`\\|',
    '``|`',
    '$|',
    '$\\|$',
    '<https:|',
    '[|',
    '](http:|',
    'https://a.co/|',
    '!https://a_|',
    'www.|',
  ])('are written in time linear in a run of %j', async (run) => {
    await expectLinear((n) => tableOf(`|${run.repeat(n)}`), toMarkdown, { from: 250, to: 64_000 });
  });

  it('fold line breaks in one pass over a long run of spaces', async () => {
    const spaces = ' '.repeat(100_000);
    expect(written(`a${spaces}b\n c`)).toBe(`a${spaces}b c`);
    await expectLinear((n) => tableOf(`a${' '.repeat(n)}b\n c`), toMarkdown, {
      from: 1_000,
      to: 64_000,
    });
  });
});
