/**
 * @fileoverview Where a page's columns part, on runs built by hand: a gutter that steps
 * aside under a first page's boxed abstract, one taken from the other pages, and a sidebar
 * beside the abstract.
 * @module tests/formats/pdf/page-columns.test
 */
import { describe, expect, it } from 'vitest';
import { layout } from '../../../src/formats/pdf/layout.js';
import type { Page, Run } from '../../../src/formats/pdf/load.js';
import { expectLinear } from '../../linear.js';
import { run } from './build-run.js';

const page = (number: number, runs: Run[], width = 612): Page => ({
  height: 792,
  number,
  runs,
  width,
});

/** `count` lines named `name 1`, `name 2`, … 12 pt apart from y `top` down, from x `from` to `to`. */
const lines = (
  name: string,
  [from, to]: [number, number],
  { count = 10, size = 10, top = 700 } = {},
): Run[] =>
  Array.from({ length: count }, (_, i) =>
    run(`${name} ${i + 1}`, from, top - 12 * i, { size, width: to - from }),
  );

/** What each column of page `number` holds, by its index, each run of numbered lines named once. */
const read = (pages: Page[], number = 1): [number, string][] => {
  const found: [number, string][] = [];
  for (const { column, page: at, text } of layout(pages).lines) {
    if (at !== number) continue;
    const name = text.replace(/ \d+$/, '');
    const last = found.at(-1);
    if (last?.[0] !== column || last[1] !== name) found.push([column, name]);
  }
  return found;
};

describe('a page’s gutter', () => {
  it('steps aside under a first page’s abstract that is wider than a column', () => {
    // Advanced Science: a boxed abstract beside a narrow column, over two even ones.
    const opening = [
      ...lines('Abstract line', [50, 370]),
      ...lines('Narrow line', [390, 560]),
      ...lines('Left line', [50, 295], { top: 560 }),
      ...lines('Right line', [310, 560], { top: 560 }),
    ];
    expect(read([page(1, opening)])).toEqual([
      [0, 'Abstract line'],
      [0, 'Left line'],
      [1, 'Narrow line'],
      [1, 'Right line'],
    ]);
  });

  it('steps aside only where that parts five more lines than it runs through', () => {
    // Over ten rows of even columns, five whose right side starts at 374: `past` of them run
    // on to 360 on the left, through the columns' gutter, and the others end at 300 before it.
    const opening = (past: number) => [
      ...lines('Past line', [50, 360], { count: past }),
      ...lines('Short line', [50, 300], { count: 5 - past, top: 700 - 12 * past }),
      ...lines('Beside line', [374, 560], { count: 5 }),
      ...lines('Left line', [50, 295], { top: 640 }),
      ...lines('Right line', [310, 560], { top: 640 }),
    ];
    // In one place it parts 12 and runs through 3; stepping aside it parts 15.
    expect(read([page(1, opening(3))])).toEqual([
      [0, 'Past line'],
      [0, 'Short line'],
      [0, 'Left line'],
      [1, 'Beside line'],
      [1, 'Right line'],
    ]);
    // With two past it, 13 less 2 against 15: those two span the page.
    expect(read([page(1, opening(2))]).slice(0, 2)).toEqual([
      [-1, 'Past line 1 Beside line'],
      [-1, 'Past line 2 Beside line'],
    ]);
  });

  it('is the other pages’ where text runs through the page’s own', () => {
    // A caption narrower than the column it stands in has more lines than the text over it.
    const columns = [...lines('Left line', [50, 295]), ...lines('Right line', [310, 560])];
    const captioned = [
      ...lines('Left line', [50, 295], { count: 20 }),
      ...lines('Right line', [310, 560], { count: 6 }),
      ...lines('Caption line', [390, 560], { count: 12, top: 600 }),
    ];
    const pages = [page(1, columns), page(2, captioned), page(3, columns)];
    expect(read(pages, 2)).toEqual([
      [0, 'Left line'],
      [1, 'Right line'],
      [1, 'Caption line'],
    ]);
  });

  it('is found on a page set larger than most of the document', () => {
    // Methods and references set at 8 pt outweigh the text of the first page, set at 10.
    const small = lines('Methods line set small across the page', [50, 560], {
      count: 50,
      size: 8,
    });
    const columns = [...lines('Left line', [50, 295]), ...lines('Right line', [310, 560])];
    expect(read([page(1, columns), page(2, small), page(3, small)])).toEqual([
      [0, 'Left line'],
      [1, 'Right line'],
    ]);
  });

  it('is sought in time linear in a first page’s lines', async () => {
    // Every line could be the last over a step: the columns narrow by turns.
    const opening = (n: number): Page[] => {
      const runs = Array.from({ length: n }, (_, i) => {
        const [end, start] = i < n / 2 ? [370, 390] : [295, 310];
        const y = 12 * (n - i);
        return [
          run('Left', 50, y, { size: 10, width: end - 50 }),
          run('Right', start, y, { size: 10, width: 560 - start }),
        ];
      }).flat();
      return [{ height: 14 * n, number: 1, runs, width: 612 }];
    };
    // The step is found: no line spans the page.
    expect(new Set(layout(opening(2_000)).lines.map((line) => line.column))).toEqual(
      new Set([0, 1]),
    );
    await expectLinear(opening, layout, { from: 500, to: 8_000 });
  });

  it('is sought in as many places on a page of any width', async () => {
    const wide = (n: number): Page[] => {
      const width = 10_000 * n;
      return [
        page(
          1,
          [
            ...lines('Left line', [0.1 * width, 0.48 * width]),
            ...lines('Right line', [0.52 * width, 0.9 * width]),
          ],
          width,
        ),
      ];
    };
    expect(read(wide(1))).toEqual([
      [0, 'Left line'],
      [1, 'Right line'],
    ]);
    await expectLinear(wide, layout, { from: 100, maxMs: 50, to: 400 });
  });
});

describe('a first-page margin column', () => {
  /**
   * A 7 pt sidebar of `count` lines at x 50 beside `prose` lines of 10 pt prose from x 190,
   * each sidebar line level with a prose line.
   */
  const sidebarPage = (count: number, prose = count): Run[] =>
    Array.from({ length: Math.max(count, prose) }, (_, i) => [
      ...(i < count
        ? [run(`Sidebar line ${i + 1}`, 50, 600 - 12 * i, { size: 7, width: 60 })]
        : []),
      ...(i < prose
        ? [
            run(
              `Abstract line ${i + 1} set in the body size across the measure`,
              190,
              600 - 12 * i,
              { size: 10, width: 300 },
            ),
          ]
        : []),
    ]).flat();

  it('reads the margin’s lines apart, ahead of the page’s others', () => {
    const { lines } = layout([{ height: 792, number: 1, runs: sidebarPage(6), width: 612 }]);
    expect(lines.map((line) => [line.column, line.text])).toEqual([
      ...Array.from({ length: 6 }, (_, i) => [-2, `Sidebar line ${i + 1}`]),
      ...Array.from({ length: 6 }, (_, i) => [
        0,
        `Abstract line ${i + 1} set in the body size across the measure`,
      ]),
    ]);
  });

  it('needs five small cells before the edge: four leave the sidebar on its rows', () => {
    // Six prose lines, so the prose-wide cells after the edge are enough either way.
    const columns = (count: number) =>
      layout([{ height: 792, number: 1, runs: sidebarPage(count, 6), width: 612 }]).lines.map(
        (line) => [line.column, line.cells.length],
      );
    expect(columns(5)).toEqual([...Array(5).fill([-2, 1]), ...Array(6).fill([0, 1])]);
    expect(columns(4)).toEqual([...Array(4).fill([0, 2]), ...Array(2).fill([0, 1])]);
  });

  describe('under a title set across the page', () => {
    /** Text at the body size across the page, which the abstract can be smaller than. */
    const text = lines('Text line', [50, 560], { count: 12, top: 380 });
    const title = [
      run('Two years of field trials of a drought-tolerant wheat in the', 50, 740, {
        size: 18,
        width: 500,
      }),
      run('uplands', 50, 718, { size: 18, width: 70 }),
    ];
    const sidebar = lines('Sidebar line', [50, 150], { count: 8, size: 7, top: 680 });
    const abstract = (size: number) =>
      lines('Abstract line', [190, 560], { count: 8, size, top: 680 });

    it('leaves out the title’s short last line over it and a heading under it', () => {
      const heading = run('1. Introduction', 50, 560, { bold: true, size: 10, width: 80 });
      expect(read([page(1, [...title, ...sidebar, ...abstract(10), heading, ...text])])).toEqual([
        [-2, 'Sidebar line'],
        [0, 'Two years of field trials of a drought-tolerant wheat in the'],
        [0, 'uplands'],
        [0, 'Abstract line'],
        [0, '1. Introduction'],
        [0, 'Text line'],
      ]);
    });

    it('is found beside an abstract set as small as it is', () => {
      expect(read([page(1, [...title, ...sidebar, ...abstract(8), ...text])]).slice(0, 4)).toEqual([
        [-2, 'Sidebar line'],
        [0, 'Two years of field trials of a drought-tolerant wheat in the'],
        [0, 'uplands'],
        [0, 'Abstract line'],
      ]);
    });

    it('takes in both of two lines that share a row with a larger one beside them', () => {
      // The sidebar's last two lines stand 3 pt above and 4 pt below a heading's baseline.
      const last = [
        run('Sidebar line 9', 50, 587, { size: 7, width: 100 }),
        run('INTRODUCTION', 190, 584, { bold: true, size: 14, width: 120 }),
        run('Sidebar line 10', 50, 580, { size: 7, width: 100 }),
      ];
      expect(
        read([page(1, [...title, ...sidebar, ...abstract(10), ...last, ...text])]).slice(0, 5),
      ).toEqual([
        [-2, 'Sidebar line'],
        [0, 'Two years of field trials of a drought-tolerant wheat in the'],
        [0, 'uplands'],
        [0, 'Abstract line'],
        [0, 'INTRODUCTION'],
      ]);
    });
  });

  it.each([8, 9, 9.5])(
    'leaves a structured abstract’s labels beside their parts, both set at %s pt',
    (size) => {
      const labels = ['Background', 'Objective:', 'METHODS', 'Results', 'Keywords'];
      const abstract = labels.flatMap((label, i) => [
        run(label, 60, 660 - 30 * i, { italic: true, size, width: 50 }),
        ...lines(`Part ${i + 1}, line`, [140, 560], { count: 2, size, top: 660 - 30 * i }),
      ]);
      const text = lines('Text line', [60, 560], { count: 20, size: 10.5, top: 480 });
      const read = layout([page(1, [...abstract, ...text])]).lines;
      expect(read.slice(0, 10).map((line) => [line.column, line.text])).toEqual(
        labels.flatMap((label, i) => [
          [0, `${label} Part ${i + 1}, line 1`],
          [0, `Part ${i + 1}, line 2`],
        ]),
      );
    },
  );

  it('seeks the edge in time linear in a page of cells', async () => {
    // Every prose-wide cell starts at an x of its own within the band an edge may lie in, so
    // each is a candidate edge; the text is too short for the gutter search to count it.
    const page = (n: number) => {
      const width = 40 * n;
      const runs = Array.from({ length: n }, (_, i) => [
        run('a', 1, 13 * n - 12 * i, { size: 7, width: 2 }),
        run('abc', width * (0.12 + (0.2 * i) / n), 13 * n - 12 * i, {
          size: 10,
          width: width / 5,
        }),
      ]).flat();
      return [{ height: 14 * n, number: 1, runs, width }];
    };
    // The edge is found: the `a` cells read apart as the margin.
    expect(new Set(layout(page(2_000)).lines.map((line) => line.column))).toEqual(new Set([-2, 0]));
    await expectLinear(page, layout, { from: 2_000, to: 32_000 });
  });
});
