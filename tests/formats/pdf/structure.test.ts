/**
 * @fileoverview How a PDF's lines become its parts: the size and weight its text is set in,
 * which headings are read against, headings wrapped over lines or run into a paragraph,
 * and labels that head no section.
 * @module tests/formats/pdf/structure.test
 */
import { describe, expect, it } from 'vitest';
import { textSize } from '../../../src/formats/pdf/body-type.js';
import { collect } from '../../../src/formats/pdf/collect.js';
import { parsePdf } from '../../../src/formats/pdf/index.js';
import type { Line } from '../../../src/formats/pdf/layout.js';
import type { Run } from '../../../src/formats/pdf/load.js';
import { runInHeading } from '../../../src/formats/pdf/run-in-labels.js';
import { outranks, untitled } from '../../../src/formats/pdf/section-tree.js';
import type { ScholarlyDocument, Section } from '../../../src/model/document.js';
import { expectLinear } from '../../linear.js';
import { buildPdf, type TextSpec } from './build-pdf.js';

async function parse(...pages: TextSpec[][]): Promise<ScholarlyDocument> {
  const result = await parsePdf(buildPdf({ pages }));
  if (!result.ok) throw new Error(`${result.error.reason}: ${result.error.message}`);
  return result.document;
}

/** Each section's title and what its blocks hold, in reading order. */
function contents(sections: Section[]): [string, string[]][] {
  return sections.flatMap((section) => [
    [
      section.title ?? '',
      section.blocks.map((block) =>
        block.type === 'figure' || block.type === 'table'
          ? `${block.label} | ${block.caption}`
          : 'text' in block
            ? block.text
            : block.type,
      ),
    ],
    ...contents(section.sections),
  ]);
}

/** Lines in one face, one every 12 points down from `y`. */
const lines = (font: TextSpec['font'], y: number, texts: string[]): TextSpec[] =>
  texts.map((text, i) => ({ ...(font && { font }), text, x: 72, y: y - i * 12 }));

describe('a reference list set smaller than the text it outweighs', () => {
  const PROSE = [
    'Trees were planted three metres apart in rows five metres apart, and each',
    'of them was pruned in the first winter so that light reached the lower wood.',
    'No water was given after the second summer, when the roots had taken hold.',
    'Fruit was counted by hand on every tree, then weighed and cut open so that',
    'the share of peel, pulp and seed in each of the harvests could be measured.',
  ];

  it('takes the text’s size from the pages before the list', async () => {
    const document = await parse(
      [
        { font: 'bold', size: 20, text: 'A study of orchard trees', x: 72, y: 720 },
        { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 690 },
        ...PROSE.map((text, i) => ({ text, x: 72, y: 675 - i * 12 })),
        { size: 8, text: 'Figure 1. Rows of trees seen from the north side', x: 72, y: 580 },
      ],
      [
        { font: 'bold', size: 12, text: 'References', x: 72, y: 690 },
        ...Array.from({ length: 12 }, (_, i) => ({
          size: 8,
          text: `${i + 1}. Author AB, Writer CD. The yield of orchard trees, part ${i + 1}. J Fruit. 2001;${i + 1}:1-9.`,
          x: 72,
          y: 670 - i * 12,
        })),
      ],
    );
    expect(contents(document.body)).toEqual([
      ['Introduction', [PROSE.join(' '), 'Figure 1 | Rows of trees seen from the north side']],
    ]);
    expect(document.references).toHaveLength(12);
  });

  it('reads a supplement set larger than the paper as text after the list, not as headings', async () => {
    const SUPPLEMENT = [
      'Fresh leaves were ground in liquid nitrogen and kept at',
      'minus eighty degrees until the day they were measured.',
      'Each of the samples was then measured three times over.',
    ];
    const document = await parse(
      [
        { font: 'bold', size: 20, text: 'A study of orchard trees', x: 72, y: 720 },
        { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 690 },
        ...PROSE.map((text, i) => ({ text, x: 72, y: 675 - i * 12 })),
      ],
      [
        { font: 'bold', size: 12, text: 'References', x: 72, y: 690 },
        ...['Author AB. Orchard trees. J Fruit. 2001;1:1-9.', 'Writer CD. Pears. 2002;2:1-9.'].map(
          (text, i) => ({ size: 8, text: `${i + 1}. ${text}`, x: 72, y: 670 - i * 12 }),
        ),
      ],
      [
        ...SUPPLEMENT.map((text, i) => ({ size: 12, text, x: 72, y: 700 - i * 15 })),
        { font: 'bold', size: 12, text: 'Leaf measurements', x: 72, y: 625 },
        ...SUPPLEMENT.map((text, i) => ({ size: 12, text, x: 72, y: 610 - i * 15 })),
      ],
    );
    expect(document.references.map((entry) => entry.text)).toEqual([
      'Author AB. Orchard trees. J Fruit. 2001;1:1-9.',
      'Writer CD. Pears. 2002;2:1-9.',
    ]);
    expect(contents(document.body)).toEqual([['Introduction', [PROSE.join(' ')]]]);
    expect(contents(document.back)).toEqual([
      ['', [SUPPLEMENT.join(' ')]],
      ['Leaf measurements', [SUPPLEMENT.join(' ')]],
    ]);
  });

  it('takes it from the whole document when little text comes before a line so named', async () => {
    const document = await parse(
      [
        { font: 'bold', size: 20, text: 'A study of orchard trees', x: 72, y: 720 },
        { size: 8, text: 'Jane Doe and Richard Roe, Faculty of Orchards', x: 72, y: 690 },
      ],
      [
        { size: 8, text: 'References', x: 400, y: 700 },
        { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 690 },
        ...PROSE.map((text, i) => ({ text, x: 72, y: 675 - i * 12 })),
      ],
    );
    expect(contents(document.body)).toEqual([['Introduction', [PROSE.join(' ')]]]);
  });
});

describe('a heading wrapped over lines, or run into its paragraph', () => {
  /** A column 330 points wide of 10 pt text, each line as wide as it runs. */
  const FILL = [
    'Each fruit was counted before the harvest of the year, then weighed',
    'and cut open to measure how much of it was peel and how much pulp.',
  ];
  /** The outline and text under `1 Results` of a page holding `specs` from `y` 680 down. */
  const sections = async (specs: TextSpec[]) =>
    contents(
      (
        await parse([
          { font: 'bold', size: 20, text: 'A study of orchard trees', x: 72, y: 720 },
          { font: 'bold', size: 12, text: '1 Results', x: 72, y: 695 },
          ...FILL.map((text, i) => ({ text, x: 72, y: 680 - i * 12 })),
          ...specs,
        ])
      ).body,
    );
  const after = FILL.join(' ');

  it('takes a bold heading whose last line goes on as text, hyphen and all', async () => {
    expect(
      await sections([
        {
          font: 'bold',
          text: 'Trees pruned in the first winter carry far more fruit than un-',
          x: 72,
          y: 640,
        },
        { font: 'bold', text: 'pruned trees', x: 72, y: 628 },
        { text: '. To measure this we counted the fruit on both,', x: 134.5, y: 628 },
        {
          text: 'in each of the three harvests that followed the pruning of the wood.',
          x: 72,
          y: 616,
        },
      ]),
    ).toEqual([
      ['Results', [after]],
      [
        'Trees pruned in the first winter carry far more fruit than unpruned trees',
        [
          'To measure this we counted the fruit on both, in each of the three harvests that followed the pruning of the wood.',
        ],
      ],
    ]);
  });

  it('takes a numbered italic heading whole, over full lines and into its paragraph', async () => {
    expect(
      await sections([
        {
          font: 'italic',
          text: '1.1. Likelihood of choosing the peel over the pulp of a whole fruit as',
          x: 72,
          y: 640,
        },
        { font: 'italic', text: 'the preferred part', x: 72, y: 628 },
        ...FILL.map((text, i) => ({ text, x: 72, y: 604 - i * 12 })),
        {
          font: 'italic',
          text: '1.2. Likelihood of choosing the pulp over the peel of a fruit as',
          x: 72,
          y: 568,
        },
        { font: 'italic', text: 'preferred part.', x: 72, y: 556 },
        { text: 'Those asked chose the pulp of the fruit.', x: 142, y: 556 },
        { font: 'italic', text: '1.3. Counting.', x: 72, y: 532 },
        { text: 'Each fruit was counted twice.', x: 140, y: 532 },
      ]),
    ).toEqual([
      ['Results', [after]],
      [
        'Likelihood of choosing the peel over the pulp of a whole fruit as the preferred part',
        [after],
      ],
      [
        'Likelihood of choosing the pulp over the peel of a fruit as preferred part',
        ['Those asked chose the pulp of the fruit.'],
      ],
      ['Counting', ['Each fruit was counted twice.']],
    ]);
  });

  it('takes a run-in label whose full stop is set in the text’s face', async () => {
    expect(
      await sections([
        { font: 'bold', text: 'Pruning', x: 72, y: 640 },
        { text: '. Each tree was pruned in the first winter after it was set.', x: 110, y: 640 },
      ]),
    ).toEqual([
      ['Results', [after]],
      ['Pruning', ['Each tree was pruned in the first winter after it was set.']],
    ]);
  });

  it('leaves a label that only numbers or names a statement in its paragraph', async () => {
    const [results, ...others] = await sections([
      { font: 'bold', text: 'Step 1.', x: 72, y: 640 },
      { text: 'Each tree was pruned in the first winter.', x: 112, y: 640 },
      { font: 'bold', text: 'Proof.', x: 72, y: 610 },
      { text: 'No tree was watered after the second summer.', x: 106, y: 610 },
      { font: 'bold', text: 'S1 Table.', x: 72, y: 580 },
      { text: 'The yield of every tree in each of the years.', x: 122, y: 580 },
      { font: 'bold', text: 'Scenario-1', x: 72, y: 550 },
      { text: ': Fruit is picked by hand.', x: 123.5, y: 550 },
      { font: 'bold', text: 'r0', x: 72, y: 520 },
      { text: ': the share of the peel.', x: 81.5, y: 520 },
    ]);
    expect(others).toEqual([]);
    expect(results?.[1].join(' ')).toBe(
      `${after} Step 1. Each tree was pruned in the first winter. Proof. No tree was watered after the second summer. S1 Table. The yield of every tree in each of the years. Scenario-1: Fruit is picked by hand. r0: the share of the peel.`,
    );
  });

  it('reads a section’s name in lower case, ending a paragraph on a line of its own, as its text', async () => {
    const [results, ...others] = await sections([
      {
        text: 'The pulp of every fruit was weighed again at the end of all of the',
        x: 72,
        y: 640,
      },
      { text: 'experiments.', x: 72, y: 628 },
      { text: 'No tree was watered after the second summer.', x: 72, y: 604 },
    ]);
    expect(others).toEqual([]);
    expect(results?.[1].join(' ')).toBe(
      `${after} The pulp of every fruit was weighed again at the end of all of the experiments. No tree was watered after the second summer.`,
    );
  });

  it('leaves the next heading alone where a short one did not wrap', async () => {
    expect(
      (
        await sections([
          { font: 'bold', text: 'Orchard', x: 72, y: 640 },
          { font: 'bold', text: 'Pruning.', x: 72, y: 628 },
          { text: 'Each tree was pruned in the first winter.', x: 115, y: 628 },
        ])
      ).map(([title]) => title),
    ).toEqual(['Results', 'Orchard', 'Pruning']);
  });
});

describe('prose set in the type of a heading', () => {
  /** Lines of a justified column: sentences end inside some, at one's end, and on a short last one. */
  const BOLD = [
    'Fruit trees carry less in the year after a heavy crop,',
    'and growers have pruned them for long to even this out.',
    'How much of the wood should go is not known. Here we',
    'count the fruit of trees pruned to three heights, over',
    'the ten harvests after the wood of each was cut away.',
    'Trees cut to half their height carried as much fruit as',
    'those let be, and the crop varied less between years.',
    'The fruit was as large on both, though it hung lower on',
    'the trees that were cut, so it took less time to pick.',
    'Pruning evens out the crop.',
  ];
  const TEXT = [
    'Each fruit was counted before the harvest, then weighed',
    'and cut open to measure how much of it was only peel,',
    'how much of it was pulp, and how many seeds it held at',
    'each of the three heights that the trees were cut to in',
    'the first of the winters, before any of them had borne.',
  ];
  const text = TEXT.join(' ');
  const column = (font: 'bold' | 'regular', texts: string[], x: number, y: number) =>
    texts.map((line, i) => ({ font, size: 9, text: line, x, y: y - i * 11 }));
  const heading = (title: string, x: number, y: number) => ({
    font: 'bold' as const,
    size: 12,
    text: title,
    x,
    y,
  });
  const title = {
    font: 'bold' as const,
    size: 20,
    text: 'A study of orchard trees',
    x: 60,
    y: 740,
  };
  const right = [600, 530, 460, 390, 320].flatMap((y) => column('regular', TEXT, 320, y));

  it('reads a bold abstract with no heading as the abstract', async () => {
    const document = await parse([
      title,
      ...column('bold', BOLD, 60, 700),
      heading('1 Introduction', 60, 560),
      ...column('regular', TEXT, 60, 540),
      ...right,
    ]);
    expect(document.abstracts?.map(({ sections }) => contents(sections))).toEqual([
      [['', [BOLD.join(' ')]]],
    ]);
    expect(contents(document.body)).toEqual([['Introduction', Array(6).fill(text)]]);
  });

  it('reads a bold paragraph of the body as text, to its last line in the next column', async () => {
    const document = await parse([
      title,
      heading('1 Results', 60, 700),
      ...column('regular', TEXT, 60, 680),
      ...column('bold', BOLD.slice(0, 8), 60, 610),
      ...column('bold', BOLD.slice(8), 320, 680),
      ...right,
    ]);
    expect(contents(document.body)).toEqual([
      ['Results', [text, BOLD.join(' '), ...Array(5).fill(text)]],
    ]);
  });

  it.each([
    ['under it', 'DISCUSSION', 60, 500],
    ['in the next column', 'Fruit left on the tree', 320, 640],
    ['atop the next column', 'DISCUSSION', 320, 680],
  ])('opens a section at a heading in its type %s', async (_, name, x, y) => {
    const document = await parse([
      title,
      heading('1 Results', 60, 700),
      ...column('regular', TEXT, 60, 680),
      ...column('bold', BOLD, 60, 610),
      ...column('bold', [name], x, y),
      ...right,
    ]);
    expect(contents(document.body)).toEqual([
      ['Results', [text, BOLD.join(' ')]],
      [name, Array(5).fill(text)],
    ]);
  });

  it('takes a heading of six lines whole', async () => {
    const question = [
      'To what extent does pruning a tree to half',
      'its height in the first winter change how',
      'much fruit it carries, how large the fruit',
      'is, how low it hangs, and how much the',
      'crop varies across the three heights and',
      'the ten harvests compared?',
    ];
    const document = await parse([
      title,
      heading('1 Results', 60, 700),
      ...column('regular', TEXT, 60, 680),
      ...question.map((line, i) => heading(line, 60, 600 - i * 14)),
      ...column('regular', TEXT, 60, 500),
      ...right,
    ]);
    expect(contents(document.body).map(([name]) => name)).toEqual(['Results', question.join(' ')]);
  });
});

describe('an introduction under no heading', () => {
  const ABSTRACT = [
    'Fruit trees carry less in the year after a heavy crop, and growers have pruned them for long',
    'to even this out, though how much of the wood should go is not known. Here we count the fruit',
    'of trees pruned to three heights over ten harvests. Trees cut to half their height carried as',
    'much fruit as those let be, and the crop varied less between the years.',
  ];
  const INTRODUCTION = [
    'Orchards are planted for thirty years or more, and what is done to',
    'a tree in its first winters is still seen in the last crops. Most of',
    'what growers know of this was handed down to them, and very little',
    'of it was ever measured on more than a few trees in one field.',
  ];
  const MORE = [
    'Light reaches less than half of the leaves of a tree that is never',
    'cut, and the wood in its shade bears nothing after the sixth year.',
    'The trees we chose stood in one field, on one kind of soil, so that',
    'all that set them apart was the height to which they had been cut.',
  ];
  const text = (font: 'bold' | 'regular', texts: string[], x: number, y: number, size = 9) =>
    texts.map((line, i) => ({ font, size, text: line, x, y: y - i * (size + 2) }));
  const heading = (title: string, x: number, y: number) => ({
    font: 'bold' as const,
    size: 11,
    text: title,
    x,
    y,
  });
  const top = [
    { font: 'bold' as const, size: 20, text: 'A study of orchard trees', x: 60, y: 740 },
    { size: 11, text: 'Jane Doe and Richard Roe', x: 60, y: 715 },
  ];
  const abstracts = (document: ScholarlyDocument) =>
    document.abstracts?.map(({ sections }) => contents(sections));

  it('is the body’s opening section after an abstract in bold, and its headings are read', async () => {
    const document = await parse(
      [...top, ...text('bold', ABSTRACT, 60, 690), ...text('regular', INTRODUCTION, 60, 630)],
      [
        ...text('regular', MORE, 60, 740),
        heading('Fruit left on the tree', 60, 680),
        ...text('regular', MORE, 60, 664),
        heading('Conclusion', 60, 600),
        ...text('regular', INTRODUCTION, 60, 584),
      ],
    );
    expect(abstracts(document)).toEqual([[['', [ABSTRACT.join(' ')]]]]);
    expect(contents(document.body)).toEqual([
      ['', [INTRODUCTION.join(' '), MORE.join(' ')]],
      ['Fruit left on the tree', [MORE.join(' ')]],
      ['Conclusion', [INTRODUCTION.join(' ')]],
    ]);
  });

  it('is told from an abstract in its own type by its narrower measure', async () => {
    const columns = (y: number) => [
      ...text('regular', INTRODUCTION, 40, y, 7.5),
      ...text('regular', MORE, 320, y, 7.5),
    ];
    const document = await parse(
      [...top, ...text('regular', ABSTRACT, 60, 690, 7.5)],
      [
        ...[740, 690, 640].flatMap(columns),
        heading('Results', 320, 590),
        ...text('regular', INTRODUCTION, 320, 574, 7.5),
      ],
    );
    expect(abstracts(document)).toEqual([[['', [ABSTRACT.join(' ')]]]]);
    expect(contents(document.body).map(([name, blocks]) => [name, blocks.length])).toEqual([
      ['', 6],
      ['Results', 1],
    ]);
  });

  it('is kept where back matter alone is headed', async () => {
    const document = await parse(
      [
        ...top,
        ...text('regular', ABSTRACT, 60, 690, 10),
        ...text('regular', INTRODUCTION, 60, 620),
      ],
      [
        ...text('regular', MORE, 60, 740),
        heading('Acknowledgements', 60, 680),
        ...text('regular', ['We thank the growers who lent us their trees for so long.'], 60, 664),
        heading('Keywords', 60, 640),
        ...text('regular', ['crops, fruit, orchards, pruning'], 60, 624),
      ],
    );
    expect(abstracts(document)).toEqual([[['', [ABSTRACT.join(' ')]]]]);
    expect(contents(document.body)[0]).toEqual(['', [INTRODUCTION.join(' '), MORE.join(' ')]]);
  });

  it('leaves every paragraph before the first heading to the abstract when they are set alike', async () => {
    const labelled = (label: string, x: number, [first = '', ...rest]: string[], y: number) => [
      { font: 'bold' as const, size: 9, text: label, x: 60, y },
      { size: 9, text: first, x, y },
      ...text('regular', rest, 60, y - 11),
    ];
    const background = [
      'Growers have pruned their trees for long, to even',
      ...INTRODUCTION.slice(1),
    ];
    const methods = ['Light reaches less than half of the leaves of it,', ...MORE.slice(1)];
    const document = await parse([
      ...top,
      ...labelled('Background:', 119, background, 690),
      ...labelled('Methods:', 103, methods, 640),
      heading('1 Introduction', 60, 580),
      ...text('regular', INTRODUCTION, 60, 564),
      ...text('regular', MORE, 60, 510),
    ]);
    expect(abstracts(document)).toEqual([
      [
        ['Background', [background.join(' ')]],
        ['Methods', [methods.join(' ')]],
      ],
    ]);
    expect(contents(document.body)).toEqual([
      ['Introduction', [INTRODUCTION.join(' '), MORE.join(' ')]],
    ]);
  });

  it('follows an abstract that runs on past the licence at the foot of its page', async () => {
    const [first, last] = [ABSTRACT.slice(0, 3), ABSTRACT.slice(3)];
    const licence = [
      '© 2020 The Authors. Published under the terms of the Creative Commons Attribution License,',
      'which permits unrestricted use, provided the original author and source are credited.',
    ];
    const document = await parse(
      [...top, ...text('regular', first, 60, 120), ...text('regular', licence, 60, 50)],
      [
        ...text('regular', last, 60, 740),
        heading('Introduction', 60, 700),
        ...text('regular', [...INTRODUCTION, ...MORE], 60, 684),
      ],
    );
    expect(abstracts(document)).toEqual([[['', [ABSTRACT.join(' ')]]]]);
    expect(contents(document.body).map(([name]) => name)).toEqual(['Introduction']);
  });

  it('is no abstract when the whole text is set alike under no heading', async () => {
    const document = await parse([
      ...top,
      ...text('regular', INTRODUCTION, 60, 690),
      ...text('regular', [...MORE, ...INTRODUCTION], 60, 636),
      heading('Acknowledgements', 60, 530),
      ...text('regular', ['We thank the growers who lent us their trees for so long.'], 60, 514),
    ]);
    expect(document.abstracts ?? []).toEqual([]);
    expect(contents(document.body)).toEqual([
      ['', [INTRODUCTION.join(' '), [...MORE, ...INTRODUCTION].join(' ')]],
    ]);
  });

  it('reads the first line under an abstract’s heading as its text, though larger than the body', async () => {
    const summary = [
      'Many of the trees that growers plant today are cut to half their height in',
      'the first winter. We show that the fruit is as large on both, and that it',
      'hangs lower. Our count covers ten harvests.',
    ];
    const document = await parse([
      ...top,
      heading('SUMMARY', 60, 690),
      ...text('regular', summary, 60, 674, 10.5),
      heading('INTRODUCTION', 60, 620),
      ...text('regular', INTRODUCTION, 60, 604),
      ...text('regular', MORE, 60, 550),
    ]);
    expect(abstracts(document)).toEqual([[['', [summary.join(' ')]]]]);
    expect(contents(document.body)).toEqual([
      ['INTRODUCTION', [INTRODUCTION.join(' '), MORE.join(' ')]],
    ]);
  });
});

describe('a text layer set mostly in bold (#90)', () => {
  it('reads headings from size and numbering, and bold lines as text', async () => {
    const document = await parse([
      { font: 'bold', size: 20, text: 'Doringlose turksvye in die Pretoriagebied', x: 72, y: 720 },
      { font: 'bold', size: 12, text: 'Abstract', x: 72, y: 690 },
      ...lines('bold', 675, [
        'Fifteen cultivars were evaluated for three seasons in a row',
        'and the yield of each of them was recorded every year.',
      ]),
      { font: 'bold', size: 12, text: '1 Procedure', x: 72, y: 630 },
      ...lines('bold', 615, [
        'Die opbrengs en die massa van die vrugte',
        'is oor drie jaar in die boord bepaal.',
      ]),
      ...lines('bold', 579, ['Skaal:', '1 = skil verwyder moeilik']),
      { font: 'bold', size: 8, text: 'TABEL 1', x: 72, y: 530 },
      { font: 'bold', size: 8, text: 'Gemiddelde vrugopbrengs per kultivar', x: 72, y: 520 },
      ...lines('bold', 480, ['Fresno het die meeste vrugte gedra', 'in al drie die seisoene.']),
      ...lines(undefined, 440, ['A note in regular type.']),
    ]);
    expect(document.abstracts[0]?.sections).toHaveLength(1);
    expect(contents(document.body)).toEqual([
      [
        'Procedure',
        [
          'Die opbrengs en die massa van die vrugte is oor drie jaar in die boord bepaal.',
          'Skaal: 1 = skil verwyder moeilik',
          'TABEL 1 | Gemiddelde vrugopbrengs per kultivar',
          'Fresno het die meeste vrugte gedra in al drie die seisoene.',
          'A note in regular type.',
        ],
      ],
    ]);
  });

  it('keeps bold as a heading’s mark where less than half of the text is bold', async () => {
    const document = await parse([
      { font: 'bold', size: 20, text: 'A study of layout inference', x: 72, y: 720 },
      { font: 'bold', size: 12, text: '1 Procedure', x: 72, y: 690 },
      ...lines('bold', 675, ['Orchard layout']),
      ...lines(undefined, 663, [
        'Trees were planted three metres apart in rows five metres apart.',
      ]),
      ...lines('bold', 639, ['Fruit counted by hand']),
      ...lines(undefined, 627, [
        'Each fruit was counted before the harvest of the year, then weighed',
        'and cut open to measure how much of it was peel and how much pulp.',
      ]),
    ]);
    expect(contents(document.body).map(([title]) => title)).toEqual([
      'Procedure',
      'Orchard layout',
      'Fruit counted by hand',
    ]);
  });
});

describe('bounds on headings', () => {
  const run = (text: string, bold: boolean, x: number, y: number): Run => ({
    bold,
    italic: false,
    math: false,
    size: 10,
    text,
    width: 300,
    x,
    y,
  });
  const line = (runs: Run[], y: number): Line => ({
    bold: runs.every((part) => part.bold),
    cells: [runs],
    column: 0,
    math: 0,
    page: 1,
    right: 372,
    size: 10,
    text: runs.map((part) => part.text).join(' '),
    x: 72,
    y,
  });

  it.each([
    ['one endless run of them, which is prose', Number.POSITIVE_INFINITY],
    ['runs of six, which are headings', 6],
  ])('reads wrapped heading lines in time linear in them: %s', async (_, each) => {
    const none = { front: new Set<Line>(), notes: new Set<Line>() };
    for (const text of ['Heading set in bold that', 'heading set in bold un-'])
      await expectLinear(
        (n) =>
          Array.from({ length: n }, (_, i) => ({
            ...line(
              [run(i ? (i % 6 ? text : 'Trees and fruit') : '1 Results', true, 72, -i * 12)],
              -i * 12,
            ),
            page: 1 + Math.floor(i / each),
          })),
        (all) =>
          collect({ bodySize: 10, lineGap: 12, lines: all, printed: new Set() }, new Set(), none),
        { from: 1_000, to: 32_000 },
      );
  });

  it.each([
    ['one paragraph', () => 12],
    ['a long paragraph and a line under it, over and over', (i: number) => (i % 2 ? 40 : 12)],
    ['half in one paragraph, half in lines apart', (i: number, n: number) => (i < n / 2 ? 12 : 40)],
  ])('looks for an introduction in time linear in the front matter: %s', async (_, gap) => {
    const none = { front: new Set<Line>(), notes: new Set<Line>() };
    await expectLinear(
      (n) => {
        let y = 0;
        return Array.from({ length: n }, (_, i) => {
          y -= gap(i, n);
          return line([run('the trees were cut to half of their height', false, 72, y)], y);
        });
      },
      (all) =>
        collect({ bodySize: 8, lineGap: 12, lines: all, printed: new Set() }, new Set(), none),
      { from: 1_000, to: 32_000 },
    );
  });

  it.each([
    ['back matter after one section', (i: number) => (i ? 'Funding' : 'Methods')],
    [
      'the parts of one section after back matter',
      (i: number, n: number) => (i === n - 1 ? 'Results' : (['Methods', 'Funding'][i] ?? 'Trees')),
    ],
    [
      'sections with back matter in each, then back matter alone',
      (i: number, n: number) =>
        (i < n / 2 ? ['Methods', 'Funding', 'Trees'][i % 3] : undefined) ?? 'Funding',
    ],
  ])(
    'puts parts back under their sections in time linear in the headings: %s',
    async (_, title) => {
      const none = { front: new Set<Line>(), notes: new Set<Line>() };
      await expectLinear(
        (n) =>
          Array.from({ length: n }, (_, i) => {
            const text = title(i, n);
            const size = text === 'Methods' || text === 'Results' ? 14 : 10;
            return { ...line([{ ...run(text, true, 72, 700), size }], 700), page: i + 1, size };
          }),
        (all) =>
          collect({ bodySize: 10, lineGap: 12, lines: all, printed: new Set() }, new Set(), none),
        { from: 1_000, to: 64_000 },
      );
    },
  );

  it('reads one endless run as a label or a list’s heading in time linear in it', async () => {
    for (const piece of ['1.', ' ', 'A', 'Step ', 'r e '])
      await expectLinear(
        (n) => piece.repeat(n / piece.length),
        (text) => {
          textSize([
            { height: 792, number: 1, runs: [run('Text', false, 72, 700)], width: 612 },
            { height: 792, number: 2, runs: [run(text, false, 72, 700)], width: 612 },
          ]);
          for (const label of [`1.1. ${text}`, `Step ${text}`, `S1 ${text}`])
            runInHeading(
              line([run(label, true, 72, 700), run('. Text', false, 372, 700)], 700),
              undefined,
            );
        },
        { from: 5_000, to: 320_000 },
      );
  });
});

describe('small type in a section set at the body’s size', () => {
  const PROSE = [
    'Trees were planted three metres apart in rows five metres apart, and each',
    'of them was pruned in the first winter so that light reached the lower wood.',
    'No water was given after the second summer, when the roots had taken hold.',
    'Fruit was counted by hand on every tree, then weighed and cut open so that',
    'the share of peel, pulp and seed in each of the harvests could be measured.',
  ];
  const small = (text: string, x: number, y: number, font?: TextSpec['font']): TextSpec => ({
    ...(font && { font }),
    size: 8,
    text,
    x,
    y,
  });
  const COSTS = 'What each of the orchards cost is given in Table 1.';
  /** A paper whose second page holds its last section, `2 Costs`: `text`, then `specs` from `y` 600 down. */
  const paper = (specs: TextSpec[], text = [COSTS]) =>
    parse(
      [
        { font: 'bold', size: 20, text: 'A study of orchard trees', x: 72, y: 720 },
        { font: 'bold', size: 12, text: '1 Introduction', x: 72, y: 690 },
        ...lines(undefined, 675, PROSE),
      ],
      [
        { font: 'bold', size: 12, text: '2 Costs', x: 72, y: 680 },
        ...lines(undefined, 665, text),
        ...specs.map((spec) => ({ ...spec, y: spec.y + 60 })),
      ],
    );

  it('keeps the last lines of a table that outweighs the text around it', async () => {
    const document = await paper([
      small('Table 1. What each orchard cost', 72, 540),
      ...['Orchard|Trees|Remarks', 'North|120|None', 'South|340|Pruned twice'].flatMap((row, i) =>
        row.split('|').map((cell, k) => small(cell, 72 + 120 * k, 522 - i * 14)),
      ),
      small('West', 72, 480),
      small('95', 192, 480),
      small('Set again after the frost of', 312, 480),
      small('the first winter, then left', 312, 471),
      small('without water for the two', 312, 462),
      small('years in which the well was', 312, 453),
      small('dry', 312, 444),
    ]);
    const [, costs] = document.body;
    expect(costs?.blocks.map((block) => block.type)).toEqual(['paragraph', 'table']);
    expect(costs?.blocks[1]).toMatchObject({
      rows: [
        ['Orchard', 'Trees', 'Remarks'],
        ['North', '120', 'None'],
        ['South', '340', 'Pruned twice'],
        [
          'West',
          '95',
          'Set again after the frost of the first winter, then left without water for the two years in which the well was dry',
        ],
      ],
    });
  });

  it('keeps the small lines set under a table’s last row as its note, apart from its rows', async () => {
    const table = [
      small('Table 1. What each orchard cost', 72, 540),
      ...['Orchard|Trees', 'North|120', 'South|340'].flatMap((row, i) =>
        row.split('|').map((cell, k) => small(cell, 72 + 120 * k, 522 - i * 14)),
      ),
    ];
    const document = await paper([
      ...table,
      small('Trees are those alive in the spring of the first year; those that', 72, 480),
      small('were set again after the frost are counted once.', 72, 471),
      { text: 'The cost of water is left out of the sums given above.', x: 72, y: 440 },
    ]);
    const [, costs] = document.body;
    expect(costs?.blocks[1]).toMatchObject({
      footnotes: [
        'Trees are those alive in the spring of the first year; those that were set again after the frost are counted once.',
      ],
      rows: [
        ['Orchard', 'Trees'],
        ['North', '120'],
        ['South', '340'],
      ],
    });
    const plain = await paper([
      ...table,
      { text: 'The cost of water is left out of the sums given above.', x: 72, y: 480 },
    ]);
    expect(plain.body[1]?.blocks[1]).not.toHaveProperty('footnotes');
  });

  it('keeps the rows of a table whose header wraps at the text’s own size', async () => {
    const document = await paper([
      small('Table 1. What each orchard cost', 72, 540),
      { text: 'Orchard', x: 72, y: 522 },
      { text: 'Trees', x: 192, y: 522 },
      { text: '(whole rows)', x: 192, y: 511 },
      ...['North|120', 'South|340', 'West|95'].flatMap((row, i) =>
        row.split('|').map((cell, k) => small(cell, 72 + 120 * k, 494 - i * 14)),
      ),
    ]);
    expect(document.body[1]?.blocks[1]).toMatchObject({
      rows: expect.arrayContaining([
        ['North', '120'],
        ['South', '340'],
        ['West', '95'],
      ]),
    });
  });

  it('reads prose set smaller after the text, and drops a figure’s lettering', async () => {
    const statement = [
      'Contributors: both authors planned the study and counted the fruit.',
      'The second author weighed it and wrote the first draft of the paper.',
    ];
    const kept = await paper(
      statement.map((line, i) => small(line, 72, 530 - i * 10)),
      PROSE,
    );
    expect(contents(kept.body).at(-1)).toEqual(['Costs', [PROSE.join(' '), statement.join(' ')]]);
    const lettering = await paper(
      ['Peel', 'Pulp', 'Seed of', 'each fruit'].map((line, i) => small(line, 72, 530 - i * 10)),
      PROSE,
    );
    expect(contents(lettering.body).at(-1)).toEqual(['Costs', [PROSE.join(' ')]]);
  });

  it('keeps prose set smaller between the text and a captioned float', async () => {
    const prose = [
      'Trees were planted in rows that ran from north to south, and watered',
      'in the dry weeks of the first two summers. Each was cut in the winter',
      'by the same two growers, who were told only the height to cut it to.',
    ];
    const specs = prose.map((line, i) => small(line, 72, 530 - i * 10));
    const figure = await paper(
      [...specs, small('Figure 2. The orchard in the winter of the first year', 72, 440)],
      PROSE,
    );
    expect(contents(figure.body).at(-1)).toEqual([
      'Costs',
      [PROSE.join(' '), prose.join(' '), 'Figure 2 | The orchard in the winter of the first year'],
    ]);
    const table = await paper(
      [
        ...specs,
        small('Table 1. What each orchard cost', 72, 440),
        ...['Orchard|Trees', 'North|120', 'South|340'].flatMap((row, i) =>
          row.split('|').map((cell, k) => small(cell, 72 + 120 * k, 422 - i * 14)),
        ),
      ],
      PROSE,
    );
    const [text, rest, costs] = table.body.at(-1)?.blocks ?? [];
    expect([text, rest]).toMatchObject([{ text: PROSE.join(' ') }, { text: prose.join(' ') }]);
    expect(costs).toMatchObject({
      rows: [
        ['Orchard', 'Trees'],
        ['North', '120'],
        ['South', '340'],
      ],
    });
  });

  it('reads an interview set smaller after the text, its line numbers and speakers set apart', async () => {
    const said = [
      'you wrote that the trees were left to themselves in',
      'the second year, and I would like to know who chose',
      'that and what the growers around you thought of it',
      'because most of them would never have left a field',
      'like that one alone for so long without any water',
    ];
    const document = await paper(
      [
        ...said.map((line, i) => small(line, 180, 530 - i * 10)),
        small('5', 72, 530),
        small('reporter', 100, 530),
      ],
      PROSE,
    );
    const read = contents(document.body).at(-1)?.[1].join(' ') ?? '';
    for (const line of said.slice(1)) expect(read).toContain(line);
  });

  it('opens back matter at its name in a face of its own, with no stop after it', async () => {
    const document = await paper([
      small('Funding', 72, 530, 'bold'),
      small('This work was paid for by the growers of the north side.', 106, 530),
      small('Contributors', 72, 510, 'bold'),
      small('AB and CD counted the fruit.', 122, 510),
      small('Author contributions', 72, 490, 'italic'),
      small('—A. B. planted the trees.', 142, 490),
      small('Declaration', 72, 470, 'italic'),
      small(', as every grower knows, is a word for a promise.', 112, 470),
    ]);
    expect(document.body.map((section) => section.title)).toEqual(['Introduction', 'Costs']);
    expect(contents(document.back)).toEqual([
      ['Funding', ['This work was paid for by the growers of the north side.']],
      ['Contributors', ['AB and CD counted the fruit.']],
      [
        'Author contributions',
        [
          'A. B. planted the trees.',
          '*Declaration*, as every grower knows, is a word for a promise.',
        ],
      ],
    ]);
    expect(document.back.map((section) => section.kind)).toEqual([
      'declarations',
      'declarations',
      'declarations',
    ]);
  });
});

describe('keywords in a first page’s margin column', () => {
  const ABSTRACT = [
    'Fruit trees carry less in the year after a heavy crop, and growers have pruned them for long',
    'to even this out, though how much of the wood should go is not known. Here we count the fruit',
    'of trees pruned to three heights over ten harvests. Trees cut to half their height carried as',
    'much fruit as those let be, and the crop varied less between the years. All of them stood in',
    'one field on one kind of soil, and each was picked by hand in the same week of the autumn, so',
    'that all that set them apart was the height to which they had been cut in the winter before.',
  ];
  const TEXT = [
    'Orchards are planted for thirty years or more, and what is done to a tree in its first winters',
    'is still seen in the last crops. Most of what growers know of this was handed down to them, and',
    'very little of it was ever measured on more than a few trees in one field. Light reaches less',
    'than half of the leaves of a tree that is never cut, and the wood in its shade bears nothing.',
  ];
  const set = (texts: string[], x: number, y: number, size: number): TextSpec[] =>
    texts.map((text, i) => ({ size, text, x, y: y - i * (size + 2) }));
  /** A paper with `margin` set small beside its abstract, under the title. */
  const paper = (margin: string[]) =>
    parse([
      { font: 'bold', size: 16, text: 'Pruning of orchard trees over ten harvests', x: 40, y: 720 },
      { size: 10, text: 'Jane Doe and Richard Roe', x: 40, y: 700 },
      ...set(['Article history:', 'Received 1 May 2020', 'Accepted 3 June 2020'], 40, 660, 6.5),
      ...set(margin, 40, 620, 6.5),
      ...set(['Abstract', ...ABSTRACT], 180, 660, 8),
      { font: 'bold', size: 10, text: '1. Introduction', x: 40, y: 520 },
      ...set([...TEXT, ...TEXT], 40, 500, 10),
    ]);

  it.each([
    [
      'one to a line under their label',
      ['Keywords:', 'Orchards', 'Crop load, yearly', 'Fruit set'],
      ['Orchards', 'Crop load, yearly', 'Fruit set'],
    ],
    [
      'run on from their label',
      ['Keywords: orchards; crop', 'load; fruit set; tree', 'height.'],
      ['orchards', 'crop load', 'fruit set', 'tree height'],
    ],
    [
      'run on under their label',
      ['Keywords', 'orchards, crop load,', 'fruit set, tree', 'height'],
      ['orchards', 'crop load', 'fruit set', 'tree height'],
    ],
  ])('are read %s, and the rest of the margin is left out', async (_, margin, keywords) => {
    const document = await paper(margin);
    expect(document.metadata.keywords).toEqual(keywords);
    expect(document.abstracts.map(({ sections }) => contents(sections))).toEqual([
      [['', [ABSTRACT.join(' ')]]],
    ]);
    expect(contents(document.body)).toEqual([['Introduction', [[...TEXT, ...TEXT].join(' ')]]]);
  });
});

describe('a line that opens with “keyword”', () => {
  const TITLE: TextSpec = { font: 'bold', size: 20, text: 'A study of pruning', x: 72, y: 720 };
  const heading = (text: string, y: number): TextSpec => ({
    font: 'bold',
    size: 12,
    text,
    x: 72,
    y,
  });
  const ABSTRACT = [
    'We looked for every trial of pruning in orchards that was run over ten harvests or',
    'more, and found forty of them, of which ten were read in full by two readers here.',
  ];
  const TEXT = [
    'We searched four databases for trials of the pruning of trees in orchards, and the',
    'keyword search was run twice by two readers who did not know of each other. It found',
    'forty trials, of which ten were read in full.',
  ];

  it('goes on with its paragraph in running text (#124)', async () => {
    const document = await parse([
      TITLE,
      heading('Introduction', 680),
      ...lines(undefined, 660, TEXT),
    ]);
    expect(document.metadata.keywords).toBeUndefined();
    expect(contents(document.body)).toEqual([['Introduction', [TEXT.join(' ')]]]);
  });

  it('ends a sentence with a full stop after it in lower case', async () => {
    const text = [
      'We searched four databases for trials of the pruning of trees, each under a second',
      'keyword. We searched them twice, and found forty trials in all, ten of them in full.',
      ...ABSTRACT,
    ];
    const document = await parse([
      TITLE,
      heading('Introduction', 680),
      ...lines(undefined, 660, text),
    ]);
    expect(document.metadata.keywords).toBeUndefined();
    expect(contents(document.body)).toEqual([['Introduction', [text.join(' ')]]]);
  });

  it('goes on with an abstract, and names no list where it is a compound’s first part', async () => {
    for (const word of ['keyword', 'keyword-based']) {
      const abstract = TEXT.map((text) => text.replace(/^keyword/, word));
      const document = await parse([
        TITLE,
        heading('Abstract', 680),
        ...lines(undefined, 660, abstract),
        heading('Introduction', 600),
        ...lines(undefined, 580, ABSTRACT),
      ]);
      expect(document.metadata.keywords, word).toBeUndefined();
      expect(
        document.abstracts.map(({ sections }) => contents(sections)),
        word,
      ).toEqual([[['', [abstract.join(' ')]]]]);
    }
  });

  it.each([
    ['no mark after the label, before the body', 'Keywords Orchards; Pruning', 630],
    ['a mark after a label in lower case', 'keywords: Orchards; Pruning', 630],
    ['a mark after the label, in the body', 'Keywords: Orchards; Pruning.', 540],
    ['a dash after the label, in the body', 'Key words — Orchards, Pruning.', 540],
    ['a full stop after a capitalized label, in the body', 'Keywords. Orchards; Pruning.', 540],
  ])('is a list’s with %s', async (_, list, y) => {
    const document = await parse([
      TITLE,
      heading('Abstract', 680),
      ...lines(undefined, 665, ABSTRACT),
      { text: list, x: 72, y },
      heading('Introduction', 600),
      ...lines(undefined, 585, ABSTRACT),
    ]);
    expect(document.metadata.keywords).toEqual(['Orchards', 'Pruning']);
    expect(contents(document.body)).toEqual([['Introduction', [ABSTRACT.join(' ')]]]);
  });
});

describe('which section a heading’s section is under', () => {
  /**
   * A heading, or a label in bold `label` points wide that a paragraph runs on from, and the
   * text under it. `upright` goes on with the heading from an x in regular type.
   */
  interface Part {
    font?: TextSpec['font'];
    label?: number;
    size?: number;
    title: string;
    upright?: { text: string; x: number };
  }
  /** The sections of a page of `parts`, one text line under each, as `title` or `parent > title`. */
  const outline = async (parts: Part[]) => {
    const text = 'the text of this part goes on across the page to its end.';
    const page = parts.flatMap(
      ({ font = 'bold', label, size = 10, title, upright }, i): TextSpec[] => {
        const y = 680 - 36 * i;
        return label
          ? [
              { font: 'bold', text: `${title}.`, x: 72, y },
              { text: `Here ${text}`, x: 75 + label, y },
            ]
          : [
              { font, size, text: title, x: 72, y },
              ...(upright ? [{ size, y, ...upright }] : []),
              { text: `Here ${text}`, x: 72, y: y - 14 },
            ];
      },
    );
    const document = await parse([
      { font: 'bold', size: 20, text: 'A study of where sections stand', x: 72, y: 740 },
      ...page,
    ]);
    const paths = (sections: Section[], under = ''): string[] =>
      sections.flatMap((section) => {
        const path = `${under}${section.title}`;
        return [path, ...paths(section.sections, `${path} > `)];
      });
    return paths(document.body);
  };
  const main = (...titles: string[]): Part[] => titles.map((title) => ({ size: 12, title }));
  const parts = (...titles: string[]): Part[] => titles.map((title) => ({ title }));

  it('puts a label inside a paragraph under a heading whose font states no weight', async () => {
    // Nature: `Results` in a font named by a hash, over labels in one that says it is bold.
    expect(
      await outline([
        { font: 'regular', title: 'Results' },
        { label: 112, title: 'Changes in the climate' },
        { label: 96, title: 'Changes in the reef' },
        { font: 'regular', title: 'Discussion' },
      ]),
    ).toEqual([
      'Results',
      'Results > Changes in the climate',
      'Results > Changes in the reef',
      'Discussion',
    ]);
  });

  it('puts a heading in italics under an upright one, though a word in it is upright', async () => {
    // JBC tells them apart by nothing else, and sets a species' name upright in italics.
    expect(
      await outline([
        { font: 'regular', size: 12, title: 'Results' },
        { font: 'italic', size: 12, title: 'Growth of the colonies' },
        {
          font: 'italic',
          size: 12,
          title: 'Growth of the colonies of',
          upright: { text: 'Acropora', x: 208 },
        },
        { font: 'regular', size: 12, title: 'Discussion' },
      ]),
    ).toEqual([
      'Results',
      'Results > Growth of the colonies',
      'Results > *Growth of the colonies of* Acropora',
      'Discussion',
    ]);
  });

  it('puts nothing under an opening section with no heading', () => {
    const label = { bold: true, italic: false, runIn: true, size: 10, upper: false };
    expect(outranks(untitled([]).style, label)).toBe(false);
  });

  it('puts the parts of the methods, results and discussion under them where all are set alike', async () => {
    // PLOS sets every heading in one style.
    const titles = [
      'Introduction',
      'Materials and methods',
      'Cell culture',
      'Statistical analysis',
      'Results',
      'Growth of the colonies',
      'Discussion',
      'Growth in other seas',
      'Conclusions',
    ];
    expect(await outline(main(...titles))).toEqual([
      'Introduction',
      'Materials and methods',
      'Materials and methods > Cell culture',
      'Materials and methods > Statistical analysis',
      'Results',
      'Results > Growth of the colonies',
      'Discussion',
      'Discussion > Growth in other seas',
      'Conclusions',
    ]);
  });

  it('leaves sections set alike side by side where the names do not tell', async () => {
    // No results to go with the methods; and no part of either before the discussion's neighbour.
    const essay = ['Introduction', 'Methods', 'The coast', 'The islands', 'Discussion'];
    expect(await outline(main(...essay))).toEqual(essay);
    const report = ['Introduction', 'Methods', 'Results', 'Discussion', 'Policy in practice'];
    expect(await outline(main(...report))).toEqual(report);
    // The introduction's neighbours are main sections.
    const review = ['Introduction', 'Theory', 'Methods', 'Sample', 'Results', 'Discussion'];
    expect(await outline(main(...review))).toEqual([
      'Introduction',
      'Theory',
      'Methods',
      'Methods > Sample',
      'Results',
      'Discussion',
    ]);
  });

  it('keeps the parts after back matter set among them under their section', async () => {
    // BMJ: the ethics statement leaves the methods, and the part after it does not follow.
    expect(
      await outline([
        ...main('Methods'),
        ...parts('Study design', 'Ethics', 'Data collection'),
        ...main('Results'),
      ]),
    ).toEqual(['Methods', 'Methods > Study design', 'Methods > Data collection', 'Results']);
    // What follows the back matter that closes a paper is not the last section's.
    expect(
      await outline([...main('Methods', 'Results'), ...parts('Funding', 'Further reading')]),
    ).toEqual(['Methods', 'Results', 'Further reading']);
  });
});
