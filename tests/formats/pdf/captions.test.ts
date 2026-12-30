/**
 * @fileoverview Which lines of a PDF open a figure's or table's caption, and which only
 * cite one: the separators after a label, a label in regular type, a caption set in bold,
 * and a sentence whose wrapped line opens with a citation.
 * @module tests/formats/pdf/captions.test
 */
import { describe, expect, it } from 'vitest';
import { markCaptions } from '../../../src/formats/pdf/captions.js';
import { parsePdf } from '../../../src/formats/pdf/index.js';
import type { Line } from '../../../src/formats/pdf/layout.js';
import type { Block, FigureBlock, Section, TableBlock } from '../../../src/model/document.js';
import { expectLinear } from '../../linear.js';
import { buildPdf, paragraph, type TextSpec } from './build-pdf.js';

const PROSE = [
  'Scholarly papers are mostly read as PDF files, and a PDF file records where each',
  'piece of text is drawn rather than what that text is, so a reader has to work out',
  'which lines are headings and which of them are running text or a caption instead.',
];

/** A one-page paper: a heading, body prose at 10 pt, then `set` below it. */
async function blocksOf(...set: TextSpec[]): Promise<{ blocks: Block[]; titles: string[] }> {
  const result = await parsePdf(
    buildPdf({
      pages: [
        [
          { font: 'bold', size: 20, text: 'A study of caption lines', x: 72, y: 720 },
          { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 690 },
          ...paragraph(PROSE, { y: 675 }),
          ...set,
          ...paragraph(PROSE, { y: 400 }),
        ],
      ],
    }),
  );
  if (!result.ok) throw new Error(result.error.message);
  const sections: Section[] = [];
  const visit = (list: Section[]) => {
    for (const section of list) {
      sections.push(section);
      visit(section.sections);
    }
  };
  visit(result.document.body);
  return {
    blocks: sections.flatMap((section) => section.blocks),
    titles: sections.flatMap((section) => section.title ?? []),
  };
}

/** The captioned blocks as `label | caption`. */
const captions = (blocks: Block[]) =>
  blocks
    .filter((b): b is FigureBlock | TableBlock => b.type === 'figure' || b.type === 'table')
    .map((b) => `${b.label} | ${b.caption}`);

describe('PDF captions', () => {
  it('opens a caption at a label and a hyphen-minus (#91)', async () => {
    const { blocks } = await blocksOf(
      { text: 'Figura 1 - Muestra por grupos', x: 72, y: 600 },
      { text: 'Table 2- Doses by group', x: 72, y: 560 },
    );
    expect(captions(blocks)).toEqual(['Figura 1 | Muestra por grupos', 'Table 2 | Doses by group']);
  });

  it('leaves a range, a compound, and a cited supplement after a label as prose (#91)', async () => {
    const lines = [
      'Table 1-3 list the doses given to each of the groups in the study we describe.',
      'Fig. 2-4 show the same groups after one week, with the doses left as they were.',
      'Figure 1-figure supplement 1, set beside them, shows the groups at the start.',
    ];
    for (const [i, text] of lines.entries()) {
      const { blocks } = await blocksOf({ text, x: 72, y: 600 - i });
      expect(captions(blocks), text).toEqual([]);
    }
  });

  it('opens a caption at a small label in regular type followed by a capital or a bracket', async () => {
    const { blocks } = await blocksOf(
      { size: 8, text: 'Fig. 1 Sampling sites along the river', x: 72, y: 600 },
      { size: 8, text: 'Fig. 2 (A) The first site. (B) The second site', x: 72, y: 560 },
    );
    expect(captions(blocks)).toEqual([
      'Fig. 1 | Sampling sites along the river',
      'Fig. 2 | (A) The first site. (B) The second site',
    ]);
  });

  it('opens a caption at a small bold label whatever follows it (#97)', async () => {
    const label = (text: string, y: number): TextSpec => ({
      font: 'bold',
      size: 8,
      text,
      x: 72,
      y,
    });
    const { blocks } = await blocksOf(
      label('Fig. 1', 600),
      { size: 8, text: '(Colour on-line) Poles in the plane', x: 98, y: 600 },
      label('Fig. 2', 560),
      { size: 8, text: 'rmpD encodes a protein', x: 98, y: 560 },
      label('Fig. 3', 520),
      { size: 8, text: '17 cities included', x: 98, y: 520 },
    );
    expect(captions(blocks)).toEqual([
      'Fig. 1 | (Colour on-line) Poles in the plane',
      'Fig. 2 | rmpD encodes a protein',
      'Fig. 3 | 17 cities included',
    ]);
  });

  it('keeps a citation that opens a wrapped line in its paragraph', async () => {
    const wrapped = [
      'The dose rose with each week of the study, and the groups that we compare are in',
      'Table 4. Every group kept its dose for a week before the next one was measured, as',
      'Fig. 5. Nothing else changed between the weeks, and no group left before the end.',
    ];
    const { blocks } = await blocksOf(...paragraph(wrapped, { y: 600 }));
    expect(captions(blocks)).toEqual([]);
    expect(blocks.map((b) => 'text' in b && b.text)).toContain(wrapped.join(' '));
  });

  it('reads the bold lines a caption wraps onto as its caption, not as headings', async () => {
    const { blocks, titles } = await blocksOf(
      ...['Table 1. Predicted Concentration Determined', 'Obtained From the Model'].map(
        (text, i): TextSpec => ({ font: 'bold', text, x: 72, y: 600 - i * 12 }),
      ),
    );
    expect(captions(blocks)).toEqual([
      'Table 1 | Predicted Concentration Determined Obtained From the Model',
    ]);
    expect(titles).toEqual(['Introduction']);
  });

  it('reads a label set in italics, and the rows under a table’s (#115)', async () => {
    const small = (text: string, x: number, y: number, font?: TextSpec['font']): TextSpec => ({
      ...(font && { font }),
      size: 8,
      text,
      x,
      y,
    });
    const { blocks } = await blocksOf(
      small('Figure 2.', 72, 620, 'italic'),
      small('Fruit on each tree by', 108, 620),
      small('month', 186, 620, 'italic'),
      small('Table 1', 72, 580, 'italic'),
      small(': Trees in each field', 99, 580),
      ...['Field|Trees', 'North|120', 'South|96'].flatMap((row, i) =>
        row.split('|').map((cell, k) => small(cell, 72 + 120 * k, 566 - 12 * i)),
      ),
    );
    expect(captions(blocks)).toEqual([
      'Figure 2 | Fruit on each tree by *month*',
      'Table 1 | Trees in each field',
    ]);
    expect(blocks.find((block) => block.type === 'table')).toMatchObject({
      rows: [
        ['Field', 'Trees'],
        ['North', '120'],
        ['South', '96'],
      ],
    });
  });

  it('goes on over a full line with a gap in it, where a symbol has no text', async () => {
    const small = (text: string, x: number, y: number) => ({ size: 8, text, x, y });
    const { blocks } = await blocksOf(
      small('Figure 1. Fruit on each tree, counted by hand in every one of the ten', 72, 600),
      small('harvests on trees set in rows (n', 72, 590),
      small('120 to a field) and pruned in the winter', 215, 590),
      small('before the first of them, when none of the trees had flowered yet.', 72, 580),
    );
    expect(captions(blocks)).toEqual([
      'Figure 1 | Fruit on each tree, counted by hand in every one of the ten harvests on trees set in rows (n 120 to a field) and pruned in the winter before the first of them, when none of the trees had flowered yet.',
    ]);
    // Lettering under a caption is no more of it, nor are the rows under a table's.
    for (const label of ['Figure', 'Table']) {
      const { blocks: set } = await blocksOf(
        small(`${label} 1. Fruit on each tree, counted by hand in all of the harvests`, 72, 600),
        small('North field', 72, 590),
        small('South field', 230, 590),
      );
      expect(captions(set)).toEqual([
        `${label} 1 | Fruit on each tree, counted by hand in all of the harvests`,
      ]);
    }
  });

  it('opens a caption at a letter-spaced label, spelled without the spaces', async () => {
    const label = (text: string, y: number): TextSpec => ({ font: 'bold', text, x: 72, y });
    const { blocks } = await blocksOf(
      label('F I G U R E 1 2', 600),
      { text: 'Map of the study area', x: 146, y: 600 },
      label('TA B L E 1', 560),
      { text: 'Sites and their elevation', x: 128, y: 560 },
    );
    expect(captions(blocks)).toEqual([
      'FIGURE 12 | Map of the study area',
      'TABLE 1 | Sites and their elevation',
    ]);
  });

  it('drops the notice that a figure continues, and keeps its caption', async () => {
    const { blocks } = await blocksOf(
      { size: 8, text: 'Figure 1. Continued.', x: 72, y: 600 },
      { size: 8, text: 'Figure 1. Growth of each group over the weeks', x: 72, y: 540 },
    );
    expect(captions(blocks)).toEqual(['Figure 1 | Growth of each group over the weeks']);
    expect(JSON.stringify(blocks)).not.toContain('Continued');
  });

  it('gives a figure the caption text set under its notice on a later page', async () => {
    const small = (text: string, y: number): TextSpec => ({ size: 8, text, x: 72, y });
    const result = await parsePdf(
      buildPdf({
        pages: [
          [
            { font: 'bold', size: 20, text: 'A study of caption lines', x: 72, y: 720 },
            { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 690 },
            ...paragraph(PROSE, { y: 675 }),
            small('Figure 1. Growth of each group', 200),
            small('(A) The first group, by week.', 190),
            ...paragraph(['Each group was weighed once a week.'], { y: 150 }),
          ],
          [
            // The notice can be set larger than the caption it stands for.
            { ...small('Figure 1. Continued', 720), size: 9 },
            small('(B) The second group, by week.', 710),
            small('(C) The third group, by week.', 700),
            ...paragraph(['The groups were fed the same amount.'], { y: 660 }),
          ],
        ],
      }),
    );
    if (!result.ok) throw new Error(result.error.message);
    const blocks = result.document.body.flatMap((section) => section.blocks);
    expect(captions(blocks)).toEqual([
      'Figure 1 | Growth of each group (A) The first group, by week. (B) The second group, by week. (C) The third group, by week.',
    ]);
    expect(blocks.flatMap((b) => (b.type === 'paragraph' ? [b.text] : []))).toEqual([
      PROSE.join(' '),
      'Each group was weighed once a week.',
      'The groups were fed the same amount.',
    ]);
  });

  it('leaves the text under a notice alone when no caption read has its label', async () => {
    const { blocks } = await blocksOf(
      { text: 'Figure 7. Continued', x: 72, y: 600 },
      { text: 'All measurements were made at the same hour.', x: 72, y: 588 },
    );
    expect(captions(blocks)).toEqual([]);
    expect(blocks.map((b) => 'text' in b && b.text)).toContain(
      'All measurements were made at the same hour.',
    );
  });

  it('ends a caption set across two columns on its short last line', async () => {
    const column = (side: string, x: number, y: number) =>
      paragraph(
        Array.from({ length: 8 }, (_, i) => `The ${side} text goes on in its line ${i + 1} here`),
        { x, y },
      );
    const result = await parsePdf(
      buildPdf({
        pages: [
          [
            { font: 'bold', size: 20, text: 'A study of caption lines', x: 72, y: 720 },
            { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 690 },
            ...column('left', 72, 675),
            ...column('right', 320, 675),
            ...paragraph(
              [
                'Figure 1. The groups by week and the share of each that was weighed on the first day, with the days that were left out',
                'of the count shown in grey and the mean of the groups that were weighed twice a day as a line drawn across the bars',
                'of the days.',
              ],
              { leading: 10, size: 8, y: 440 },
            ),
            ...column('next left', 72, 400),
            ...column('next right', 320, 400),
          ],
        ],
      }),
    );
    if (!result.ok) throw new Error(result.error.message);
    const blocks = result.document.body.flatMap((section) => section.blocks);
    expect(captions(blocks)).toEqual([
      expect.stringMatching(/a line drawn across the bars of the days\.$/),
    ]);
    expect(JSON.stringify(blocks)).not.toMatch(/"of the days\./);
  });

  it('decides a page of labels in linear time', async () => {
    const run = { bold: false, italic: false, math: false, size: 10, width: 400, x: 72, y: 0 };
    const page = (text: string) => (n: number) =>
      Array.from({ length: n }, (_, i): Line => {
        const y = -12 * i;
        const cells = [[{ ...run, text, y }]];
        return {
          bold: false,
          cells,
          column: 0,
          math: 0,
          page: 1,
          right: 472,
          size: 10,
          text,
          x: 72,
          y,
        };
      });
    for (const text of ['Figure 1. Title', 'Figure 1', 'Prose'])
      await expectLinear(
        page(text),
        (lines) => markCaptions(lines, { bodySize: 10, leading: 12, lineGap: 12 }),
        {
          from: 1_000,
          to: 64_000,
        },
      );
    // One line whose separator never resolves.
    await expectLinear(
      (n) => page(`Figure 1${' '.repeat(n)}x`)(1),
      (lines) => markCaptions(lines, { bodySize: 10, leading: 12, lineGap: 12 }),
      { from: 5_000, to: 320_000 },
    );
  });
});
