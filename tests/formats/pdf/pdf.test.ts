/**
 * @fileoverview `parsePdf` on synthetic PDFs: title and abstract from the first page,
 * numbered headings, paragraphs, running headers and page numbers dropped, two-column
 * reading order, captioned tables, a figure's panel labels, numbered references and the
 * end matter after them, footnotes by label, text split across runs, metadata fallbacks,
 * and the failures a PDF can report.
 * @module tests/formats/pdf/pdf.test
 */
import { describe, expect, it } from 'vitest';
import { parsePdf } from '../../../src/formats/pdf/index.js';
import { layout } from '../../../src/formats/pdf/layout.js';
import { loadPdf } from '../../../src/formats/pdf/load.js';
import { DEFAULT_BUDGETS } from '../../../src/formats/pdf/parse.js';
import type { Block, ScholarlyDocument, Section } from '../../../src/model/document.js';
import { toMarkdown } from '../../../src/render/markdown.js';
import { toText } from '../../../src/render/text.js';
import { buildPdf, paragraph, type TextSpec } from './build-pdf.js';

async function parse(bytes: Uint8Array): Promise<ScholarlyDocument> {
  const result = await parsePdf(bytes);
  if (!result.ok) throw new Error(`${result.error.reason}: ${result.error.message}`);
  return result.document;
}

function texts(blocks: Block[]): string[] {
  return blocks.flatMap((block) =>
    'text' in block && typeof block.text === 'string' ? [block.text] : [],
  );
}

function outline(sections: Section[]): string[] {
  return sections.flatMap((section) => [
    `${section.label ?? ''} ${section.title ?? ''}`.trim(),
    ...outline(section.sections),
  ]);
}

/** Running header and page number, repeated on every page. */
function furniture(page: number): TextSpec[] {
  return [
    { size: 8, text: 'Journal of Tests 12 (2024)', x: 72, y: 760 },
    { size: 8, text: String(page), x: 300, y: 30 },
  ];
}

const ABSTRACT = [
  'We describe how the layout of a page carries the structure of a paper when the',
  'file itself records none of it, and we show that sizes, weights and spacing are',
  'enough to recover the title, the abstract, the sections and the reference list.',
];

const PAPER = buildPdf({
  pages: [
    [
      ...furniture(1),
      { font: 'bold', size: 20, text: 'A study of layout inference', x: 72, y: 700 },
      { size: 11, text: 'Jane Doe and Richard Roe', x: 72, y: 675 },
      { font: 'bold', size: 12, text: 'Abstract', x: 72, y: 640 },
      ...paragraph(ABSTRACT, { y: 625 }),
      { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 570 },
      ...paragraph(
        [
          'Scholarly papers are mostly read as PDF files, and a PDF file records where',
          'each piece of text is drawn rather than what that text is. A parser has to',
          'work out which lines are headings and which are running text.',
        ],
        { y: 555 },
      ),
      { size: 10, text: 'A second paragraph starts with an indented line and goes', x: 84, y: 519 },
      ...paragraph(['on for another line after that one.'], { y: 507 }),
      { font: 'bold', size: 12, text: '2 Methods', x: 72, y: 470 },
      ...paragraph(
        [
          'We set every page in one column of ten point text, with headings in a',
          'larger bold face and numbers in front of them, as many journals do.',
        ],
        { y: 455 },
      ),
    ],
    [
      ...furniture(2),
      { font: 'bold', size: 10, text: 'Table 1.', x: 72, y: 700 },
      { size: 10, text: 'Measured values by group', x: 113, y: 700 },
      { font: 'bold', size: 10, text: 'Group', x: 72, y: 685 },
      { font: 'bold', size: 10, text: 'Mean', x: 250, y: 685 },
      { font: 'bold', size: 10, text: 'Count', x: 400, y: 685 },
      { size: 10, text: 'Alpha', x: 72, y: 673 },
      { size: 10, text: '1.5', x: 250, y: 673 },
      { size: 10, text: '12', x: 400, y: 673 },
      { size: 10, text: 'Beta', x: 72, y: 661 },
      { size: 10, text: '2.5', x: 250, y: 661 },
      { size: 10, text: '14', x: 400, y: 661 },
      { font: 'bold', size: 12, text: 'References', x: 72, y: 620 },
      ...paragraph(
        [
          '1. Doe J. A first reference about layout. J Tests. 2020;1:1-2. doi:10.1234/abc.1',
          '2. Roe R. A second reference about parsing. J Tests. 2021;2:3-4.',
          '3. Poe E. A third reference about pages. arXiv:2101.00001',
        ],
        { y: 605 },
      ),
    ],
  ],
});

describe('parsePdf', () => {
  it('reads the title, abstract, numbered sections, and paragraphs', async () => {
    const document = await parse(PAPER);
    expect(document.format).toBe('pdf');
    expect(document.metadata.title).toBe('A study of layout inference');
    expect(texts(document.abstracts[0]?.sections[0]?.blocks ?? [])).toEqual([ABSTRACT.join(' ')]);
    expect(outline(document.body)).toEqual(['1 Introduction', '2 Methods']);
    expect(texts(document.body[0]?.blocks ?? [])).toEqual([
      'Scholarly papers are mostly read as PDF files, and a PDF file records where each piece of text is drawn rather than what that text is. A parser has to work out which lines are headings and which are running text.',
      'A second paragraph starts with an indented line and goes on for another line after that one.',
    ]);
    expect(document.diagnostics.quality).toBe('partial');
  });

  it('numbers the abstract’s parts as parts of the first abstract', async () => {
    expect((await parse(PAPER)).abstracts[0]?.sections.map((part) => part.id)).toEqual([
      'abstract-1-1',
    ]);
    const structured = await parse(
      buildPdf({
        pages: [
          [
            { font: 'bold', size: 20, text: 'A study of layout inference', x: 72, y: 700 },
            { font: 'bold', size: 12, text: 'Abstract', x: 72, y: 660 },
            { font: 'bold', size: 10, text: 'Background.', x: 72, y: 645 },
            {
              size: 10,
              text: 'Layout carries the structure of a paper the file omits.',
              x: 136,
              y: 645,
            },
            { font: 'bold', size: 10, text: 'Methods.', x: 72, y: 633 },
            {
              size: 10,
              text: 'We set pages of text in one column and read them back.',
              x: 119,
              y: 633,
            },
            { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 600 },
            ...paragraph(ABSTRACT, { y: 585 }),
          ],
        ],
      }),
    );
    expect(structured.abstracts[0]?.sections.map(({ id, title }) => ({ id, title }))).toEqual([
      { id: 'abstract-1-1', title: 'Background' },
      { id: 'abstract-1-2', title: 'Methods' },
    ]);
  });

  it('drops running headers and page numbers', async () => {
    const markdown = toMarkdown(await parse(PAPER));
    expect(markdown).not.toContain('Journal of Tests');
    expect(markdown).not.toMatch(/^\s*[12]\s*$/m);
  });

  it('keeps the margin lines of a one-page read, dropping only its page number', async () => {
    const page: TextSpec[] = [
      { font: 'bold', size: 20, text: 'A title set near the top edge', x: 72, y: 750 },
      { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 700 },
      ...paragraph(
        Array.from({ length: 14 }, (_, i) => `Body line ${i + 1} of the running text on the page`),
        { y: 214 },
      ),
      // Under the text, inside the frame its lines span, so only the page-number rule drops it.
      { size: 10, text: '1', x: 150, y: 30 },
    ];
    const once = await parse(buildPdf({ pages: [page] }));
    // One page of two read: nothing on it can be shown to repeat.
    const result = await parsePdf(buildPdf({ pages: [page, page] }), { maxPages: 1 });
    if (!result.ok) throw new Error(result.error.message);
    for (const document of [once, result.document]) {
      expect(document.metadata.title).toBe('A title set near the top edge');
      const markdown = toMarkdown(document);
      expect(markdown).toContain('Body line 14 of the running text on the page');
      expect(markdown).not.toMatch(/^\s*1\s*$/m);
    }
  });

  describe('a running footer whose page number joins either half (#83)', () => {
    /**
     * Ten two-column pages with a footer in three parts: its centred page number falls
     * left of the gutter on pages 1–8, where the right column starts at x 360, and right
     * of it on pages 9–10, where it starts at x 306. `extra` adds runs to page 5.
     */
    function footerPaper(extra: TextSpec[] = []): Uint8Array {
      return buildPdf({
        pages: Array.from({ length: 10 }, (_, p): TextSpec[] => [
          ...(p === 0
            ? ([
                { font: 'bold', size: 20, text: 'A study of running footers', x: 72, y: 740 },
                { font: 'bold', size: 12, text: 'Introduction', x: 72, y: 715 },
              ] satisfies TextSpec[])
            : []),
          ...Array.from({ length: 40 }, (_, i): TextSpec[] => [
            {
              size: 10,
              text: `Left column text line ${i} of page ${p + 1} runs on.`,
              x: 72,
              y: 700 - 14 * i,
            },
            {
              size: 10,
              text: `Right column line ${i} of page ${p + 1} goes on.`,
              x: p < 8 ? 360 : 306,
              y: 700 - 14 * i,
            },
          ]).flat(),
          { size: 8, text: 'Journal of Tests | www.example.org', x: 72, y: 30 },
          { size: 8, text: String(p + 1), x: 296, y: 30 },
          { size: 8, text: 'December 2021 | Volume 9 | Article 12', x: 420, y: 30 },
          ...(p === 4 ? extra : []),
        ]),
      });
    }

    /** Each laid-out line in the pages' bottom margin, as `page text`. */
    async function footerLines(bytes: Uint8Array): Promise<string[]> {
      const loaded = await loadPdf(bytes, DEFAULT_BUDGETS);
      if (!('pages' in loaded)) throw new Error(loaded.message);
      return layout(loaded.pages)
        .lines.filter((line) => line.y < 60)
        .map((line) => `${line.page} ${line.text}`);
    }

    it('drops the footer on every page', async () => {
      const paper = footerPaper();
      expect(await footerLines(paper)).toEqual([]);
      const markdown = toMarkdown(await parse(paper));
      expect(markdown).toContain('Right column line 39 of page 10 goes on.');
      expect(markdown).not.toContain('www.example.org');
      expect(markdown).not.toContain('Volume 9');
    });

    it('keeps a margin line holding text beside a repeated cell', async () => {
      expect(
        await footerLines(footerPaper([{ size: 8, text: 'Footer words', x: 215, y: 30 }])),
      ).toEqual(['5 Journal of Tests | www.example.org Footer words 5']);
    });
  });

  it('reads a captioned table with its rows, the bold first row as header', async () => {
    const table = (await parse(PAPER)).body[1]?.blocks.find((block) => block.type === 'table');
    expect(table).toMatchObject({
      caption: 'Measured values by group',
      headerRows: 1,
      label: 'Table 1',
      rows: [
        ['Group', 'Mean', 'Count'],
        ['Alpha', '1.5', '12'],
        ['Beta', '2.5', '14'],
      ],
    });
  });

  describe('a caption labelled in another language (#88)', () => {
    const TABLE_LABELS = ['Tab.', 'Tabel', 'Tabelle', 'Tableau', 'Tabla', 'Tabela', 'Tabella'];
    const FIGURE_LABELS = ['Figuur', 'Abb.', 'Abbildung', 'Figura', 'Gambar'];
    const opening = (top: number): TextSpec[] => [
      {
        font: 'bold',
        size: 20,
        text: 'Captions in the languages of their journals',
        x: 72,
        y: 750,
      },
      { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 720 },
      ...paragraph(
        Array.from(
          { length: 12 },
          (_, i) => `Line ${i + 1} of ordinary running text in the body of the paper.`,
        ),
        { y: top },
      ),
    ];
    /** Each float block's type and label, in reading order. */
    const floats = (document: ScholarlyDocument) =>
      document.body
        .flatMap((section) => section.blocks)
        .flatMap((block) =>
          block.type === 'table' || block.type === 'figure' ? [[block.type, block.label]] : [],
        );
    const expected = (form: (label: string) => string) => [
      ...TABLE_LABELS.map((label) => ['table', form(label)]),
      ...FIGURE_LABELS.map((label) => ['figure', form(label)]),
    ];

    it('opens a table or a figure at its label, Title-case and punctuated or UPPER-case alone', async () => {
      const labels = [...TABLE_LABELS, ...FIGURE_LABELS];
      const titled = await parse(
        buildPdf({
          pages: [
            [
              ...opening(700),
              ...labels.map((label, i) => ({
                text: `${label} 1. A caption set in the language of its journal`,
                x: 72,
                y: 540 - 24 * i,
              })),
            ],
          ],
        }),
      );
      expect(floats(titled)).toEqual(expected((label) => `${label} 1`));
      // A label alone on its line, in capitals, with its caption on the line below.
      const upper = await parse(
        buildPdf({
          pages: [
            [
              ...opening(700),
              ...labels.flatMap((label, i): TextSpec[] => [
                { text: `${label.toUpperCase()} 2`, x: 72, y: 540 - 30 * i },
                { text: 'A caption set under its label', x: 72, y: 528 - 30 * i },
              ]),
            ],
          ],
        }),
      );
      expect(floats(upper)).toEqual(expected((label) => `${label.toUpperCase()} 2`));
    });

    it('leaves prose opening with a label and its number as prose', async () => {
      const prose = [
        'Tabla 1). La GPM se calcula a partir de los datos de cada grupo.',
        'Tabel 3 memperlihatkan hasil pengukuran pada setiap kelompok.',
      ];
      const document = await parse(
        buildPdf({
          pages: [
            [
              ...opening(700),
              ...paragraph([prose[0] as string], { y: 540 }),
              ...paragraph([prose[1] as string], { y: 510 }),
            ],
          ],
        }),
      );
      expect(floats(document)).toEqual([]);
      expect(texts(document.body[0]?.blocks ?? [])).toEqual(expect.arrayContaining(prose));
    });

    it('keeps a caption set right of the text frame as page content', async () => {
      const document = await parse(
        buildPdf({
          pages: [[...opening(700), { text: 'Gambar 4. Peta lokasi penelitian', x: 420, y: 540 }]],
        }),
      );
      expect(floats(document)).toEqual([['figure', 'Gambar 4']]);
    });
  });

  it('splits a numbered reference list and reads identifiers', async () => {
    const { references } = await parse(PAPER);
    expect(references.map((reference) => reference.label)).toEqual(['1', '2', '3']);
    expect(references[0]).toMatchObject({
      doi: '10.1234/abc.1',
      text: expect.stringMatching(/^Doe J\. A first reference/),
    });
    expect(references[2]).toMatchObject({ arxiv: '2101.00001' });
  });

  it('reads headings neither numbered nor named when only the back matter is', async () => {
    const document = await parse(
      buildPdf({
        pages: [
          [
            {
              font: 'bold',
              size: 20,
              text: 'How RNA shapes the condensates it joins',
              x: 72,
              y: 720,
            },
            { size: 9, text: 'Jane Doe and Richard Roe', x: 72, y: 695 },
            { font: 'bold', size: 12, text: 'RNA AS A SCAFFOLD FOR CONDENSATES', x: 72, y: 660 },
            ...paragraph(
              [
                'Condensates form where many weak contacts add up, and RNA supplies many of',
                'them at once, so a long transcript can hold a whole droplet together.',
              ],
              { y: 645 },
            ),
            { font: 'bold', size: 12, text: 'Modified RNA as a Switch', x: 72, y: 610 },
            ...paragraph(
              ['A methyl group on one base changes which proteins the transcript can bind.'],
              { y: 595 },
            ),
            { font: 'bold', size: 12, text: 'FUNDING', x: 72, y: 560 },
            ...paragraph(['This work was supported by a grant from a research council.'], {
              y: 545,
            }),
          ],
        ],
      }),
    );
    expect(outline(document.body)).toEqual([
      'RNA AS A SCAFFOLD FOR CONDENSATES',
      'Modified RNA as a Switch',
    ]);
    expect(outline(document.back)).toEqual(['FUNDING']);
  });

  it('reads prose with no heading before the reference list as an untitled body section', async () => {
    const report = [
      'The symposium on historical word formation took place over two days in Munich,',
      'and brought together researchers who study how English words were built.',
    ];
    const talks = [
      'The first talk traced imitative words in the oldest texts, and the second asked',
      'whether a corpus of glosses can show which of them were coined by their scribes.',
    ];
    const document = await parse(
      buildPdf({
        pages: [
          [
            { font: 'bold', size: 20, text: 'Conference report on word formation', x: 72, y: 720 },
            ...paragraph(report, { y: 680 }),
            ...paragraph(talks, { y: 640 }),
            { font: 'bold', size: 12, text: 'References', x: 72, y: 600 },
            ...paragraph(['1. Doe J. Imitative words in early English. J Tests. 2020;1:1-2.'], {
              y: 585,
            }),
          ],
        ],
      }),
    );
    expect(document.body).toMatchObject([{ kind: 'body' }]);
    expect(document.body[0]).not.toHaveProperty('title');
    expect(texts(document.body[0]?.blocks ?? []).join(' ')).toBe(
      `${report.join(' ')} ${talks.join(' ')}`,
    );
    expect(document.references).toHaveLength(1);
    expect(document.diagnostics.warnings.map((warning) => warning.code)).not.toContain('no-body');
  });

  it('reads an abstract set in small type as the whole of the first column', async () => {
    const body = Array.from({ length: 14 }, (_, i) => `Body line ${i + 1} of the introduction`);
    const document = await parse(
      buildPdf({
        pages: [
          [
            { font: 'bold', size: 20, text: 'A study of layout inference', x: 72, y: 740 },
            ...paragraph(
              [
                'Abstract. Layout carries structure',
                'when a file records none of it, and',
                'sizes, weights and spacing recover',
                'the title, abstract and sections.',
              ],
              { leading: 11, size: 9, y: 690 },
            ).map((spec) => ({ ...spec, font: 'bold' as const })),
            ...paragraph(['Index Terms: layout, parsing, reading order.'], { size: 9, y: 640 }),
            ...paragraph(['Manuscript received 16 November 2022.'], { size: 8, y: 120 }),
            { size: 10, text: 'I. INTRODUCTION', x: 320, y: 690 },
            ...paragraph(body, { x: 320, y: 675 }),
          ],
          [...paragraph(body, { y: 700 }), ...paragraph(body, { x: 320, y: 700 })],
        ],
      }),
    );
    expect(document.abstracts[0]?.sections).toMatchObject([
      { blocks: [{ text: expect.stringMatching(/^Layout carries structure when a file/) }] },
    ]);
    expect(document.abstracts[0]?.sections[0]?.title).toBeUndefined();
    expect(document.metadata.keywords).toEqual(['layout', 'parsing', 'reading order']);
    expect(outline(document.body)).toEqual(['I. INTRODUCTION']);
  });

  it('reads a two-column page left column first', async () => {
    const left = Array.from(
      { length: 8 },
      (_, i) => `Left column line ${i + 1} of the first part${i === 7 ? '.' : ''}`,
    );
    const right = Array.from(
      { length: 8 },
      (_, i) => `${i === 0 ? 'Right' : 'right'} column line ${i + 1} of the second part`,
    );
    const document = await parse(
      buildPdf({
        pages: [
          [
            { font: 'bold', size: 20, text: 'Two columns of running text', x: 72, y: 720 },
            { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 660 },
            ...paragraph(left, { y: 640 }),
            ...paragraph(right, { x: 320, y: 640 }),
          ],
        ],
      }),
    );
    const [first, second] = texts(document.body[0]?.blocks ?? []);
    expect(first).toMatch(/^Left column line 1 .* Left column line 8 of the first part\.$/);
    expect(second).toMatch(/^Right column line 1 .* right column line 8 of the second part$/);
  });

  it.each([
    ['a decimal', 'significant at p < 0.05', 1],
    ['a section number', 'described in Table 1.2', 1],
    ['a citation number after a full stop', 'as reported in Sweden.19', 2],
  ])(
    'runs a paragraph on into the next column after %s unless it ends a sentence',
    async (_, end, count) => {
      const left = Array.from({ length: 8 }, (_, i) =>
        i === 7 ? `It was ${end}` : `Left column line ${i + 1} of the first part`,
      );
      const right = Array.from({ length: 8 }, (_, i) => `Then column line ${i + 1} goes on`);
      const document = await parse(
        buildPdf({
          pages: [
            [
              { font: 'bold', size: 20, text: 'Two columns of running text', x: 72, y: 720 },
              { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 660 },
              ...paragraph(left, { y: 640 }),
              ...paragraph(right, { x: 320, y: 640 }),
            ],
          ],
        }),
      );
      expect(texts(document.body[0]?.blocks ?? [])).toHaveLength(count);
    },
  );

  describe('a first-page margin column', () => {
    const ABSTRACT_LINES = [
      'Phase separation is the driving force behind formation of various biomolecular',
      'condensates, which sub-compartmentalize certain cellular components in a',
      'membraneless manner to orchestrate numerous biological processes. Many are',
      'composed of proteins and RNAs. While the features and functions of proteins are',
      'well studied, less attention was paid to the other essential component RNAs.',
      'Here, we describe how RNA contributes to the biogenesis and dissolution of',
      'condensates as a multivalence providing scaffold for proteins and RNA to undergo',
      'phase separation in cells of many kinds and in many settings of interest.',
    ];
    const SIDEBAR = [
      'Edited by:',
      'Eiichiro Mori,',
      'Nara Medical University, Japan',
      'Reviewed by:',
      'Dan Ohtan Wang,',
      'RIKEN Center for Biosystems',
      'Kensuke Ninomiya,',
      'Osaka University, Japan',
      '*Correspondence:',
      'Xiaodong Cheng',
      'Specialty section:',
      'This article was submitted to',
      'Cell Growth and Division, a',
      'section of the journal',
    ];
    /** A second page of single-column prose, so the body size and frame are the paper's. */
    const SECOND = paragraph(
      Array.from(
        { length: 40 },
        () => 'The body goes on over a second page of running prose set wide.',
      ),
      { size: 9.5, y: 720 },
    );

    it('reads a sidebar beside the abstract apart, keeping the whole abstract and the first section', async () => {
      const document = await parse(
        buildPdf({
          pages: [
            [
              {
                font: 'bold',
                size: 20,
                text: 'Modulation of Phase Separation by RNA',
                x: 190,
                y: 720,
              },
              {
                size: 10,
                text: 'Yingfeng Su, Yasen Maimaitiyiming, Lingfang Wang',
                x: 190,
                y: 690,
              },
              ...paragraph(ABSTRACT_LINES, { leading: 14, x: 190, y: 640 }),
              ...paragraph(SIDEBAR, { leading: 10, size: 7, x: 50, y: 626 }),
              { font: 'bold', size: 12, text: 'INTRODUCTION', x: 190, y: 500 },
              ...paragraph(
                Array.from(
                  { length: 12 },
                  (_, i) =>
                    `Line ${i + 1} of the introduction, set in the body size across the measure.`,
                ),
                { size: 9.5, x: 190, y: 480 },
              ),
            ],
            SECOND,
          ],
        }),
      );
      expect(texts(document.abstracts[0]?.sections[0]?.blocks ?? [])).toEqual([
        ABSTRACT_LINES.join(' '),
      ]);
      expect(outline(document.body)[0]).toBe('INTRODUCTION');
      expect(toMarkdown(document)).not.toMatch(/Edited by|Reviewed by|submitted to|Ninomiya/);
    });

    it('keeps whole the rows of a small table whose first column ends near the left margin', async () => {
      const prose = (count: number, y: number) =>
        paragraph(
          Array.from(
            { length: count },
            () =>
              'Running prose of the paper set across the whole measure of a single column page.',
          ),
          { y },
        );
      const rows = Array.from({ length: 8 }, (_, i) => [
        { size: 8, text: `Sample group ${i + 1}`, x: 72, y: 500 - i * 11 },
        {
          size: 8,
          text: `${i + 1}.5 mg per litre of buffer at the start of the assay`,
          x: 220,
          y: 500 - i * 11,
        },
        { size: 8, text: `${i + 12}`, x: 480, y: 500 - i * 11 },
      ]).flat();
      const document = await parse(
        buildPdf({
          pages: [
            [
              { font: 'bold', size: 18, text: 'A Single Column Paper With A Table', x: 72, y: 720 },
              { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 700 },
              ...prose(12, 680),
              { font: 'bold', size: 8, text: 'Table 1.', x: 72, y: 515 },
              { size: 8, text: 'Concentrations by group', x: 106, y: 515 },
              ...rows,
              ...prose(10, 400),
            ],
            SECOND,
          ],
        }),
      );
      const table = document.body[0]?.blocks.find((block) => block.type === 'table');
      expect(table).toMatchObject({ label: 'Table 1' });
      expect(table && 'rows' in table ? table.rows : []).toEqual(
        Array.from({ length: 8 }, (_, i) => [
          `Sample group ${i + 1}`,
          `${i + 1}.5 mg per litre of buffer at the start of the assay`,
          `${i + 12}`,
        ]),
      );
    });
  });

  it('reads a figure’s panel labels as text, and a lettered subsection as a heading', async () => {
    const prose = 'Prose of the introduction runs across the page in ordinary body text here.';
    const body = (top: number, count: number): TextSpec[] =>
      paragraph(Array(count).fill(prose), { leading: 14, y: top });
    const page = (rest: TextSpec[]) =>
      buildPdf({
        pages: [
          [
            { font: 'bold', size: 20, text: 'A Study of Panel Labels in Documents', x: 72, y: 750 },
            { font: 'bold', size: 12, text: 'Introduction', x: 72, y: 700 },
            ...body(675, 6),
            ...rest,
          ],
        ],
      });
    const panels = await parse(
      page([
        { font: 'bold', size: 10, text: 'A) Pathway one', x: 72, y: 560 },
        { font: 'bold', size: 10, text: 'B)', x: 72, y: 420 },
        { size: 10, text: 'Figure 1. The two pathways and their genes.', x: 72, y: 300 },
        ...body(270, 3),
      ]),
    );
    expect(outline(panels.body)).toEqual(['Introduction']);
    expect(toMarkdown(panels)).toContain('\n\nA) Pathway one\n\n');
    const lettered = await parse(
      page([{ font: 'bold', size: 10, text: '(a) Background', x: 72, y: 560 }, ...body(540, 4)]),
    );
    expect(outline(lettered.body)).toEqual(['Introduction', '(a) Background']);
  });

  it('reads a wrapped bold heading whole when a ligature in it is set in a regular font', async () => {
    const body = (y: number) =>
      paragraph(
        [
          'Body text of the section runs across the page in ordinary type here,',
          'and it goes on for a second line of the same paragraph before it ends.',
          'A third line closes the paragraph with a full stop at its end here.',
        ],
        { y },
      );
    // `Modi`, `fi`, `cation…` at their 12 pt Helvetica widths, as pdf.js reports a ligature
    // drawn from a regular font; or the same text as one bold run.
    const rest = 'cation of Page Layout Modulates Phase';
    for (const opening of [
      [{ font: 'bold', size: 12, text: `Modifi${rest}`, x: 72, y: 520 }],
      [
        { font: 'bold', size: 12, text: 'Modi', x: 72, y: 520 },
        { size: 12, text: 'fi', x: 99.996, y: 520 },
        { font: 'bold', size: 12, text: rest, x: 105.996, y: 520 },
      ],
    ] satisfies TextSpec[][]) {
      const document = await parse(
        buildPdf({
          pages: [
            [
              { font: 'bold', size: 20, text: 'A study of layout inference', x: 72, y: 720 },
              { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 680 },
              ...body(664),
              { font: 'bold', size: 12, text: 'Prior Work on Layout', x: 72, y: 610 },
              ...body(596),
              ...opening,
              { font: 'bold', size: 12, text: 'Separation', x: 72, y: 506 },
              ...body(494),
            ],
          ],
        }),
      );
      expect(toMarkdown(document).match(/^#+ .*$/gm)).toEqual([
        '# A study of layout inference',
        '## 1 Introduction',
        '## Prior Work on Layout',
        '## Modification of Page Layout Modulates Phase Separation',
      ]);
    }
  });

  it('reads a wrapped bold heading whole when its quote marks are regular or it opens with a lower-case symbol (#84)', async () => {
    const body = (y: number) =>
      paragraph(
        [
          'Body text of the section runs across the page in plain type,',
          'and goes on for a second line of the paragraph before it ends.',
          'A third line closes the paragraph with a stop at its end.',
        ],
        { y },
      );
    // `m`, a raised `6`, and `A Acts as a`, then `“Beacon”` with its marks in the regular
    // face, each run at its Helvetica width and the bold word space (3.336) before `“` and `to`.
    const document = await parse(
      buildPdf({
        pages: [
          [
            { font: 'bold', size: 20, text: 'A study of layout inference', x: 72, y: 720 },
            { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 680 },
            ...body(664),
            { font: 'bold', size: 12, text: 'm', x: 72, y: 610 },
            { font: 'bold', size: 8, text: '6', x: 82.668, y: 614 },
            { font: 'bold', size: 12, text: 'A Acts as a', x: 87.116, y: 610 },
            { size: 12, text: '“', x: 155.144, y: 610 },
            { font: 'bold', size: 12, text: 'Beacon', x: 159.14, y: 610 },
            { size: 12, text: '”', x: 202.484, y: 610 },
            { font: 'bold', size: 12, text: 'to Recruit Reader', x: 209.816, y: 610 },
            { font: 'bold', size: 12, text: 'Proteins', x: 72, y: 596 },
            ...body(582),
            { font: 'italic', size: 12, text: 'Myocardial metabolism', x: 72, y: 530 },
            ...body(516),
          ],
        ],
      }),
    );
    expect(toMarkdown(document).match(/^#+ .*$/gm)).toEqual([
      '# A study of layout inference',
      '## 1 Introduction',
      '## m^6A Acts as a “Beacon” to Recruit Reader Proteins',
      '### Myocardial metabolism',
    ]);
  });

  it('ends a reference list at end matter opened by a bold back-matter label, whole or split', async () => {
    const opening: TextSpec[] = [
      { font: 'bold', size: 20, text: 'A study of layout inference in papers', x: 72, y: 720 },
      { font: 'bold', size: 12, text: 'Introduction', x: 72, y: 680 },
      ...paragraph(
        Array.from(
          { length: 30 },
          (_, i) => `Line ${i + 1} of ordinary running text in the paper.`,
        ),
        { y: 660 },
      ),
    ];
    // Entries under a hanging indent, or numbered, set in 8 pt; then two paragraphs that open
    // with a bold run-in label, and a licence.
    const list = (numbered: boolean): TextSpec[] =>
      ['Adams', 'Baker', 'Clark', 'Davis', 'Evans', 'Zhou'].flatMap((name, i) => [
        {
          size: 8,
          text: `${numbered ? `${i + 1}. ` : ''}${name}, K. I., and Pan, T. (2016). A title about RNA that runs`,
          x: 72,
          y: 700 - 31 * i,
        },
        {
          size: 8,
          text: 'over two lines and a third one. J. Mol. Biol. 428, 822-833.',
          x: 81,
          y: 690 - 31 * i,
        },
        { size: 8, text: `doi:10.1016/j.jmb.2015.08.${i}`, x: 81, y: 680 - 31 * i },
      ]);
    /**
     * A bold label, whole or as pdf.js reports a ligature or apostrophe set in a regular
     * font: bold, regular, and bold runs abutting, each at its 8 pt Helvetica width.
     */
    const label = (
      split: boolean,
      y: number,
      [head, joint, tail]: [string, string, string],
      [headWidth, jointWidth]: [number, number],
    ): TextSpec[] =>
      split
        ? [
            { font: 'bold', size: 8, text: head, x: 72, y },
            { size: 8, text: joint, x: 72 + headWidth, y },
            { font: 'bold', size: 8, text: tail, x: 72 + headWidth + jointWidth, y },
          ]
        : [{ font: 'bold', size: 8, text: head + joint + tail, x: 72, y }];
    const endMatter = (split: boolean): TextSpec[] => [
      ...label(split, 500, ['Con', 'fl', 'ict of Interest:'], [15.552, 4]),
      {
        size: 8,
        text: 'The authors declare that the research was conducted in the',
        x: 147.3,
        y: 500,
      },
      { size: 8, text: 'absence of any commercial or financial relationships.', x: 72, y: 490 },
      ...label(split, 476, ['Publisher', "'", 's Note:'], [36.456, 1.528]),
      {
        size: 8,
        text: 'All claims expressed in this article are solely those of the',
        x: 139.5,
        y: 476,
      },
      {
        size: 8,
        text: 'authors and do not necessarily represent those of the publisher.',
        x: 72,
        y: 466,
      },
      {
        size: 8,
        text: 'Copyright (c) 2021 the authors. This is an open-access article.',
        x: 72,
        y: 452,
      },
    ];
    for (const [numbered, split] of [
      [false, false],
      [true, false],
      [false, true],
      [true, true],
    ] as const) {
      const document = await parse(
        buildPdf({
          pages: [
            opening,
            [
              { font: 'bold', size: 12, text: 'References', x: 72, y: 720 },
              ...list(numbered),
              ...endMatter(split),
            ],
          ],
        }),
      );
      expect(document.references).toHaveLength(6);
      expect(document.references.at(-1)?.text).toMatch(
        /^Zhou, K\. I\., .* 822-833\. doi:10\.1016\/j\.jmb\.2015\.08\.5$/,
      );
      expect(document.back.map(({ kind, title }) => ({ kind, title }))).toEqual([
        { kind: 'declarations', title: 'Conflict of Interest' },
        { kind: 'notes', title: "Publisher's Note" },
      ]);
      expect(texts(document.back[0]?.blocks ?? [])).toEqual([
        'The authors declare that the research was conducted in the absence of any commercial or financial relationships.',
      ]);
    }
  });

  it('keeps a bold author name inside a reference list as a reference', async () => {
    const opening = paragraph(
      Array.from({ length: 8 }, (_, i) => `Line ${i + 1} of ordinary running text in the paper.`),
      { y: 680 },
    );
    // Each label's width in 10 pt Helvetica Bold: the entry's text follows a word space after it.
    for (const [author, width] of [
      ['Funder DC:', 54.4],
      ['Funder, D. C.:', 65.6],
      ['Funder D. C.', 59.5],
    ] as const) {
      const document = await parse(
        buildPdf({
          pages: [
            [
              {
                font: 'bold',
                size: 20,
                text: 'A study of layout inference in papers',
                x: 72,
                y: 740,
              },
              { font: 'bold', size: 12, text: 'Introduction', x: 72, y: 700 },
              ...opening,
              { font: 'bold', size: 12, text: 'References', x: 72, y: 560 },
              { size: 10, text: '[1] Smith A. First. Journal 2020.', x: 72, y: 540 },
              { size: 10, text: '[2] Jones B. Second. Journal 2021.', x: 72, y: 528 },
              { size: 10, text: '[3] Brown C. Third. Journal 2022.', x: 72, y: 516 },
              { font: 'bold', size: 10, text: author, x: 72, y: 504 },
              { size: 10, text: 'Fourth paper. Journal 2023.', x: 72 + width + 3, y: 504 },
            ],
          ],
        }),
      );
      expect(document.references.at(-1)?.text).toMatch(
        /Third\. Journal 2022\. .*Fourth paper\. Journal 2023\.$/,
      );
      expect(document.back).toEqual([]);
    }
  });

  it('ends a bold label at regular text set a word space apart from it', async () => {
    const opening = paragraph(
      Array.from({ length: 8 }, (_, i) => `Line ${i + 1} of ordinary running text in the paper.`),
      { y: 680 },
    );
    // Bold and regular 10 pt Helvetica runs at their widths: a regular run spaced from the
    // bold on both sides, one abutting the bold before it but spaced from the bold after,
    // and one spaced from the bold before it but abutting the bold after. Each ends the
    // label before `Interest:`, so no line reads as end matter.
    for (const runs of [
      [
        { font: 'bold', text: 'Conflict', x: 72 },
        { text: 'of', x: 112 },
        { font: 'bold', text: 'Interest:', x: 123.12 },
        { text: 'Fourth paper. Journal 2023.', x: 165.35 },
      ],
      [
        { font: 'bold', text: 'Con', x: 72 },
        { text: 'fl', x: 91.44 },
        { font: 'bold', text: 'ict of Interest:', x: 99.22 },
        { text: 'Fourth paper. Journal 2023.', x: 168.12 },
      ],
      [
        { font: 'bold', text: 'Conflict of', x: 72 },
        { text: 'Interest', x: 124.22 },
        { font: 'bold', text: ':', x: 157.57 },
        { text: 'Fourth paper. Journal 2023.', x: 163.68 },
      ],
    ] as const) {
      const document = await parse(
        buildPdf({
          pages: [
            [
              {
                font: 'bold',
                size: 20,
                text: 'A study of layout inference in papers',
                x: 72,
                y: 740,
              },
              { font: 'bold', size: 12, text: 'Introduction', x: 72, y: 700 },
              ...opening,
              { font: 'bold', size: 12, text: 'References', x: 72, y: 560 },
              { size: 10, text: '[1] Smith A. First. Journal 2020.', x: 72, y: 540 },
              { size: 10, text: '[2] Jones B. Second. Journal 2021.', x: 72, y: 528 },
              { size: 10, text: '[3] Brown C. Third. Journal 2022.', x: 72, y: 516 },
              ...runs.map((run) => ({ ...run, size: 10, y: 504 })),
            ],
          ],
        }),
      );
      expect(document.references.at(-1)?.text).toMatch(/Fourth paper\. Journal 2023\.$/);
      expect(document.back).toEqual([]);
    }
  });

  it('keeps a footnote set below the text, by its label', async () => {
    const prose = 'Prose of the introduction runs across the page in ordinary body text here.';
    const opening = (heading: string): TextSpec[] => [
      { font: 'bold', size: 12, text: heading, x: 72, y: 700 },
      ...paragraph(Array(6).fill(prose), { leading: 14, y: 675 }),
    ];
    const first: TextSpec[] = [
      { font: 'bold', size: 20, text: 'A Study of Footnotes in Portable Documents', x: 72, y: 750 },
      ...opening('Introduction'),
      { size: 8, text: '1 This substantive footnote gives additional information.', x: 72, y: 80 },
    ];
    const document = await parse(buildPdf({ pages: [first] }));
    expect(document.footnotes).toEqual([
      { label: '1', text: 'This substantive footnote gives additional information.' },
    ]);
    expect(toMarkdown(document)).toContain(
      '## Footnotes\n\n- **1** This substantive footnote gives additional information.\n',
    );
    expect(toText(document)).toContain('This substantive footnote gives additional information.');
    expect(texts(document.body[0]?.blocks ?? []).join(' ')).not.toContain('substantive');

    // A label set small and raised above its note, on a later page.
    const raised = await parse(
      buildPdf({
        pages: [
          first,
          [
            ...opening('Methods'),
            { size: 5, text: '2', x: 72, y: 83 },
            { size: 8, text: 'A second note, set under a raised label.', x: 75, y: 80 },
          ],
        ],
      }),
    );
    expect(raised.footnotes).toEqual([
      { label: '1', text: 'This substantive footnote gives additional information.' },
      { label: '2', text: 'A second note, set under a raised label.' },
    ]);
  });

  it('leaves a labelled affiliation at the foot of the first page out of the footnotes', async () => {
    const document = await parse(
      buildPdf({
        pages: [
          [
            { font: 'bold', size: 20, text: 'A Study of Footnotes in Documents', x: 72, y: 750 },
            { font: 'bold', size: 12, text: 'Introduction', x: 72, y: 700 },
            ...paragraph(Array(6).fill('Prose of the introduction runs across the page here.'), {
              leading: 14,
              y: 675,
            }),
            { size: 5, text: '1', x: 72, y: 83 },
            {
              size: 8,
              text: 'Department of Physics, University of Somewhere, Country.',
              x: 75,
              y: 80,
            },
          ],
        ],
      }),
    );
    expect(document.footnotes).toEqual([]);
    expect(toMarkdown(document)).not.toContain('Department of Physics');
  });

  describe('at the foot of a first page set larger than most of the document', () => {
    // Advanced Science: 9 pt text over the authors' addresses at the 8 pt of the methods.
    const opening: TextSpec[] = [
      { font: 'bold', size: 20, text: 'A Study of Addresses in Documents', x: 72, y: 750 },
      { font: 'bold', size: 12, text: 'Introduction', x: 72, y: 700 },
      ...paragraph(Array(8).fill('Prose of the introduction runs across the page here.'), {
        leading: 14,
        size: 9,
        y: 675,
      }),
    ];
    const methods: TextSpec[] = [
      { font: 'bold', size: 10, text: 'Methods', x: 72, y: 720 },
      ...paragraph(Array(50).fill('Methods are set small and run on across the page for long.'), {
        size: 8,
        y: 700,
      }),
    ];
    const foot = async (lines: string[], size = 8) => {
      const document = await parse(
        buildPdf({
          pages: [[...opening, ...paragraph(lines, { leading: 10, size, y: 120 })], methods],
        }),
      );
      return texts(document.body.flatMap((section) => section.blocks)).join('\n');
    };

    it('leaves out the authors’ addresses, set as small as the document’s text', async () => {
      const read = await foot([
        'A. Reader, B. Writer',
        'School of Physics',
        'University of Somewhere, Country',
        'E-mail: a.reader@example.org',
      ]);
      expect(read).toContain('Prose of the introduction');
      expect(read).not.toMatch(/B\. Writer|School of Physics|example\.org/);
      // Text that names no institution or address is the paper's.
      expect(await foot(['A last remark on the trials', 'is set small under the text.'])).toContain(
        'A last remark on the trials is set small under the text.',
      );
    });

    it('leaves out a DOI on a line of its own under them, in the text’s size', async () => {
      const read = await foot(['https://doi.org/10.1002/advs.202400001'], 9);
      expect(read).toContain('Prose of the introduction');
      expect(read).not.toContain('advs.202400001');
      // A sentence that ends on one is text.
      expect(await foot(['Data are at https://doi.org/10.1002/advs.202400001'], 9)).toContain(
        'advs.202400001',
      );
    });
  });

  it('writes no link, tag, or image from text split across a regular and a bold run', async () => {
    // `[click]` is 25 points wide and `<` 5.84 in 10 pt Helvetica: the bold run abuts each.
    const split = (x: number, y: number, size = 10): TextSpec[] => [
      { size, text: '[click]', x, y },
      { font: 'bold', size, text: '(javascript:alert(1)) and', x: x + 2.5 * size, y },
      { size, text: '<', x: x + 2.5 * size + 125, y },
      { font: 'bold', size, text: 'img src=x onerror=alert(1)>', x: x + 3.084 * size + 125, y },
    ];
    const document = await parse(
      buildPdf({
        pages: [
          [
            { font: 'bold', size: 20, text: 'A Study of Split Runs in Documents', x: 72, y: 750 },
            { font: 'bold', size: 12, text: 'Introduction', x: 72, y: 700 },
            ...paragraph(Array(6).fill('Prose of the introduction runs across the page here.'), {
              y: 680,
            }),
            ...split(72, 608),
            { size: 5, text: '1', x: 72, y: 83 },
            ...split(76, 80, 8),
          ],
          [
            { font: 'bold', size: 12, text: 'References', x: 72, y: 700 },
            { size: 10, text: '[1] Smith A. First. Journal 2020.', x: 72, y: 680 },
            { size: 10, text: '[2] Jones B. Second. Journal 2021.', x: 72, y: 668 },
            { size: 10, text: '[3]', x: 72, y: 656 },
            ...split(88, 656),
          ],
        ],
      }),
    );
    const safe = '[click\\](javascript:alert(1)) and \\<img src=x onerror=alert(1)>';
    expect(texts(document.body[0]?.blocks ?? []).at(-1)).toContain(safe);
    expect(document.footnotes).toEqual([{ label: '1', text: safe }]);
    expect(document.references[2]).toMatchObject({ label: '3', text: safe });
  });

  it('keeps a superscript inside the title and its italics, leaving out a label and a note mark beside it (#85)', async () => {
    // Each run at its Helvetica width: the label `OPEN` opens the first line, a raised `6` sits
    // between title-size runs, and a raised note mark closes the second line.
    const document = await parse(
      buildPdf({
        pages: [
          [
            { font: 'bold', size: 14, text: 'OPEN', x: 72, y: 720 },
            { font: 'bold', size: 20, text: 'A glimpse on N', x: 115.676, y: 720 },
            { font: 'bold', size: 13, text: '6', x: 261.256, y: 727 },
            { font: 'bold', size: 20, text: '-Methyladenosine', x: 268.484, y: 720 },
            { font: 'bold', size: 20, text: 'at $5 a genome in', x: 72, y: 696 },
            { font: 'italic', size: 20, text: 'Anthoxanthum nitens', x: 245.4, y: 696 },
            { font: 'bold', size: 12, text: '*', x: 433.28, y: 703 },
            { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 650 },
            ...paragraph(ABSTRACT, { y: 635 }),
          ],
        ],
      }),
    );
    const title = 'A glimpse on N^6-Methyladenosine at \\$5 a genome in *Anthoxanthum nitens*';
    expect(document.metadata.title).toBe(title);
    expect(toMarkdown(document).split('\n')[0]).toBe(`# ${title}`);
  });

  it('falls back to the Info title, but not to a word processor placeholder', async () => {
    const body = paragraph(
      Array.from(
        { length: 6 },
        () => 'Body text with no title set larger than the rest of the page.',
      ),
      { y: 700 },
    );
    const titled = await parse(
      buildPdf({ info: { Title: 'A title from the document information' }, pages: [body] }),
    );
    expect(titled.metadata.title).toBe('A title from the document information');

    const placeholder = await parse(
      buildPdf({ info: { Title: 'Microsoft Word - draft.docx' }, pages: [body] }),
    );
    expect(placeholder.metadata.title).toBeUndefined();
    expect(placeholder.diagnostics.warnings.map((warning) => warning.code)).toContain('no-title');
  });

  describe('text drawn outside its clip (#96)', () => {
    /** The texts of the runs a page of clipped text is read as. */
    const shown = async (page: TextSpec[]) => {
      const loaded = await loadPdf(buildPdf({ pages: [page] }), DEFAULT_BUDGETS);
      if (!('pages' in loaded)) throw new Error(loaded.message);
      return loaded.pages[0]?.runs.map((run) => run.text);
    };
    const clip: TextSpec['clip'] = [100, 300, 300, 400];

    it('is dropped, and text its clip shows whole or in part is kept', async () => {
      expect(
        await shown([
          { clip, text: 'inside', x: 150, y: 350 },
          { clip, text: 'runs into the left side', x: 40, y: 350 },
          { clip, text: 'reaches up over the lower edge', x: 150, y: 295 },
          { clip, text: 'left of it', x: 40, y: 380 },
          { clip, text: 'below it', x: 150, y: 285 },
          { clip, text: 'above it', x: 150, y: 405 },
          { clip, text: 'far below it', x: 150, y: 100 },
        ]),
      ).toEqual(['inside', 'runs into the left side', 'reaches up over the lower edge']);
    });

    it('is kept in a font whose glyphs hang into the clip from an origin above it', async () => {
      expect(
        await shown([
          { clip, font: 'hanging', text: 'Z', x: 150, y: 420 },
          { clip, font: 'hanging', text: 'Q', x: 150, y: 440 },
        ]),
      ).toEqual(['Z']);
    });

    it('is kept in a font the page also sets unclipped', async () => {
      expect(
        await shown([
          { text: 'on the page', x: 72, y: 600 },
          { clip, text: 'far below it', x: 150, y: 100 },
        ]),
      ).toEqual(['on the page', 'far below it']);
    });
  });

  describe('a page set sideways', () => {
    const prose = (y: number) =>
      paragraph(
        [
          'Body text of the section runs across the page in ordinary type here,',
          'and it goes on for a second line of the same paragraph before it ends.',
          'A third line closes the paragraph with a full stop at its end here.',
        ],
        { y },
      );
    const COLUMNS = [60, 260, 420, 640];
    const ROWS = [
      ['Site', 'First visit', 'Second visit', 'Total'],
      ...Array.from({ length: 6 }, (_, i) => [`Clinic ${i + 1}`, `${i + 3}.5`, `${i + 4}.5`, '9']),
    ];
    /** A captioned table as it reads, on a page 792 pt wide and 612 pt tall. */
    const table: TextSpec[] = [
      { font: 'bold', text: 'Table 1.', x: 60, y: 540 },
      { text: 'Visits to every clinic of the trial', x: 102, y: 540 },
      ...ROWS.flatMap((row, i) =>
        row.map(
          (text, column): TextSpec => ({
            font: i === 0 ? 'bold' : 'regular',
            text,
            x: COLUMNS[column] as number,
            y: 522 - i * 14,
          }),
        ),
      ),
    ];
    /** The table on a page 612 pt wide and 792 pt tall, turned to run up it or down it. */
    const TURNED: Record<'down' | 'up', (spec: TextSpec) => TextSpec> = {
      down: (spec) => ({ ...spec, turn: 270, x: spec.y, y: 792 - spec.x }),
      up: (spec) => ({ ...spec, turn: 90, x: 612 - spec.y, y: spec.x }),
    };
    /** Three pages with their running headers, `page` the second. */
    const paper = (page: TextSpec[], rotate?: 90) =>
      buildPdf({
        pages: [
          [
            ...furniture(1),
            { font: 'bold', size: 20, text: 'A study of sideways tables', x: 72, y: 700 },
            { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 660 },
            ...prose(645),
          ],
          [...furniture(2), ...page],
          [
            ...furniture(3),
            { font: 'bold', size: 12, text: '2 Methods', x: 72, y: 700 },
            ...prose(685),
          ],
        ],
        ...(rotate && { rotate }),
      });

    for (const way of ['up', 'down'] as const)
      it(`reads a table that runs ${way} the page, without the upright running header`, async () => {
        const document = await parse(paper(table.map(TURNED[way])));
        const read = document.body.flatMap((s) => s.blocks).find((block) => block.type === 'table');
        expect(read).toMatchObject({ caption: 'Visits to every clinic of the trial', rows: ROWS });
        expect(outline(document.body)).toEqual(['1 Introduction', '2 Methods']);
        expect(toMarkdown(document)).not.toContain('Journal of Tests');
      });

    it('reads it the same when the file asks viewers to rotate its pages', async () => {
      const document = await parse(paper(table.map(TURNED.up), 90));
      const read = document.body.flatMap((s) => s.blocks).find((block) => block.type === 'table');
      expect(read).toMatchObject({ rows: ROWS });
    });

    it('drops a stamp and a chart’s axis titles from an upright page that holds little else', async () => {
      const stamp = 'arXiv:2101.00001v1 [cs.CL] 1 Jan 2021';
      const axis = 'Mean concentration measured in the plasma of each group';
      const document = await parse(
        paper([
          { size: 20, text: stamp, turn: 90, x: 32, y: 240 },
          ...[120, 380].map((x): TextSpec => ({ size: 8, text: axis, turn: 90, x, y: 420 })),
          { size: 8, text: '0 1 2 3', x: 160, y: 400 },
          { text: 'Figure 1. Concentrations by group.', x: 72, y: 340 },
        ]),
      );
      const markdown = toMarkdown(document);
      expect(markdown).toContain('**Figure 1.** Concentrations by group.');
      expect(markdown).not.toContain('arXiv');
      expect(markdown).not.toContain('Mean concentration');
    });
  });

  it('reads a page the same wherever its box starts (#127)', async () => {
    const opening: TextSpec[] = [
      { font: 'bold', size: 20, text: 'A study of where a page starts', x: 72, y: 710 },
      { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 680 },
    ];
    const column = (x: number, at: number): TextSpec[] =>
      paragraph(
        Array.from({ length: 24 }, (_, i) => `Line ${at + i} of the text in its column here`),
        { x, y: 660 },
      );
    const paper = (corner?: [number, number]) =>
      buildPdf({
        images: { Dot: { data: [200, 30, 30], height: 1, width: 1 } },
        pages: [1, 2, 3, 4].map((page) => ({
          // A picture cut to its frame, over its caption.
          draw: page === 2 ? 'q 72 240 230 140 re W n 300 0 0 200 60 200 cm /Dot Do Q' : '',
          text: [
            ...furniture(page),
            ...(page === 1 ? opening : []),
            ...column(72, 100 * page),
            ...column(320, 100 * page + 50),
            ...(page === 2 ? [{ text: 'Figure 1. A dot, drawn large.', x: 72, y: 220 }] : []),
            // Set close to the foot of every page, and no footer.
            { text: 'Each group was weighed at the end of its week.', x: 72, y: 100 },
          ],
        })),
        ...(corner && { corner }),
      });
    const read = async (corner?: [number, number]) => {
      const result = await parsePdf(paper(corner), { baseUrl: 'https://a.co/p.pdf' });
      if (!result.ok) throw new Error(result.error.message);
      return result.document;
    };
    const document = await read();
    const markdown = toMarkdown(document);
    expect(markdown).not.toContain('Journal of Tests');
    expect(markdown.match(/weighed at the end/g)).toHaveLength(4);
    expect(markdown).toContain('![Figure 1](https://a.co/p.pdf#page=2&image=1)');
    for (const corner of [
      [0, 60],
      [0, -60],
      [-150, 0],
      [90, 40],
    ] as [number, number][])
      expect(await read(corner), String(corner)).toEqual(document);
  });

  it('reports what it cannot read', async () => {
    const reason = async (bytes: Uint8Array, options = {}) => {
      const result = await parsePdf(bytes, options);
      return result.ok ? 'ok' : result.error.reason;
    };
    expect(await reason(new TextEncoder().encode('<!doctype html><p>not a pdf</p>'))).toBe(
      'wrong-format',
    );
    expect(await reason(PAPER, { maxInputBytes: 100 })).toBe('too-large');
    expect(await reason(buildPdf({ pages: [[]] }))).toBe('empty');
    expect(await reason(new TextEncoder().encode('%PDF-1.4\nnot really a pdf\n'))).toBe(
      'malformed',
    );
  });
});
