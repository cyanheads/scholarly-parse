/**
 * @fileoverview PDF text runs → lines, on runs built by hand where a synthetic PDF
 * cannot reproduce them: pdf.js merges adjacent text drawn in one font, so a heading
 * initial drawn as a glyph of its own only arises from a real publisher's file, and runs
 * drawn under a line's text come from typeset math.
 * @module tests/formats/pdf/layout.test
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { layout } from '../../../src/formats/pdf/layout.js';
import { loadPdf, type Run } from '../../../src/formats/pdf/load.js';
import { DEFAULT_BUDGETS } from '../../../src/formats/pdf/parse.js';
import { expectLinear } from '../../linear.js';
import { run } from './build-run.js';

/** The texts of a corpus PDF's lines on `page`. */
async function corpusLines(fixture: string, page: number): Promise<string[]> {
  const bytes = readFileSync(new URL(`../../../corpus/pdf/${fixture}/source.pdf`, import.meta.url));
  const loaded = await loadPdf(new Uint8Array(bytes), DEFAULT_BUDGETS);
  if (!('pages' in loaded)) throw new Error(loaded.message);
  return layout(loaded.pages)
    .lines.filter((line) => line.page === page)
    .map((line) => line.text);
}

function lineTexts(runs: Run[]): string[] {
  return layout([{ height: 792, number: 1, runs, width: 612 }]).lines.map((line) => line.text);
}

describe('layout', () => {
  it('restores a bold initial the font maps to a lowercase letter', () => {
    // Scientific Data draws `Technical Validation` as `t`, then `echnical Validation`.
    const texts = lineTexts([
      run('t', 72, 600, { bold: true }),
      run('echnical Validation', 78, 600, { bold: true }),
      run('Body text set in the ordinary face runs on under the heading.', 72, 580),
    ]);
    expect(texts).toEqual([
      'Technical Validation',
      'Body text set in the ordinary face runs on under the heading.',
    ]);
  });

  it('keeps a subscript on its letter when tall delimiter pieces set the rows around it', () => {
    // Scientific Reports: a brace drawn as a stack of 9.6 pt pieces 2.9 pt apart sets each
    // row's base; the `4` of `d₄` hangs 0.96 pt below `d`, nearer the next piece down.
    const brace = (y: number) => run('', 155.9, y, { size: 9.583, width: 8.5 });
    const texts = lineTexts([
      brace(525.49),
      run('−', 254.7, 522.62, { size: 8.62, width: 6.9 }),
      run('d', 261.6, 522.62, { size: 8.62, width: 4.6 }),
      run('4', 266.2, 521.66, { size: 5.75, width: 3.5 }),
      run('m', 270.2, 522.62, { size: 8.62, width: 7.8 }),
      run('4', 278, 525.09, { size: 5.75, width: 3.5 }),
      brace(522.61),
      brace(519.74),
    ]);
    expect(texts.find((text) => text.includes('m'))).toContain('d4m4');
    expect(texts.map((text) => text.trim())).not.toContain('4');
  });

  it('reads a regular-face quotation mark hugging a bold word as part of a bold line', () => {
    const bold = (text: string, x: number) => run(text, x, 600, { bold: true });
    const regular = (text: string, x: number) => run(text, x, 600);
    // Bold marks a line only beside text that is not.
    const text = run('Body text set in the ordinary face runs on under the bold line.', 72, 560);
    // Runs are 6 points a character: a word space is 4 points, a mark abutting its word 0.
    const lineOf = (runs: Run[]) =>
      layout([{ height: 792, number: 1, runs: [...runs, text], width: 612 }])
        .lines.slice(0, 1)
        .map((line) => [line.text, line.bold]);
    expect(
      lineOf([
        bold('Acts as a', 72),
        regular('“', 130),
        bold('Beacon', 136),
        regular('”', 172),
        bold('to Readers', 182),
      ]),
    ).toEqual([['Acts as a “Beacon” to Readers', true]]);
    // Opening and closing the line, with nothing on the mark's other side.
    expect(lineOf([regular('‘', 72), bold('Beacon', 78), regular('’', 114)])).toEqual([
      ['‘Beacon’', true],
    ]);
    // A mark set apart from the word, a straight quote, and other punctuation stay regular.
    expect(lineOf([bold('Acts as a', 72), regular('“', 130), bold('Beacon', 140)])[0]?.[1]).toBe(
      false,
    );
    expect(lineOf([bold('Beacon', 72), regular('"', 108), bold('to Readers', 118)])[0]?.[1]).toBe(
      false,
    );
    expect(lineOf([bold('See Table S4', 72), regular(').', 144)])[0]?.[1]).toBe(false);
  });

  it('leaves a split lowercase letter alone outside a bold heading', () => {
    const texts = lineTexts([
      run('t', 72, 600),
      run('he results held across every run we made.', 78, 600),
      run('Body text set in the ordinary face runs on under the heading.', 72, 580),
    ]);
    expect(texts).toEqual([
      'the results held across every run we made.',
      'Body text set in the ordinary face runs on under the heading.',
    ]);
  });

  it('starts a new line at small runs drawn under a heading inside its span', () => {
    // Scientific Reports sets a fraction's numerator from the next line under a heading's middle.
    const texts = lineTexts([
      run('Jacobi elliptic functions and weierstrass solution', 72, 600, { bold: true, size: 10 }),
      run('d2m2(1', 150, 596, { size: 6, width: 18 }),
      run('m2)', 170, 596, { size: 6, width: 9 }),
      run('Body text set in the ordinary face runs on under the heading.', 72, 580, { size: 10 }),
    ]);
    expect(texts).toEqual([
      'Jacobi elliptic functions and weierstrass solution',
      'd2m2(1 m2)',
      'Body text set in the ordinary face runs on under the heading.',
    ]);
  });

  it('keeps a subscript at its base run’s end, an accent, and a same-baseline overlap on their line', () => {
    const texts = lineTexts([
      // A subscript starting at the right end of the run it belongs to.
      run('Weierstrass', 72, 600, { size: 10 }),
      run('2', 138, 597, { size: 6 }),
      run(' function of the lattice', 144, 600, { size: 10 }),
      // An accent set above a one-letter run.
      run('`', 72, 583, { size: 10 }),
      run('a', 72, 580),
      run(' grave accent above a letter', 78, 580),
      // A TeX accent drawn over a letter on the same baseline.
      run('Costa-Juss', 72, 560),
      run('`', 132, 560),
      run('a and colleagues report', 132, 560),
    ]);
    expect(texts).toEqual([
      'Weierstrass2 function of the lattice',
      '`a grave accent above a letter',
      'Costa-Juss`a and colleagues report',
    ]);
  });

  it('keeps a run whose advance contradicts its size from setting its row or line size', () => {
    // Scientific Data: pdf.js gives a 9 pt run the 16 pt size and raised baseline of its `®`.
    const oversized = 'x'.repeat(60);
    const { lines } = layout([
      {
        height: 792,
        number: 1,
        runs: [
          run('QIAamp', 72, 600, { size: 9, width: 30 }),
          run(oversized, 102, 597, { size: 16, width: 0.23 * 16 * 60 }),
          run('lated genomic DNA were assessed by three instruments', 72, 590, { size: 9 }),
        ],
        width: 612,
      },
    ]);
    expect(lines.map((line) => [line.text, line.size])).toEqual([
      [`QIAamp${oversized}`, 9],
      ['lated genomic DNA were assessed by three instruments', 9],
    ]);
  });

  it('keeps a condensed bold heading’s size beside the smaller footnote mark raised after it', () => {
    const width = 0.28 * 14 * 21;
    const { lines } = layout([
      {
        height: 792,
        number: 1,
        runs: [
          run('Materials and Methods', 72, 560, { bold: true, size: 14, width }),
          run('*', 72 + width, 565, { bold: true, size: 8, width: 4 }),
        ],
        width: 612,
      },
    ]);
    expect(lines.map((line) => [line.text, line.size])).toEqual([['Materials and Methods*', 14]]);
  });

  it('keeps the reported size of a short run and of a long run advancing 0.27 em a character', () => {
    // The 16 pt run carries most of the line's characters, so the line takes its size only
    // while the run counts as set in it; otherwise the 9 pt run after it sets the size.
    const size = (text: string, width: number) =>
      layout([
        {
          height: 792,
          number: 1,
          runs: [
            run(text, 72, 600, { size: 16, width }),
            run('ab', 72 + width + 3, 600, { size: 9 }),
          ],
          width: 612,
        },
      ]).lines.map((line) => line.size);
    // Fifteen characters at 0.27 em, and fourteen far under it.
    expect(size('y'.repeat(15), 0.27 * 16 * 15)).toEqual([16]);
    expect(size('z'.repeat(14), 0.1 * 16 * 14)).toEqual([16]);
    // Fifteen far under it.
    expect(size('w'.repeat(15), 0.1 * 16 * 15)).toEqual([9]);
  });

  describe('on a two-column page', () => {
    /** Thirty-six characters, so a left-column line at x 72 ends at 288 and the gutter is clear to 320. */
    const LEFT = 'Left column text set in the 9pt body';
    const RIGHT = 'Right column text set in the 9pt bod';
    /** Ten 9 pt lines in each column from y 700 down, 12 pt apart, so the page shows a gutter. */
    const columns = (from = 700, count = 10): Run[] =>
      Array.from({ length: count }, (_, i) => [
        run(LEFT, 72, from - 12 * i, { size: 9 }),
        run(RIGHT, 320, from - 12 * i, { size: 9 }),
      ]).flat();
    const pageLines = (runs: Run[]) =>
      layout([{ height: 792, number: 1, runs, width: 612 }]).lines.map((line) => [
        line.column,
        line.text,
      ]);

    it('keeps two small right-column lines straddling a left-column row apart', () => {
      // Cambridge: a 6 pt footnote line 4 pt above a 9 pt left-column line, and one 3.5 pt below it.
      const lines = pageLines([
        ...columns(),
        run('tional support for this work was given', 72, 580, { size: 9 }),
        run('her time devoted', 320, 584.03, { size: 6, width: 48 }),
        run('to DBT training', 320, 576.49, { size: 6, width: 45 }),
      ]);
      expect(lines.filter(([column]) => column === 1).slice(-2)).toEqual([
        [1, 'her time devoted'],
        [1, 'to DBT training'],
      ]);
      expect(lines.filter(([column]) => column === 0).at(-1)).toEqual([
        0,
        'tional support for this work was given',
      ]);
    });

    it('keeps a superscript with its word when a row in the other column is level with it', () => {
      // Springer: the `2` of `m²` sits 2.5 pt below a right-column line's baseline.
      const lines = pageLines([
        ...columns(),
        run('375 mg/ m', 72, 580, { size: 9, width: 54 }),
        run('2', 126, 583, { size: 6, width: 3 }),
        run(' weekly for four weeks', 129, 580, { size: 9, width: 132 }),
        run('A right-column line just above it', 320, 585.5, { size: 9 }),
      ]);
      expect(lines).toContainEqual([0, '375 mg/ m2 weekly for four weeks']);
      expect(lines).toContainEqual([1, 'A right-column line just above it']);
    });

    it('keeps a prime raised over a formula on it, not on the tall delimiters set above it', () => {
      // Springer: a display formula's large brackets are drawn 6.9 pt above its baseline,
      // and the primes of `s′` and `ε′` 3.55 pt above it, nearer the brackets.
      const lines = pageLines([
        ...columns(),
        run('E V', 320, 580, { size: 8.5, width: 12 }),
        run('(', 333, 586.9, { size: 8.5, width: 3.5 }),
        run('s', 336.5, 580, { size: 8.5, width: 3.3 }),
        run('′', 339.8, 583.55, { size: 6.5, width: 1.8 }),
        run(', ε', 341.6, 580, { size: 8.5, width: 8 }),
        run('′', 349.6, 583.55, { size: 6.5, width: 1.8 }),
        run(', θ', 351.4, 580, { size: 8.5, width: 8 }),
        run(')', 359.4, 586.9, { size: 8.5, width: 3.5 }),
      ]);
      const right = lines.filter(([column]) => column === 1).map(([, text]) => text);
      expect(right.find((text) => String(text).startsWith('E V'))).toMatch(/s′, ε′, θ/);
      expect(right.find((text) => String(text).includes('('))).not.toMatch(/′/);
    });

    it('rejoins the two sides of a line that spans the gutter on one baseline', () => {
      const lines = pageLines([
        ...columns(700, 6),
        // The second run starts right of the gutter, a word space after the first ends.
        run('A heading set across the page in two', 72, 620, { bold: true, size: 9, width: 245 }),
        run('runs on one baseline', 320, 620, { bold: true, size: 9, width: 120 }),
        ...columns(600, 6),
      ]);
      expect(lines).toContainEqual([
        -1,
        'A heading set across the page in two runs on one baseline',
      ]);
      expect(lines.filter(([column]) => column === -1)).toHaveLength(1);
    });

    it('keeps the short last line of full-width text with the lines over it', () => {
      const wide = (text: string, y: number) => run(text, 72, y, { size: 9, width: 460 });
      const lines = pageLines([
        ...columns(700, 6),
        wide('Text set across the page runs past the gutter, line after line,', 600),
        run('and ends short of it.', 72, 588, { size: 9 }),
        wide('The next paragraph is set across the page as the last one was,', 576),
        run('ending short too, at the foot.', 72, 564, { size: 9 }),
        run('A line beside it.', 320, 564, { size: 9 }),
      ]);
      expect(lines.slice(12)).toEqual([
        [-1, 'Text set across the page runs past the gutter, line after line,'],
        [-1, 'and ends short of it.'],
        [-1, 'The next paragraph is set across the page as the last one was,'],
        [0, 'ending short too, at the foot.'],
        [1, 'A line beside it.'],
      ]);
    });

    describe('a table under its caption at the foot of the page (#49)', () => {
      /** A caption at y 570 with nothing beside it, then 7 pt rows from the cells `[text, x]` of each row. */
      const table = (caption: string, rows: [string, number][][]): Run[] => [
        run(caption, 72, 570, { size: 8 }),
        ...rows.flatMap((cells, i) =>
          cells.map(([text, x]) => run(text, x, 556 - 10 * i, { size: 7 })),
        ),
      ];
      /** The page's lines other than the two columns of prose `columns()` sets above the table. */
      const footLines = (runs: Run[]) =>
        pageLines(runs).filter(([, text]) => !String(text).includes('column'));

      it('reads its rows whole when some row has cells on both sides of the gutter', () => {
        const rows: [string, number][][] = [
          [
            ['Test name', 72],
            ['First day', 200],
            ['Fifth day', 340],
            ['Seventh day', 460],
          ],
          [
            ['HIV', 72],
            ['Nonreactive', 200],
          ],
          [
            ['HBc total', 72],
            ['Reactive', 340],
          ],
          [
            ['HBe Ab', 72],
            ['Reactive', 460],
          ],
        ];
        const runs = [...columns(), ...table('Table 3 Viral and serological tests', rows)];
        expect(footLines(runs)).toEqual([
          [-1, 'Table 3 Viral and serological tests'],
          [-1, 'Test name First day Fifth day Seventh day'],
          [-1, 'HIV Nonreactive'],
          [-1, 'HBc total Reactive'],
          [-1, 'HBe Ab Reactive'],
        ]);
        // The columns above it are read as before, left then right.
        expect(
          pageLines(runs)
            .slice(0, 20)
            .map(([column]) => column),
        ).toEqual([...Array(10).fill(0), ...Array(10).fill(1)]);
      });

      it('reads its rows whole under a caption that itself runs past the gutter', () => {
        const rows: [string, number][][] = [
          [
            ['Test name', 72],
            ['Fifth day', 340],
          ],
          [
            ['HIV', 72],
            ['Nonreactive', 200],
          ],
        ];
        const caption = 'Table 3 Viral and serological tests of every patient by day of stay';
        expect(footLines([...columns(), ...table(caption, rows)])).toEqual([
          [-1, caption],
          [-1, 'Test name Fifth day'],
          [-1, 'HIV Nonreactive'],
        ]);
      });

      it('keeps its caption with rows whose cells run past the gutter and none starts right of it', () => {
        const caption = 'Table 1 Participants';
        const rows: [string, number][][] = [
          [
            ['Site', 72],
            ['Count', 276],
          ],
          [
            ['University site 1', 72],
            ['Health and care professionals of every grade', 276],
          ],
        ];
        expect(pageLines([...columns(), ...table(caption, rows)]).slice(20)).toEqual([
          [-1, caption],
          [-1, 'Site Count'],
          [-1, 'University site 1 Health and care professionals of every grade'],
        ]);
      });

      it('leaves columns of small text under it, a reference list, in their columns', () => {
        const caption = 'Table 3 Viral and serological tests of every patient by day of stay';
        const rows: [string, number][][] = [
          [
            ['HIV', 72],
            ['Reactive', 340],
          ],
        ];
        // Set off by a gap, and close under the table where each entry fills its column.
        for (const top of [500, 544]) {
          const list = [0, 1, 2].flatMap((i) => [
            run(`Left entry ${i}`, 72, top - 9 * i, { size: 7, width: 230 }),
            run(`Right entry ${i}`, 320, top - 9 * i, { size: 7, width: 230 }),
          ]);
          expect(footLines([...columns(), ...table(caption, rows), ...list]).slice(2)).toEqual([
            [0, 'Left entry 0'],
            [0, 'Left entry 1'],
            [0, 'Left entry 2'],
            [1, 'Right entry 0'],
            [1, 'Right entry 1'],
            [1, 'Right entry 2'],
          ]);
        }
      });

      it('reads on past a row whose two cells are as wide as the page’s columns', () => {
        // BMJ: the first two cells of a wrapped line sit a word space apart, so the line reads
        // as two cells, one filling each half, over a line of three.
        const wide = (text: string, x: number, y: number) =>
          run(text, x, y, { size: 7, width: 230 });
        const lines = footLines([
          ...columns(),
          run('Table 3 Variables', 72, 570, { size: 8 }),
          run('Effectiveness of', 72, 556, { size: 7 }),
          run('The degree to which', 200, 556, { size: 7 }),
          run('We conducted', 330, 556, { size: 7 }),
          wide('advisory boards influenced policy using', 72, 546),
          wide('outcomes, which varied by context', 330, 546),
          run('evidence', 200, 536, { size: 7 }),
          run('Contextual', 72, 522, { size: 7 }),
          run('Structures', 200, 522, { size: 7 }),
          run('Included', 330, 522, { size: 7 }),
        ]);
        expect(lines).toEqual([
          [-1, 'Table 3 Variables'],
          [-1, 'Effectiveness of The degree to which We conducted'],
          [-1, 'advisory boards influenced policy using outcomes, which varied by context'],
          [-1, 'evidence'],
          [-1, 'Contextual Structures Included'],
        ]);
      });

      it('keeps two tables captioned side by side in their own columns', () => {
        const beside = [
          run('Table 3 Tests', 72, 570, { size: 8 }),
          run('Table 4 Doses', 340, 570, { size: 8 }),
          run('HIV', 72, 556, { size: 7 }),
          run('Low', 340, 556, { size: 7 }),
        ];
        expect(footLines([...columns(), ...beside])).toEqual([
          [0, 'Table 3 Tests'],
          [0, 'HIV'],
          [1, 'Table 4 Doses'],
          [1, 'Low'],
        ]);
      });

      it('keeps them apart when the second label is a line under the first', () => {
        // AOSIS: the second label is level with the short last line of the first caption.
        const beside = [
          run('Table 3 Mean yield of every cultivar', 72, 570, { size: 9 }),
          run('by season', 72, 560, { size: 9 }),
          run('Table 4', 340, 560, { size: 9 }),
          run('Mean depth of the flower', 340, 550, { size: 9 }),
          run('HIV', 72, 545, { size: 7 }),
          run('Low', 340, 535, { size: 7 }),
        ];
        expect(footLines([...columns(), ...beside])).toEqual([
          [0, 'Table 3 Mean yield of every cultivar'],
          [0, 'by season'],
          [0, 'HIV'],
          [1, 'Table 4'],
          [1, 'Mean depth of the flower'],
          [1, 'Low'],
        ]);
      });

      it('reads on over rows of short cells set as large as the text, a header or a row', () => {
        // Frontiers: a header set at the text's size, its last cell wrapped, over small rows.
        const text = (words: string, x: number, y: number) => run(words, x, y, { size: 9 });
        const small = (words: string, x: number, y: number) => run(words, x, y, { size: 7 });
        const lines = footLines([
          ...columns(),
          run('Table 3 Primers', 72, 570, { size: 8 }),
          text('Gene', 72, 556),
          text('Sequence', 200, 556),
          text('Product', 340, 556),
          text('size', 340, 545),
          text('(bp)', 460, 545),
          small('actB', 72, 532),
          small('GGC ATG', 200, 532),
          small('200', 340, 532),
        ]);
        expect(lines).toEqual([
          [-1, 'Table 3 Primers'],
          [-1, 'Gene Sequence Product'],
          [-1, 'size (bp)'],
          [-1, 'actB GGC ATG 200'],
        ]);
      });

      it('keeps the columns of a table in one column and of rows set above their caption', () => {
        const left: [string, number][][] = [
          [
            ['Test name', 72],
            ['First day', 200],
          ],
          [
            ['HIV', 72],
            ['Nonreactive', 200],
          ],
        ];
        expect(
          footLines([...columns(), ...table('Table 3 Viral and serological tests', left)]),
        ).toEqual([
          [0, 'Table 3 Viral and serological tests'],
          [0, 'Test name First day'],
          [0, 'HIV Nonreactive'],
        ]);
        // Rows on both sides of the gutter, their caption set below them.
        const above = [
          run('Test name', 72, 570, { size: 7 }),
          run('Fifth day', 340, 570, { size: 7 }),
          run('HIV', 72, 560, { size: 7 }),
          run('Reactive', 340, 560, { size: 7 }),
          run('Table 4 Rows set above their caption', 72, 548, { size: 8 }),
        ];
        expect(footLines([...columns(), ...above])).toEqual([
          [0, 'Test name'],
          [0, 'HIV'],
          [0, 'Table 4 Rows set above their caption'],
          [1, 'Fifth day'],
          [1, 'Reactive'],
        ]);
      });

      it('looks for them in time linear in a page of captions', async () => {
        // Under columns of prose that set the body size, `n` rows that are each a small table
        // caption with nothing beside it and small rows after it.
        const page = (n: number) => {
          const prose = n / 4;
          const height = 200 + 12 * prose + 8 * n;
          const runs = [
            ...columns(height - 100, prose),
            ...Array.from({ length: n }, (_, i) =>
              run('Table 1', 72, height - 120 - 12 * prose - 8 * i, { size: 7 }),
            ),
          ];
          return [{ height, number: 1, runs, width: 612 }];
        };
        await expectLinear(page, layout, { from: 2_000, to: 32_000 });
      });
    });

    it('assembles each side’s rows in time linear in a page of runs', async () => {
      // Each column holds the costliest row for runs drawn under it, below the lines that show the gutter.
      const side = (n: number, x: number): Run[] => [
        ...Array.from({ length: n }, (_, i) =>
          run('wide', x + (i % 10), 400, { size: 10, width: 40 }),
        ),
        ...Array.from({ length: n }, (_, i) =>
          run('x', x + 20 + (i % 10), 397, { size: 6, width: 1 }),
        ),
      ];
      const page = (n: number): Run[] => [...columns(), ...side(n, 72), ...side(n, 320)];
      expect(pageLines(page(32_000)).some(([column]) => column === 1)).toBe(true);
      await expectLinear(page, (runs) => layout([{ height: 792, number: 1, runs, width: 612 }]), {
        from: 2_000,
        to: 32_000,
      });
    });

    it('keeps a footnote label with its URL beside a left-column row (arXiv page 2)', async () => {
      const lines = await corpusLines('arxiv-1906.00591v1', 2);
      expect(lines).toContain('1https://translate.google.com');
      expect(lines).not.toContain('1');
    });

    it('keeps each sidebar line apart from the title row beside it (Frontiers 2024 page 1)', async () => {
      const lines = await corpusLines('frontiers-fmicb.2024.1384204', 1);
      expect(lines).toEqual(
        expect.arrayContaining([
          'Technology, China',
          'REVIEWED BY',
          '*CORRESPONDENCE',
          'D. Wade Abbott',
        ]),
      );
    });
  });

  describe('large type set beside text', () => {
    /** Body lines under what is tested, so the page's text has a size to be larger than. */
    const under = Array.from({ length: 8 }, (_, i) =>
      run(`line ${i} of the text that goes on below it all`, 50, 500 - i * 11, { size: 10 }),
    );
    const texts = (runs: Run[]) => lineTexts([...runs, ...under]).slice(0, -under.length);

    it('puts a dropped initial back before its word', () => {
      const beside = (text: string, y: number) => run(text, 78, y, { size: 10 });
      expect(
        texts([
          run('C', 50, 600, { size: 41, width: 27 }),
          beside('oral reefs are under rapid', 621),
          beside('decline, and the livelihoods', 610.5),
          beside('of hundreds of millions are at', 600),
          run('risk because of it, as shown in', 50, 589, { size: 10 }),
        ]),
      ).toEqual([
        'Coral reefs are under rapid',
        'decline, and the livelihoods',
        'of hundreds of millions are at',
        'risk because of it, as shown in',
      ]);
    });

    it('keeps the space after an initial that is a word', () => {
      expect(
        texts([
          run('A', 50, 611, { size: 27, width: 18 }),
          run('repetitive episode of partial', 72, 623, { size: 10 }),
          run('collapse of the upper airway', 68.5, 611, { size: 10 }),
        ]),
      ).toEqual(['A repetitive episode of partial', 'collapse of the upper airway']);
    });

    it('leaves a large letter that no line of text shares a baseline with', () => {
      expect(
        texts([
          run('B', 50, 600, { size: 27, width: 18 }),
          run('a photograph of the site', 72, 612, { size: 10 }),
          run('taken in the first summer', 72, 604, { size: 10 }),
        ]).join(' '),
      ).not.toContain('Ba photograph');
    });

    it('drops a square set before a heading, which reached over the lines around it', () => {
      expect(
        texts([
          run('■', 50, 600, { size: 32, width: 10 }),
          run('INTRODUCTION', 67, 604, { bold: true, size: 10.5 }),
          run('Dolomite is a carbonate of', 50, 589.5, { size: 10 }),
        ]),
      ).toEqual(['INTRODUCTION', 'Dolomite is a carbonate of']);
    });

    it('is looked for in time linear in a page of runs', async () => {
      const page = (n: number): Run[] =>
        Array.from({ length: n }, (_, i) =>
          i % 2
            ? run('C', 50, 700 - (i % 600), { size: 41, width: 27 })
            : run('oral reefs are under rapid', 78, 720 - (i % 600), { size: 10 }),
        );
      await expectLinear(page, (runs) => layout([{ height: 792, number: 1, runs, width: 612 }]), {
        from: 2_000,
        to: 32_000,
      });
    });
  });

  it('looks for runs drawn under a line in time linear in a page of runs', async () => {
    // Every run below the line is level with it and none lies inside a run on it, so each
    // one would be compared with every run on the line.
    const page = (n: number): Run[] => [
      ...Array.from({ length: n }, (_, i) => run('wide', i % 10, 600, { size: 10, width: 40 })),
      ...Array.from({ length: n }, (_, i) => run('x', 100 + (i % 10), 597, { size: 6, width: 1 })),
    ];
    await expectLinear(page, (runs) => layout([{ height: 792, number: 1, runs, width: 612 }]), {
      from: 2_000,
      to: 32_000,
    });
  });
});

describe('margin lines and lines that span the gutter', () => {
  const at = (number: number, runs: Run[]) => ({ height: 792, number, runs, width: 612 });
  const body = (count: number, from: number): Run[] =>
    Array.from({ length: count }, (_, i) =>
      run(`Body prose line ${i} of the paper set across the full measure`, 72, from - 12 * i, {
        size: 10,
        width: 440,
      }),
    );
  const columns = (from: number, count: number): Run[] =>
    Array.from({ length: count }, (_, i) => [
      run(`Left column prose line ${i} with words`, 72, from - 12 * i, { size: 10, width: 220 }),
      run(`Right column prose line ${i} with words`, 320, from - 12 * i, { size: 10, width: 220 }),
    ]).flat();
  const cell = (text: string, x: number, y: number) =>
    run(text, x, y, { size: 10, width: 5 * text.length });
  const texts = (pages: ReturnType<typeof at>[]) => layout(pages).lines.map((line) => line.text);

  it('keeps a table row of bare numbers in the bottom margin', () => {
    const lines = texts([
      at(1, [
        ...body(20, 700),
        cell('Total', 72, 55),
        cell('40', 250, 55),
        cell('52', 350, 55),
        cell('128', 72, 42),
        cell('140', 250, 42),
        cell('166', 350, 42),
      ]),
    ]);
    expect(lines).toContain('128 140 166');
  });

  it('keeps a margin row whose only recurring cells are numbers', () => {
    const lines = texts([
      at(1, [...body(20, 700), cell('Algerian', 72, 50), cell('6,76', 250, 50)]),
      at(2, [
        ...body(20, 700),
        cell('Algerian', 72, 50),
        cell('12,2', 250, 50),
        cell('0,08', 350, 50),
      ]),
    ]);
    expect(lines).toContain('Algerian 12,2 0,08');
  });

  it('takes the page number off the line of text it is set beside', () => {
    // Royal Society Open Science: the number stands right of the body, level with a page's first line.
    const opening = (page: number, text: string, last: string) =>
      at(page, [
        run(text, 72, 737, { size: 10, width: 440 }),
        run(last, 526, 737, { size: 9, width: 5 * last.length }),
        ...body(20, 700),
      ]);
    const first = (pages: ReturnType<typeof at>[]) =>
      layout(pages)
        .lines.filter((line) => line.y === 737)
        .map((line) => [line.text, line.cells.length]);
    const words = [
      'contributes to knowledge of the limits',
      'reactive scope model as a guide',
      'only a few days, it would mislead',
    ];
    expect(first(words.map((text, i) => opening(i + 9, text, `${i + 9}`)))).toEqual(
      words.map((text) => [text, 1]),
    );
    // Numbers that do not run on with the pages are cells of the text.
    expect(first(words.map((text, i) => opening(i + 9, text, `${2 * i + 9}`)))).toEqual(
      words.map((text, i) => [`${text} ${2 * i + 9}`, 2]),
    );
  });

  it('drops the notices that a table or figure goes on over a page, wherever they stand', () => {
    const notices = [
      'Table 1 continued on next page',
      '(Table 2 continues on next page)',
      '(Continued from previous page)',
      'Continued on next page',
      '(Continued)',
      'Continued',
    ];
    const kept = ['Continued use of the drug', 'Table 1 (continued)', 'Discontinued'];
    const lines = texts([
      at(1, [
        ...body(20, 700),
        ...[...notices, ...kept].map((text, i) => cell(text, 72, 420 - 14 * i)),
      ]),
    ]);
    expect(lines.slice(20)).toEqual(kept);
  });

  describe('the frame the body text sets', () => {
    /** An 8 pt line from the page's left margin, outside the frame `body()` sets at x 72. */
    const small = (text: string, x: number, y: number, width = 4 * text.length) =>
      run(text, x, y, { size: 8, width });

    it('drops margin text beside the body: line numbers, a stamp, a sidebar in its own size', () => {
      const lines = texts([
        at(1, [
          ...body(20, 700),
          run('12', 40, 700 - 6, { size: 10, width: 10 }),
          run('Vol:.(1234567890)', 5, 2, { size: 8, width: 58 }),
          small('Edited by', 10, 646),
          small('A. Funder', 10, 634),
        ]),
      ]);
      expect(lines).toHaveLength(20);
    });

    it('drops a sidebar’s own lines where another shares a row with the body', () => {
      // `Funding: the` sits on a body line's baseline, so that row's first cell, in the
      // sidebar's size, is over the lines under it, which fall between body lines.
      const lines = texts([
        at(1, [
          ...body(40, 700),
          small('Funding: the', 10, 640),
          small('grant office', 10, 622),
          small('of the state', 10, 610),
        ]),
      ]);
      expect(lines).not.toContain('grant office');
      expect(lines).not.toContain('of the state');
    });

    it('is measured on pages of one size, so a landscape page keeps its own margins (#92)', () => {
      const landscape = {
        height: 612,
        number: 2,
        runs: [run('A label the landscape page sets right of it', 600, 300, { size: 8 })],
        width: 792,
      };
      expect(texts([at(1, body(20, 700)), landscape])).toContain(
        'A label the landscape page sets right of it',
      );
    });

    it('spares a line of a block that reaches into the frame: a row label, a wrapped cell (#92)', () => {
      const row = (y: number, cells: [string, number][]) =>
        cells.map(([text, x]) => small(text, x, y));
      const lines = texts([
        at(1, [
          ...body(20, 700),
          ...row(400, [
            ['MC4R', 20],
            ['Known', 200],
            ['Yes', 540],
          ]),
          ...row(382, [['Lipids', 20]]),
          ...row(364, [
            ['PCSK9', 20],
            ['Novel', 200],
            ['Yes', 540],
          ]),
          ...row(355, [['(Evolocumab)', 540]]),
          ...row(346, [['since 2015', 540]]),
        ]),
      ]);
      expect(lines.slice(20)).toEqual([
        'MC4R Known Yes',
        'Lipids',
        'PCSK9 Novel Yes',
        '(Evolocumab)',
        'since 2015',
      ]);
    });

    it('spares a label between two rows of a table, over none of their cells', () => {
      // MDPI: a group's label is centred on its rows, in the margin the table spans into.
      const row = (y: number) => [
        small('0.94', 200, y),
        small('0.71', 300, y),
        small('12', 400, y),
      ];
      const between = [...row(400), small('Clip_005', 10, 394), ...row(388)];
      expect(texts([at(1, [...body(20, 700), ...between])]).slice(20)).toEqual([
        '0.94 0.71 12',
        'Clip_005',
        '0.94 0.71 12',
      ]);
      // Under the last row it is a line of the margin.
      const under = [...row(400), ...row(388), small('Clip_005', 10, 376)];
      expect(texts([at(1, [...body(20, 700), ...under])]).slice(20)).toEqual([
        '0.94 0.71 12',
        '0.94 0.71 12',
      ]);
    });

    it('drops a float’s own DOI set in the margin under the table or caption it names', () => {
      const lines = texts([
        at(1, [
          ...body(20, 700),
          small('Alpha', 20, 400),
          small('0.94', 300, 400),
          small('https://doi.org/10.1371/journal.pone.0310152.t001', 4, 388, 60),
          small('Beta', 20, 376),
        ]),
      ]);
      expect(lines.slice(20)).toEqual(['Alpha 0.94', 'Beta']);
    });

    it('spares a heading set over text that starts in the margin with it', () => {
      const wide = (text: string, y: number) => run(text, 10, y, { size: 9, width: 500 });
      const lines = texts([
        at(1, [
          ...body(20, 700),
          run('References', 10, 420, { bold: true, size: 10, width: 50 }),
          wide('1. Funder, A. A first entry set across the page and its margin.', 405),
          wide('2. Funder, B. A second entry set across the page and its margin.', 393),
        ]),
      ]);
      expect(lines).toContain('References');
    });

    it('is applied in time linear in a page of margin lines', async () => {
      const page = (n: number) => {
        const height = 400 + 12 * n;
        return [
          {
            height,
            number: 1,
            runs: [
              ...body(20, height - 100),
              ...Array.from({ length: n }, (_, i) => small('ab', 10, height - 360 - 12 * i)),
            ],
            width: 612,
          },
        ];
      };
      await expectLinear(page, layout, { from: 2_000, to: 32_000 });
    });
  });

  it('keeps a superscript ending a line that spans the gutter on that line', () => {
    const lines = texts([
      at(1, [
        ...columns(700, 10),
        run('Figure 2. Mean dose per body surface area across both arms, in mg/m', 72, 560, {
          size: 10,
          width: 420,
        }),
        run('2', 492, 563.5, { size: 6, width: 3 }),
        ...columns(540, 10),
      ]),
    ]);
    expect(lines).toContain('Figure 2. Mean dose per body surface area across both arms, in mg/m2');
    expect(lines).not.toContain('2');
  });
});
