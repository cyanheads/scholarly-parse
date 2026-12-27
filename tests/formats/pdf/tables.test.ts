/**
 * @fileoverview PDF table rows → grids: each cell lands under the column it overlaps or
 * the nearest one left of it, the tables of a document draw on one grid budget, and
 * placing a row's cells costs time in proportion to the cells, not to cells × columns.
 * @module tests/formats/pdf/tables.test
 */
import { describe, expect, it } from 'vitest';
import { parsePdf } from '../../../src/formats/pdf/index.js';
import type { ScholarlyDocument, Section, TableBlock } from '../../../src/model/document.js';
import { MAX_GRID_CELLS, truncatedGridMessage } from '../../../src/model/table-grid.js';
import { expectLinear } from '../../linear.js';
import { buildPdf, paragraph, type TextSpec } from './build-pdf.js';

/** A title, a heading, and running text, so the first page reads as a paper. */
const OPENING: TextSpec[] = [
  { font: 'bold', size: 20, text: 'Tables set on wide pages', x: 72, y: 740 },
  { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 700 },
  ...paragraph(
    Array.from(
      { length: 12 },
      (_, i) => `Line ${i + 1} of ordinary running text in the body of the paper.`,
    ),
    { y: 680 },
  ),
];

async function parse(bytes: Uint8Array): Promise<ScholarlyDocument> {
  const result = await parsePdf(bytes);
  if (!result.ok) throw new Error(`${result.error.reason}: ${result.error.message}`);
  return result.document;
}

function tablesOf(sections: Section[]): TableBlock[] {
  return sections.flatMap((section) => [
    ...section.blocks.filter((block): block is TableBlock => block.type === 'table'),
    ...tablesOf(section.sections),
  ]);
}

/**
 * Pages holding a captioned table of `count` rows, each of two one-letter cells: the
 * first where every row's is, the second at an x no other row uses. The columns are the
 * `count + 1` spans the cells cover, so the grid is `count` by `count + 1` from `2 × count`
 * characters of text.
 */
function staircase(label: string, count: number): TextSpec[][] {
  const pages: TextSpec[][] = [[{ font: 'bold', size: 10, text: `${label}.`, x: 72, y: 720 }]];
  let y = 700;
  for (let k = 0; k < count; k++) {
    if (y < 80) {
      pages.push([]);
      y = 720;
    }
    pages.at(-1)?.push({ text: 'a', x: 72, y }, { text: 'b', x: 100 + 10 * k, y });
    y -= 6;
  }
  return pages;
}

describe('PDF tables', () => {
  it('places a cell right of every column in the last column', async () => {
    const document = await parse(
      buildPdf({
        pages: [
          [
            ...OPENING,
            { font: 'bold', size: 10, text: 'Table 1.', x: 72, y: 480 },
            { text: 'Measured values by group', x: 113, y: 480 },
            { text: 'Group', x: 72, y: 465 },
            { text: 'Mean', x: 250, y: 465 },
            { text: 'Count', x: 400, y: 465 },
            { text: 'Alpha', x: 72, y: 453 },
            { text: '1.5', x: 250, y: 453 },
            { text: '12', x: 400, y: 453 },
            { text: 'Beta', x: 72, y: 441 },
            { text: '14', x: 480, y: 441 },
          ],
        ],
      }),
    );
    expect(tablesOf(document.body)[0]?.rows).toEqual([
      ['Group', 'Mean', 'Count'],
      ['Alpha', '1.5', '12'],
      ['Beta', '', '14'],
    ]);
  });

  it('continues a caption whose lines are centred under a label set alone on its line', async () => {
    // Each line centred on x 306 at its 10 pt Helvetica width (40.02, 137.83, 175.65).
    const document = await parse(
      buildPdf({
        pages: [
          [
            ...OPENING,
            { text: 'TABLE 1', x: 286, y: 500 },
            { text: 'Mean fruit yield of each cultivar', x: 237.1, y: 488 },
            { text: 'over three seasons, in tonnes a hectare', x: 218.2, y: 476 },
            { text: 'Cultivar', x: 150, y: 460 },
            { text: 'Yield', x: 300, y: 460 },
            { text: 'Corfu', x: 150, y: 448 },
            { text: '1,503', x: 300, y: 448 },
          ],
        ],
      }),
    );
    expect(tablesOf(document.body)).toMatchObject([
      {
        caption: 'Mean fruit yield of each cultivar over three seasons, in tonnes a hectare',
        label: 'TABLE 1',
        rows: [
          ['Cultivar', 'Yield'],
          ['Corfu', '1,503'],
        ],
      },
    ]);
  });

  it('keeps single-cell lines under a row in the table: a wrapped cell goes on with it, a label stands alone (#49)', async () => {
    const row = (y: number, cells: [string, number][], font?: 'bold'): TextSpec[] =>
      cells.map(([text, x]) => ({ ...(font && { font }), size: 8, text, x, y }));
    // Rows 12 points apart and a wrapped cell's next line 7 points under it, all inside the
    // frame the running text sets, which ends near x 320.
    const document = await parse(
      buildPdf({
        pages: [
          [
            ...OPENING,
            { font: 'bold', size: 9, text: 'Table 2.', x: 72, y: 480 },
            { size: 9, text: 'Laboratory results', x: 110, y: 480 },
            ...row(
              465,
              [
                ['Test name', 72],
                ['Normal range', 200],
                ['Results', 280],
              ],
              'bold',
            ),
            ...row(453, [
              ['Direct Coombs test (DCT)', 72],
              ['Positive + 4', 280],
            ]),
            ...row(446, [['(IgG) / + 2', 280]]),
            ...row(439, [['(C3d)', 280]]),
            ...row(427, [
              ['Indirect Coombs test (ICT)', 72],
              ['Positive + 3', 280],
            ]),
            ...row(415, [
              ['Troponin high sensitivity quan-', 72],
              ['0.008-0.02', 200],
              ['0.027', 280],
            ]),
            ...row(408, [['titative', 72]]),
            ...row(396, [['HBc total', 72]]),
            ...row(384, [
              ['Haptoglobin', 72],
              ['0.3-2', 200],
              ['0.01', 280],
            ]),
            ...paragraph(['Running text of the paper goes on below the table here.'], { y: 340 }),
          ],
        ],
      }),
    );
    expect(tablesOf(document.body)).toMatchObject([
      {
        headerRows: 1,
        rows: [
          ['Test name', 'Normal range', 'Results'],
          ['Direct Coombs test (DCT)', '', 'Positive + 4 (IgG) / + 2 (C3d)'],
          ['Indirect Coombs test (ICT)', '', 'Positive + 3'],
          ['Troponin high sensitivity quantitative', '0.008-0.02', '0.027'],
          ['HBc total', '', ''],
          ['Haptoglobin', '0.3-2', '0.01'],
        ],
      },
    ]);
  });

  it('joins a wrapped cell’s first line, set just over its row, to that row (#92)', async () => {
    // Rows 17.5 pt apart, a cell's first line 7.9 pt over its row, a group label a full row over its.
    const row = (y: number, cells: [string, number][]): TextSpec[] =>
      cells.map(([text, x]) => ({ size: 8, text, x, y }));
    const document = await parse(
      buildPdf({
        pages: [
          [
            ...OPENING,
            { font: 'bold', size: 9, text: 'Table 1.', x: 72, y: 500 },
            { size: 9, text: 'Drug targets', x: 110, y: 500 },
            ...row(480, [
              ['Gene', 72],
              ['Drug', 160],
              ['Approved', 280],
            ]),
            ...row(462.5, [
              ['LEPR', 72],
              ['Metreleptin', 160],
              ['Yes', 280],
            ]),
            ...row(435.4, [['Yes (first); No', 280]]),
            ...row(427.5, [
              ['ACVR2A', 72],
              ['Sotatercept', 160],
              ['(second)', 280],
            ]),
            ...row(410, [['Lipids', 72]]),
            ...row(392.5, [
              ['PCSK9', 72],
              ['Evolocumab', 160],
              ['Yes', 280],
            ]),
          ],
        ],
      }),
    );
    expect(tablesOf(document.body)[0]?.rows).toEqual([
      ['Gene', 'Drug', 'Approved'],
      ['LEPR', 'Metreleptin', 'Yes'],
      ['ACVR2A', 'Sotatercept', 'Yes (first); No (second)'],
      ['Lipids', '', ''],
      ['PCSK9', 'Evolocumab', 'Yes'],
    ]);
  });

  it('leaves running text set close under a table in its own size out of the table', async () => {
    // The paragraph opens 18 points under the last row, within 1.6 of its 12-point line gaps.
    const document = await parse(
      buildPdf({
        pages: [
          [
            ...OPENING,
            { font: 'bold', size: 10, text: 'Table 1.', x: 72, y: 500 },
            { text: 'Measured values by group', x: 113, y: 500 },
            { text: 'Group', x: 72, y: 486 },
            { text: 'Mean', x: 250, y: 486 },
            { text: 'Alpha', x: 72, y: 474 },
            { text: '1.5', x: 250, y: 474 },
            ...paragraph(
              [
                'Running text of the paper goes on under the table,',
                'its second line set under the first at the same gap.',
              ],
              { y: 456 },
            ),
          ],
        ],
      }),
    );
    expect(tablesOf(document.body)[0]?.rows).toEqual([
      ['Group', 'Mean'],
      ['Alpha', '1.5'],
    ]);
    expect(document.body.flatMap((section) => section.blocks)).toContainEqual({
      text: 'Running text of the paper goes on under the table, its second line set under the first at the same gap.',
      type: 'paragraph',
    });
  });

  describe('which lines under a caption are its rows', () => {
    const line = (y: number, cells: [string, number][], size = 8): TextSpec[] =>
      cells.map(([text, x]) => ({ size, text, x, y }));
    const caption = (y: number): TextSpec[] => [
      { font: 'bold', size: 9, text: 'Table 1.', x: 72, y },
      { size: 9, text: 'Drug targets by class', x: 110, y },
    ];
    const rowsOf = async (table: TextSpec[], after: TextSpec[] = []) => {
      const document = await parse(buildPdf({ pages: [[...OPENING, ...table, ...after]] }));
      return { document, rows: tablesOf(document.body)[0]?.rows };
    };

    it('keeps a group label set farther than a line gap under a row when rows follow it (#94)', async () => {
      // Rows 17.5 pt apart where the body's lines are 12 pt apart; the label 25.9 pt under a row.
      const { rows } = await rowsOf([
        ...caption(500),
        ...line(480, [
          ['Gene', 72],
          ['Study', 160],
          ['Drug', 260],
        ]),
        ...line(462.5, [
          ['IL2', 72],
          ['GWAS', 160],
          ['Known', 260],
        ]),
        ...line(445, [
          ['IL6', 72],
          ['MR', 160],
          ['Novel', 260],
        ]),
        ...line(419.1, [['Other Mechanisms', 72]]),
        ...line(401.6, [
          ['PPP1CB', 72],
          ['MR', 160],
          ['AB-1002', 260],
        ]),
      ]);
      expect(rows).toEqual([
        ['Gene', 'Study', 'Drug'],
        ['IL2', 'GWAS', 'Known'],
        ['IL6', 'MR', 'Novel'],
        ['Other Mechanisms', '', ''],
        ['PPP1CB', 'MR', 'AB-1002'],
      ]);
    });

    it('reads on over a header set at the text’s size that comes back over a group of rows', async () => {
      const header = (y: number) =>
        line(
          y,
          [
            ['Gene', 72],
            ['Study', 160],
            ['Drug', 260],
          ],
          10,
        );
      const row = (y: number, gene: string) =>
        line(y, [
          [gene, 72],
          ['GWAS', 160],
          ['Known', 260],
        ]);
      const back = [...row(464, 'IL2'), ...header(448), ...row(432, 'IL6')];
      expect((await rowsOf([...caption(500), ...header(480), ...back])).rows).toEqual([
        ['Gene', 'Study', 'Drug'],
        ['IL2', 'GWAS', 'Known'],
        ['Gene', 'Study', 'Drug'],
        ['IL6', 'GWAS', 'Known'],
      ]);
      // Under a table opening on small rows, a row of the text's size is the text's.
      expect((await rowsOf([...caption(500), ...row(480, 'IL1'), ...back])).rows).toEqual([
        ['IL1', 'GWAS', 'Known'],
        ['IL2', 'GWAS', 'Known'],
      ]);
    });

    it('leaves out a line of one cell that no row follows, and rows past running text', async () => {
      const { document, rows } = await rowsOf(
        [
          ...caption(500),
          ...line(480, [
            ['Gene', 72],
            ['Study', 160],
            ['Drug', 260],
          ]),
          ...line(462.5, [
            ['IL2', 72],
            ['GWAS', 160],
            ['Known', 260],
          ]),
          ...line(445, [
            ['IL6', 72],
            ['MR', 160],
            ['Novel', 260],
          ]),
        ],
        [
          ...paragraph(
            [
              'Running text goes on under the table at its own size,',
              'and an equation is set after it:',
            ],
            { y: 422 },
          ),
          ...line(
            392,
            [
              ['a = b + c', 160],
              ['(1)', 300],
            ],
            10,
          ),
        ],
      );
      expect(rows).toEqual([
        ['Gene', 'Study', 'Drug'],
        ['IL2', 'GWAS', 'Known'],
        ['IL6', 'MR', 'Novel'],
      ]);
      expect(document.body.flatMap((section) => section.blocks)).toContainEqual(
        expect.objectContaining({
          text: expect.stringContaining('Running text goes on under the table at its own size,'),
        }),
      );
    });

    it('opens on a header of one cell or a group label over its first row', async () => {
      const { rows } = await rowsOf([
        ...caption(500),
        ...line(480, [['Share of days', 180]]),
        ...line(466, [
          ['Sex', 72],
          ['Wet', 160],
          ['Dry', 260],
        ]),
        ...line(452, [
          ['Male', 72],
          ['0.11', 160],
          ['0.09', 260],
        ]),
        ...line(438, [
          ['Female', 72],
          ['0.14', 160],
          ['0.12', 260],
        ]),
      ]);
      expect(rows).toEqual([
        ['', 'Share of days', ''],
        ['Sex', 'Wet', 'Dry'],
        ['Male', '0.11', '0.09'],
        ['Female', '0.14', '0.12'],
      ]);
    });

    it('keeps a wrapped cell’s next line under the last row in a section that is mostly table', async () => {
      // The table's 8 pt text outweighs the section's own, so its size says nothing about prose.
      const { document, rows } = await rowsOf([
        { font: 'bold', size: 12, text: '2 Results', x: 72, y: 540 },
        { text: 'Table 1 lists how the patients rated each item.', x: 72, y: 522 },
        ...caption(500),
        ...line(480, [
          ['Item', 72],
          ['Yes', 250],
          ['No', 290],
        ]),
        ...line(466, [
          ['The sequence of actions in it is consistent', 72],
          ['7', 250],
          ['1', 290],
        ]),
        ...line(452, [
          ['I would recommend it to be used by patients', 72],
          ['8', 250],
          ['0', 290],
        ]),
        ...line(443, [['undergoing radiation therapy', 72]]),
      ]);
      expect(rows?.at(-1)).toEqual([
        'I would recommend it to be used by patients undergoing radiation therapy',
        '8',
        '0',
      ]);
      expect(document.body.at(-1)?.blocks.map((block) => block.type)).toEqual([
        'paragraph',
        'table',
      ]);
    });

    describe('which of them open a row', () => {
      it('joins lines set closer than rows are, however many cells wrap', async () => {
        // Lines of a cell 9 pt apart, rows 13 pt apart: the header wraps in two columns, a row in all three.
        const { rows } = await rowsOf([
          ...caption(500),
          ...line(484, [
            ['Attribute of the', 72],
            ['What the attribute', 170],
            ['Levels', 270],
          ]),
          ...line(475, [
            ['surveyed area', 72],
            ['describes there', 170],
          ]),
          ...line(462, [
            ['Water quality', 72],
            ['Response to the state', 170],
            ['1 satisfied', 270],
          ]),
          ...line(453, [['of the water supplied', 170]]),
          ...line(440, [
            ['Satisfaction with', 72],
            ['Response to the current', 170],
            ['1 satisfied with it', 270],
          ]),
          ...line(431, [
            ['the abundance', 72],
            ['quality of the water in', 170],
            ['all, 0 otherwise', 270],
          ]),
          ...line(422, [
            ['of water', 72],
            ['the area', 170],
          ]),
          ...line(409, [
            ['Age', 72],
            ['Age of the respondent', 170],
            ['Years', 270],
          ]),
        ]);
        expect(rows).toEqual([
          ['Attribute of the surveyed area', 'What the attribute describes there', 'Levels'],
          ['Water quality', 'Response to the state of the water supplied', '1 satisfied'],
          [
            'Satisfaction with the abundance of water',
            'Response to the current quality of the water in the area',
            '1 satisfied with it all, 0 otherwise',
          ],
          ['Age', 'Age of the respondent', 'Years'],
        ]);
      });

      it('keeps rows set as close as a wrapped cell’s lines apart: groups of rows, numbers under numbers', async () => {
        // Rows 9 pt apart within a group and 13 pt between groups; one label wraps.
        const { rows } = await rowsOf([
          ...caption(500),
          ...line(484, [
            ['Characteristic', 72],
            ['Cases', 200],
            ['Controls', 270],
          ]),
          ...line(471, [
            ['Male', 72],
            ['41', 200],
            ['38', 270],
          ]),
          ...line(462, [
            ['Female', 72],
            ['52', 200],
            ['60', 270],
          ]),
          ...line(449, [
            ['Never smoked at all', 72],
            ['17', 200],
            ['20', 270],
          ]),
          ...line(440, [['before the study began', 72]]),
          ...line(431, [
            ['Former smoker', 72],
            ['33', 200],
          ]),
          ...line(422, [
            ['Current smoker', 72],
            ['12', 200],
            ['14', 270],
          ]),
        ]);
        expect(rows).toEqual([
          ['Characteristic', 'Cases', 'Controls'],
          ['Male', '41', '38'],
          ['Female', '52', '60'],
          ['Never smoked at all before the study began', '17', '20'],
          ['Former smoker', '33', ''],
          ['Current smoker', '12', '14'],
        ]);
      });

      it('reads a cell centred beside a taller one into its row', async () => {
        // MDPI: a label set level with the middle of the lines beside it, half a line from each.
        const pair = (y: number, label: string, [top, bottom]: [string, string]) => [
          ...line(y, [[top, 170]]),
          ...line(y - 4.5, [
            [label, 72],
            ['Yes', 270],
          ]),
          ...line(y - 9, [[bottom, 170]]),
        ];
        const { rows } = await rowsOf([
          ...caption(500),
          ...line(484, [
            ['Study', 72],
            ['Design', 170],
            ['Blinded', 270],
          ]),
          ...pair(470, 'Alpha', ['Randomized trial in', 'three hospitals']),
          ...pair(447, 'Beta', ['Cohort followed for', 'two years']),
        ]);
        expect(rows).toEqual([
          ['Study', 'Design', 'Blinded'],
          ['Alpha', 'Randomized trial in three hospitals', 'Yes'],
          ['Beta', 'Cohort followed for two years', 'Yes'],
        ]);
      });

      it('joins a line with no label to its row where rows stand no farther apart than its lines', async () => {
        // Every line 10 pt under the last; the header aside, only a row's first line has a label.
        const { rows } = await rowsOf([
          ...caption(500),
          ...line(484, [
            ['Name', 72],
            ['Origin', 140],
            ['Effects', 240],
          ]),
          ...line(470, [
            ['Xie Bai', 72],
            ['The dried bulb of an', 140],
            ['Widens the vessels and', 240],
          ]),
          ...line(460, [
            ['allium', 140],
            ['lowers the pressure', 240],
          ]),
          ...line(450, [
            ['Dan Shen', 72],
            ['The dried root', 140],
            ['Guards the myocardium', 240],
          ]),
          ...line(440, [['against ischaemia', 240]]),
          ...line(430, [
            ['Ge Gen', 72],
            ['The dried root', 140],
            ['Lowers the pressure', 240],
          ]),
        ]);
        expect(rows).toEqual([
          ['Name', 'Origin', 'Effects'],
          ['Xie Bai', 'The dried bulb of an allium', 'Widens the vessels and lowers the pressure'],
          ['Dan Shen', 'The dried root', 'Guards the myocardium against ischaemia'],
          ['Ge Gen', 'The dried root', 'Lowers the pressure'],
        ]);
      });

      it('keeps the rows of a group apart whose label only its first row carries', async () => {
        // Frontiers: rows and a cell's lines alike 10 pt apart, most lines with no label going on.
        const { rows } = await rowsOf([
          ...caption(500),
          ...line(484, [
            ['Category', 72],
            ['Construct', 140],
            ['Working pattern', 240],
          ]),
          ...line(470, [
            ['Cas-based', 72],
            ['The fusion of two', 140],
            ['Guides the system to a', 240],
          ]),
          ...line(460, [
            ['proteins', 140],
            ['targeted transcript and', 240],
          ]),
          ...line(450, [['modulates the site there', 240]]),
          ...line(440, [
            ['The probe with a', 140],
            ['Binds the targeted site', 240],
          ]),
          ...line(430, [
            ['truncated anchor', 140],
            ['through the guide it has', 240],
          ]),
        ]);
        expect(rows).toEqual([
          ['Category', 'Construct', 'Working pattern'],
          [
            'Cas-based',
            'The fusion of two proteins',
            'Guides the system to a targeted transcript and modulates the site there',
          ],
          [
            '',
            'The probe with a truncated anchor',
            'Binds the targeted site through the guide it has',
          ],
        ]);
      });

      it('keeps two rows apart that share a label set level with the middle of them', async () => {
        const { rows } = await rowsOf([
          ...caption(500),
          ...line(484, [
            ['Factor', 72],
            ['Level', 170],
            ['Risk', 270],
          ]),
          ...line(470, [
            ['Urban area', 170],
            ['Low', 270],
          ]),
          ...line(465, [['Residence', 72]]),
          ...line(460, [
            ['Rural area', 170],
            ['High', 270],
          ]),
        ]);
        expect(rows).toEqual([
          ['Factor', 'Level', 'Risk'],
          ['Residence', 'Urban area', 'Low'],
          ['', 'Rural area', 'High'],
        ]);
      });

      it('joins the lines of a cell in time linear in them', async () => {
        const build = (n: number) => {
          const height = 1_000 + 9 * n;
          return buildPdf({
            height,
            pages: [
              [
                ...OPENING.map((spec) => ({ ...spec, y: spec.y + height - 792 })),
                ...caption(height - 300),
                ...line(height - 320, [
                  ['Name', 72],
                  ['Effects', 170],
                ]),
                ...line(height - 340, [
                  ['Alpha', 72],
                  ['widens the vessels and it', 170],
                ]),
                ...Array.from({ length: n }, (_, i) =>
                  line(height - 349 - 9 * i, [['lowers the pressure and', 170]]),
                ).flat(),
              ],
            ],
          });
        };
        await expectLinear(build, parsePdf, { from: 500, to: 8_000 });
      });
    });

    it('finds them in time linear in the lines under a caption', async () => {
      // One caption, then rows and labels in turn, each label the first cell of nothing.
      const build = (n: number) => {
        const height = 1_000 + 20 * n;
        const page: TextSpec[] = [
          ...OPENING.map((spec) => ({ ...spec, y: spec.y + height - 792 })),
          ...caption(height - 300),
        ];
        for (let i = 0; i < n; i++) {
          const y = height - 320 - 20 * i;
          page.push(
            ...line(y, [
              ['Row', 72],
              ['1', 160],
            ]),
            ...line(y - 10, [['Label', 72]]),
          );
        }
        return buildPdf({ height, pages: [page] });
      };
      await expectLinear(build, parsePdf, { from: 500, to: 8_000 });
    });
  });

  describe('which side of a caption its rows are on', () => {
    /** Two rows of two cells at `y`, naming their table. */
    const rowsAt = (name: string, y: number): TextSpec[] =>
      [0, 1].flatMap((k) => [
        { size: 9, text: `${name} row ${k + 1}`, x: 72, y: y - 12 * k },
        { size: 9, text: `${name}${k + 1}`, x: 220, y: y - 12 * k },
      ]);
    const caption = (n: number, y: number): TextSpec => ({
      size: 9,
      text: `Table ${n}. The counts of one group`,
      x: 72,
      y,
    });
    const firstCells = async (...set: (TextSpec | TextSpec[])[]) => {
      const { body } = await parse(buildPdf({ pages: [[...OPENING, ...set.flat()]] }));
      return tablesOf(body).map(({ label, rows }) => [label, ...rows.map(([cell]) => cell)]);
    };

    it('takes those above it when the ones under it end at the next caption', async () => {
      expect(
        await firstCells(rowsAt('A', 500), caption(1, 470), rowsAt('B', 440), caption(2, 410)),
      ).toEqual([
        ['Table 1', 'A row 1', 'A row 2'],
        ['Table 2', 'B row 1', 'B row 2'],
      ]);
    });

    it('takes those under it when they stand nearer than the ones above it', async () => {
      const set = [rowsAt('Z', 540), caption(1, 495), rowsAt('A', 480), caption(2, 440)];
      expect(await firstCells(...set, rowsAt('B', 425))).toEqual([
        ['Table 1', 'A row 1', 'A row 2'],
        ['Table 2', 'B row 1', 'B row 2'],
      ]);
    });

    it('takes those under it when each caption heads its rows', async () => {
      expect(
        await firstCells(caption(1, 500), rowsAt('A', 480), caption(2, 440), rowsAt('B', 420)),
      ).toEqual([
        ['Table 1', 'A row 1', 'A row 2'],
        ['Table 2', 'B row 1', 'B row 2'],
      ]);
    });

    it('takes those under it below a single line of cells, a running head or lettering', async () => {
      const head: TextSpec[] = [
        { size: 9, text: 'Journal of Counts', x: 72, y: 520 },
        { size: 9, text: 'Article 7', x: 400, y: 520 },
      ];
      expect(
        await firstCells(
          ...head,
          caption(1, 500),
          rowsAt('A', 480),
          caption(2, 440),
          rowsAt('B', 420),
        ),
      ).toEqual([
        ['Table 1', 'A row 1', 'A row 2'],
        ['Table 2', 'B row 1', 'B row 2'],
      ]);
    });
  });

  it('draws every table of a document from one grid budget, and says where it ran out', async () => {
    const first = staircase('Table 1', 1_000);
    const second = staircase('Table 2', 1_000);
    const document = await parse(
      buildPdf({ pages: [OPENING, ...first, ...second], width: 10_200 }),
    );
    const tables = tablesOf(document.body);
    // The first fits whole; the second keeps the rows the 2,000,000 cells left room for.
    expect(tables.map((table) => [table.label, table.rows.length, table.rows[0]?.length])).toEqual([
      ['Table 1', 1_000, 1_001],
      ['Table 2', 998, 1_001],
    ]);
    const cells = tables.reduce((sum, table) => sum + table.rows.length * 1_001, 0);
    expect(cells).toBeLessThanOrEqual(MAX_GRID_CELLS);
    expect(
      document.diagnostics.warnings.filter((warning) => warning.code === 'truncated-input'),
    ).toEqual([
      {
        code: 'truncated-input',
        message: truncatedGridMessage('Table 2'),
        where: `page ${2 + first.length}`,
      },
    ]);
  });

  it('places the cells of rows wider than the page in linear time', async () => {
    // Four rows of `n` cells, each cell at an x of its own: `4n` columns.
    const build = (n: number) => {
      const page: TextSpec[] = [
        ...OPENING,
        { font: 'bold', size: 10, text: 'Table 1.', x: 72, y: 500 },
      ];
      for (let row = 0; row < 4; row++)
        for (let i = 0; i < n; i++)
          page.push({ text: 'x', x: 100 + 8 * (4 * i + row), y: 480 - 12 * row });
      return buildPdf({ pages: [page], width: 200 + 32 * n });
    };
    // The largest page timed is read whole into its table: four rows of 24,000 columns.
    const [table] = tablesOf((await parse(build(6_000))).body);
    expect([table?.rows.length, table?.rows[0]?.length]).toEqual([4, 24_000]);
    await expectLinear(build, parsePdf, { from: 1_500, to: 6_000 });
  });
});
