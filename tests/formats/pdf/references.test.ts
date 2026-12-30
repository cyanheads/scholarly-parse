/**
 * @fileoverview A PDF reference list split into entries: a list of one or two numbered
 * entries splits at its numbers as a longer one does, an unnumbered list splits at the
 * indent its first line sets, and a stray number opening a wrapped line or a line of
 * prose never splits a list, nor does a running footer left between its columns.
 * @module tests/formats/pdf/references.test
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePdf } from '../../../src/formats/pdf/index.js';
import type { Line } from '../../../src/formats/pdf/layout.js';
import { inColumns } from '../../../src/formats/pdf/reference-columns.js';
import { runningLines } from '../../../src/formats/pdf/reference-list.js';
import { unheadedList } from '../../../src/formats/pdf/reference-numbers.js';
import { references as readReferences } from '../../../src/formats/pdf/references.js';
import { REFERENCES_HEADING } from '../../../src/formats/pdf/section-names.js';
import type { Reference } from '../../../src/model/document.js';
import { expectLinear } from '../../linear.js';
import { buildPdf, paragraph, type TextSpec } from './build-pdf.js';

/** A title, an introduction, and a references heading at y 560: the list under test follows. */
const HEAD: TextSpec[] = [
  { font: 'bold', size: 20, text: 'A study of layout inference', x: 72, y: 700 },
  { font: 'bold', size: 12, text: 'Introduction', x: 72, y: 660 },
  ...paragraph(
    [
      'Scholarly papers are mostly read as PDF files, and a PDF file records where',
      'each piece of text is drawn rather than what that text is. A parser has to',
      'work out which lines are headings and which are running text in the body.',
      'We set every page in one column of ten point text, with headings in a bold',
      'face, as many journals do, and we close with a short list of references.',
      'The list below is the case under test, and it holds only a few entries.',
    ],
    { y: 640 },
  ),
  { font: 'bold', size: 12, text: 'References', x: 72, y: 560 },
];

/** One line of the list, 12 points below the one before it. */
function line(text: string, row: number, x = 72): TextSpec {
  return { size: 10, text, x, y: 540 - 12 * row };
}

async function references(entries: TextSpec[]): Promise<{ label?: string; text: string }[]> {
  const result = await parsePdf(buildPdf({ pages: [[...HEAD, ...entries]] }));
  if (!result.ok) throw new Error(`${result.error.reason}: ${result.error.message}`);
  return result.document.references.map(({ label, text }: Reference) => ({
    ...(label !== undefined && { label }),
    text,
  }));
}

const FIRST = 'Smith A. First research article. Journal 2020.';
const SECOND = 'Jones B. Second research article. Journal 2021.';

describe('PDF reference lists', () => {
  it('splits a two-entry list at its numbers, in each marker form', async () => {
    for (const [one, two] of [
      ['[1]', '[2]'],
      ['1.', '2.'],
      ['1', '2'],
    ]) {
      expect(await references([line(`${one} ${FIRST}`, 0), line(`${two} ${SECOND}`, 1)])).toEqual([
        { label: '1', text: FIRST },
        { label: '2', text: SECOND },
      ]);
    }
  });

  it('splits a two-entry list whose entries wrap, flush or under a hanging indent', async () => {
    for (const indent of [72, 86]) {
      expect(
        await references([
          line('[1] Smith A. First research article with a long title that wraps over', 0),
          line('two lines. Journal 2020.', 1, indent),
          line('[2] Jones B. Second research article with a long title that wraps', 2),
          line('as well. Journal 2021.', 3, indent),
        ]),
      ).toEqual([
        {
          label: '1',
          text: 'Smith A. First research article with a long title that wraps over two lines. Journal 2020.',
        },
        {
          label: '2',
          text: 'Jones B. Second research article with a long title that wraps as well. Journal 2021.',
        },
      ]);
    }
  });

  it('keeps a one-entry list whole, on one line or wrapped', async () => {
    expect(await references([line(`[1] ${FIRST}`, 0)])).toEqual([{ label: '1', text: FIRST }]);
    expect(
      await references([
        line('[1] Smith A. First research article with a long title that wraps over', 0),
        line('two lines. Journal 2020.', 1),
      ]),
    ).toEqual([
      {
        label: '1',
        text: 'Smith A. First research article with a long title that wraps over two lines. Journal 2020.',
      },
    ]);
  });

  it('splits a list of three or more numbered entries', async () => {
    expect(
      await references([
        line(`[1] ${FIRST}`, 0),
        line(`[2] ${SECOND}`, 1),
        line('[3] Brown C. Third research article. Journal 2022.', 2),
      ]),
    ).toEqual([
      { label: '1', text: FIRST },
      { label: '2', text: SECOND },
      { label: '3', text: 'Brown C. Third research article. Journal 2022.' },
    ]);
  });

  it('reads an entry whose number runs straight into a bracket', async () => {
    const list = await references([
      line(`1. ${FIRST}`, 0),
      line(`2. ${SECOND}`, 1),
      line('3.[No title]. https://www.medrxiv.org/content/a-preprint.full.pdf.', 2),
      line('4. Brown C. Fourth research article. Journal 2022.', 3),
    ]);
    expect(list.map((entry) => entry.label)).toEqual(['1', '2', '3', '4']);
    expect(list[2]?.text).toMatch(/^\\?\[No title\\?\]\. https:\/\/www\.medrxiv\.org\//);
  });

  it('reads bare numbers running into a bracketed note', async () => {
    const list = await references([
      line(`1 ${FIRST}`, 0),
      line('2 [dataset] Centre for Tests. A first survey. 2018.', 1),
      line('3 [dataset] Centre for Tests. A second survey. 2019.', 2),
      line(`4 ${SECOND}`, 3),
    ]);
    expect(list.map((entry) => entry.label)).toEqual(['1', '2', '3', '4']);
  });

  it('splits at one marker form, whatever numbers wrapped lines open with', async () => {
    const list = await references([
      line('(1) Smith, A.; Jones, B. First research article. J. Tests 2020, 12', 0, 76),
      line('(2), 45-67.', 1),
      line('(2) Jones, B. Second research article. J. Tests 2021, 13,', 2, 76),
      line('3) 100-110.', 3),
      line('(3) Brown, C. Third research article. J. Tests 2022, 14, 5.', 4, 76),
      line('(4) Davis, D. Fourth research article. J. Tests 2023, 15, 6.', 5, 76),
    ]);
    expect(list.map((entry) => entry.label)).toEqual(['1', '2', '3', '4']);
    expect(list[0]?.text).toMatch(/2020, 12 \(2\), 45-67\.$/);
    expect(list[1]?.text).toMatch(/2021, 13, 3\) 100-110\.$/);
  });

  it('never splits a list at a stray number opening a line', async () => {
    // A one-entry list whose wrapped line opens with a volume and issue.
    expect(
      await references([
        line('[1] Smith A. First research article. J Tests 12', 0),
        line('2 (3), 45-67. 2020.', 1),
      ]),
    ).toEqual([
      { label: '1', text: 'Smith A. First research article. J Tests 12 2 (3), 45-67. 2020.' },
    ]);
    // An author-year list under a hanging indent whose continuation opens with one: it
    // splits at its indent instead.
    expect(
      (
        await references([
          line('Smith A. (2020). First research article with a long title. J Tests', 0),
          line('2 (4), 100-110.', 1, 86),
          line('Jones B. (2021). Second research article with a long title. J Tests', 2),
          line('5, 1-9.', 3, 86),
          line('Brown C. (2022). Third research article with a title. J Tests 9, 3.', 4),
        ])
      ).map((entry) => entry.text),
    ).toEqual([
      'Smith A. (2020). First research article with a long title. J Tests 2 (4), 100-110.',
      'Jones B. (2021). Second research article with a long title. J Tests 5, 1-9.',
      'Brown C. (2022). Third research article with a title. J Tests 9, 3.',
    ]);
    // Prose whose second line opens with a bracketed number.
    expect(
      await references([
        line('This list is not numbered and its prose goes on for a line or two before', 0),
        line('[1] appears at the start of a wrapped line by chance in the text here,', 1),
        line('and the prose then continues to a full stop.', 2),
      ]),
    ).toHaveLength(1);
  });
});

describe('PDF reference lists split at an indent (#50)', () => {
  const SMITH = 'Smith A. First research article with a long title that wraps over';
  const SMITH_END = 'two lines. Journal 2020.';
  const JONES = 'Jones B. Second research article with a long title that wraps';
  const JONES_END = 'as well. Journal 2021.';
  const SMITH_TEXT = `${SMITH} ${SMITH_END}`;
  const JONES_TEXT = `${JONES} ${JONES_END}`;
  const INDENT = 86;

  /** The list's entry texts. */
  async function entries(list: TextSpec[]): Promise<string[]> {
    return (await references(list)).map((entry) => entry.text);
  }

  it('splits two entries under a hanging or a first-line indent', async () => {
    expect(
      await entries([
        line(SMITH, 0),
        line(SMITH_END, 1, INDENT),
        line(JONES, 2),
        line(JONES_END, 3, INDENT),
      ]),
    ).toEqual([SMITH_TEXT, JONES_TEXT]);
    expect(
      await entries([
        line(SMITH, 0, INDENT),
        line(SMITH_END, 1),
        line(JONES, 2, INDENT),
        line(JONES_END, 3),
      ]),
    ).toEqual([SMITH_TEXT, JONES_TEXT]);
  });

  it('splits two hanging-indent entries where one fits on a line', async () => {
    expect(await entries([line(SMITH, 0), line(SMITH_END, 1, INDENT), line(SECOND, 2)])).toEqual([
      SMITH_TEXT,
      SECOND,
    ]);
    expect(await entries([line(FIRST, 0), line(JONES, 1), line(JONES_END, 2, INDENT)])).toEqual([
      FIRST,
      JONES_TEXT,
    ]);
  });

  it('starts each entry of a mostly one-line hanging list on its author', async () => {
    const list: TextSpec[] = [];
    const expected: string[] = [];
    for (const [i, name] of ['Adams', 'Baker', 'Clark', 'Davis', 'Evans', 'Ford'].entries()) {
      if (i % 2 === 0) {
        list.push(line(`${name} X. A longer article title that runs on and`, list.length));
        list.push(line(`wraps. J ${2010 + i}.`, list.length, INDENT));
        expected.push(`${name} X. A longer article title that runs on and wraps. J ${2010 + i}.`);
      } else {
        list.push(line(`${name} Y. One-line article. J ${2010 + i}.`, list.length));
        expected.push(`${name} Y. One-line article. J ${2010 + i}.`);
      }
    }
    expect(await entries(list)).toEqual(expected);
  });

  it('keeps one entry under a hanging indent whole', async () => {
    expect(await entries([line(SMITH, 0), line(SMITH_END, 1, INDENT)])).toEqual([SMITH_TEXT]);
    expect(
      await entries([line(SMITH, 0), line(SMITH_END, 1, INDENT), line('Third line.', 2, INDENT)]),
    ).toEqual([`${SMITH_TEXT} Third line.`]);
  });

  it('keeps flush entries that wrap without an indent as one reference', async () => {
    expect(
      await entries([line(SMITH, 0), line(SMITH_END, 1), line(JONES, 2), line(JONES_END, 3)]),
    ).toEqual([`${SMITH_TEXT} ${JONES_TEXT}`]);
  });

  it('splits a hanging list whose entries run on for many lines', async () => {
    // A crystallography paper names every author, so entries take seven lines and more.
    const list: TextSpec[] = [];
    for (const name of ['Adams', 'Baker', 'Clark', 'Davis']) {
      list.push(line(`${name}, D., Foucar, L., Ardevol, A., Nass, K., Aquila, A.,`, list.length));
      for (let i = 0; i < 6; i++)
        list.push(line('Hau-Riege, S. P., Frank, M., Hampton, C. Y., Hajdu, J.,', list.length, 80));
      list.push(line('& Schlichting, I. (2015). Science, 350, 445.', list.length, 80));
    }
    expect((await entries(list)).map((text) => text.slice(0, 9))).toEqual([
      'Adams, D.',
      'Baker, D.',
      'Clark, D.',
      'Davis, D.',
    ]);
  });

  it('never splits a flush list at each line for one indented line', async () => {
    const list: TextSpec[] = [];
    for (let i = 0; i < 8; i++) {
      list.push(
        line(`Author${i} A. A flush reference whose title wraps onto a second`, list.length),
      );
      list.push(line(`line flush as well. Journal ${2010 + i}.`, list.length));
      if (i === 3) list.push(line('doi:10.1000/example.4', list.length, 90));
    }
    expect(await references(list)).toHaveLength(1);
  });

  it('splits a first-line-indent list whose first entry is set flush', async () => {
    // The indent after a heading is often dropped, so only the first entry starts flush.
    const list = [
      line('Adams D. A first article whose title runs onto', 0),
      line('a second line. J 2019.', 1),
      line('Brown E. A second article whose title runs onto', 2, INDENT),
      line('a second line. J 2020.', 3),
      line('Clark F. A third article whose title runs onto', 4, INDENT),
      line('a second line and a third', 5),
      line('line. J 2021.', 6),
      line('Davis G. A fourth article whose title runs onto', 7, INDENT),
      line('a second line. J 2022.', 8),
    ];
    expect((await entries(list)).map((text) => text.slice(0, 8))).toEqual([
      'Adams D.',
      'Brown E.',
      'Clark F.',
      'Davis G.',
    ]);
  });

  it('carries an entry over a page break after an abbreviation', async () => {
    // A flush list split at its gaps: a page's first line has no gap above it to go by.
    const set = (texts: string[], top: number): TextSpec[] => {
      let y = top + 16;
      return texts.map((text) => {
        y -= /^[A-Z][a-z]+, [A-Z]\. /.test(text) ? 16 : 8;
        return { size: 7, text, x: 72, y };
      });
    };
    const [one, two] = [
      [
        'Adams, D. (2018). An article on roots.',
        'Nature 1, 2-3.',
        'Brown, E. (2019). An article',
        'on stems and leaves. Nat. Rev.',
      ],
      [
        'Neurol. 15, 732-745.',
        'Clark, F. (2020). An article',
        'on seeds. Cell 1, 5-9.',
        'Davis, G. (2021). An article',
        'on bark. Cell 2, 7-8.',
      ],
    ];
    const result = await parsePdf(
      buildPdf({ pages: [[...HEAD, ...set(one as string[], 540)], set(two as string[], 700)] }),
    );
    if (!result.ok) throw new Error(result.error.message);
    expect(result.document.references.map((entry) => entry.text)).toEqual([
      'Adams, D. (2018). An article on roots. Nature 1, 2-3.',
      'Brown, E. (2019). An article on stems and leaves. Nat. Rev. Neurol. 15, 732-745.',
      'Clark, F. (2020). An article on seeds. Cell 1, 5-9.',
      'Davis, G. (2021). An article on bark. Cell 2, 7-8.',
    ]);
  });

  it('splits a flush list at its own entry gaps when it is led closer than the body', async () => {
    // Entries set 8 points apart within, 12 between, under body text led at 12.
    const list: TextSpec[] = [];
    let y = 540;
    for (const name of ['Adams', 'Brown', 'Clark', 'Davis']) {
      list.push({ size: 7, text: `${name} D. An article whose title runs onto`, x: 72, y });
      list.push({ size: 7, text: 'a second line of the entry text', x: 72, y: y - 8 });
      list.push({ size: 7, text: 'and a third. J 2019:12.', x: 72, y: y - 16 });
      y -= 28;
    }
    expect((await entries(list)).map((text) => text.slice(0, 8))).toEqual([
      'Adams D.',
      'Brown D.',
      'Clark D.',
      'Davis D.',
    ]);
  });
});

describe('where a PDF reference list starts', () => {
  /** The page without its references heading, and the document's references and body text. */
  const BODY = HEAD.slice(0, -1);
  async function parse(...pages: TextSpec[][]): Promise<{ body: string; list: string[] }> {
    const result = await parsePdf(buildPdf({ pages }));
    if (!result.ok) throw new Error(result.error.message);
    const { body, references: list } = result.document;
    return { body: JSON.stringify(body), list: list.map((entry) => entry.text) };
  }
  const NAMES = ['Adams', 'Baker', 'Clark', 'Davis', 'Evans', 'Fuller'];
  const ENTRIES = NAMES.map(
    (name, i) => `${name} A. A research article. J Tests. ${2015 + i};1:2.`,
  );
  const small = (texts: string[]): TextSpec[] =>
    texts.map((text, row) => ({ size: 8, text, x: 72, y: 540 - 10 * row }));

  it('reads the headings a list is set under', async () => {
    for (const text of [
      'Notes and references',
      'References and notes',
      'Bibliography',
      'Referencias',
      'Literaturverzeichnis',
      'DAFTAR PUSTAKA',
    ]) {
      const heading: TextSpec = { font: 'bold', size: 12, text, x: 72, y: 560 };
      const entries = [line(`1. ${FIRST}`, 0), line(`2. ${SECOND}`, 1)];
      const { list } = await parse([...BODY, heading, ...entries]);
      expect(list, text).toEqual([FIRST, SECOND]);
    }
    for (const accented of ['Références', 'RÉFÉRENCES BIBLIOGRAPHIQUES', 'Bibliografía'])
      expect(REFERENCES_HEADING.test(accented), accented).toBe(true);
    for (const other of ['Literature', 'Literature review', 'Reference values', 'Notes'])
      expect(REFERENCES_HEADING.test(other), other).toBe(false);
  });

  it('finds a numbered list set under no heading, in each marker form', async () => {
    for (const mark of [
      (n: number) => `[${n}]`,
      (n: number) => `(${n})`,
      (n: number) => `${n}.`,
      (n: number) => `${n}`,
    ]) {
      const { body, list } = await parse(
        BODY,
        small(ENTRIES.map((entry, i) => `${mark(i + 1)} ${entry}`)),
      );
      expect(list, mark(1)).toEqual(ENTRIES);
      expect(body).toContain('it holds only a few entries.');
      expect(body).not.toContain('Adams');
    }
  });

  it('starts it after a numbered list of conclusions in the same marker form', async () => {
    const conclusions = ['first', 'second', 'third'].map((which, i) =>
      line(`(${i + 1}) The ${which} finding holds for every sample we weighed.`, i - 1),
    );
    const entries = Array.from(
      { length: 16 },
      (_, i) => `Author${i} A. An article. J. ${2001 + i}.`,
    );
    const { body, list } = await parse(
      [...BODY, ...conclusions],
      small(entries.map((entry, i) => `(${i + 1}) ${entry}`)),
    );
    expect(list).toEqual(entries);
    expect(body).toContain('The third finding holds');
  });

  it('finds it after many numbered algorithms', async () => {
    // Each shorter than the one before, so none of them picks up where another left off.
    const algorithms = [7, 6, 5, 4]
      .flatMap((steps) => Array.from({ length: steps }, (_, i) => `${i + 1}. Sample a key.`))
      .map((text, row) => line(text, row - 1));
    const { list } = await parse(
      [...BODY, ...algorithms],
      small(ENTRIES.map((entry, i) => `${i + 1}. ${entry}`)),
    );
    expect(list).toEqual(ENTRIES);
  });

  it('leaves numbered steps, a short list, and numbered sections in the body', async () => {
    const steps = NAMES.map(
      (name, i) => `${i + 1}. ${name} weighs the sample and notes the result.`,
    );
    expect((await parse(BODY, small(steps))).list).toEqual([]);
    const few = ENTRIES.slice(0, 3).map((entry, i) => `${i + 1}. ${entry}`);
    expect((await parse(BODY, small(few))).list).toEqual([]);
    const sections = NAMES.flatMap((name, i): TextSpec[] => [
      { font: 'bold', size: 10, text: `${i + 1}. ${name} results`, x: 72, y: 540 - 80 * i },
      ...paragraph(
        [
          'In 2019 we set every page in one column of ten point text, with headings in',
          'a bold face, as many journals do, and we close with a short list of references.',
          'The text goes on for some lines, as the text of a section does, and it names',
          'a year or two on the way, which a reference list would name in every entry.',
          'Nothing here is a reference, whatever number the section it stands in has.',
        ],
        { y: 528 - 80 * i },
      ),
    ]);
    expect((await parse(BODY, sections)).list).toEqual([]);
  });
});

describe('where a PDF reference list ends', () => {
  it('goes on past a numbered line in capitals', async () => {
    const list = await references([
      line(`1. ${FIRST}`, 0),
      line('2. UCHIDA E, OGUCHI K, HISAOKA M, KOBAYASHI S, KAI K, YASUHARA H.', 1),
      line('Effects of three drugs. J Tests. 1988;19:573.', 2, 86),
      line('3. Brown C. Third research article. https://example.org/a-', 3),
      line('07 PMID: 18426888', 4, 86),
      line('4. Davis D. Fourth research article. Journal 2023.', 5),
    ]);
    expect(list.map((entry) => entry.label)).toEqual(['1', '2', '3', '4']);
    expect(list[1]?.text).toBe(
      'UCHIDA E, OGUCHI K, HISAOKA M, KOBAYASHI S, KAI K, YASUHARA H. Effects of three drugs. J Tests. 1988;19:573.',
    );
    expect(list[2]?.text).toMatch(/PMID: 18426888$/);
  });

  it('goes on past the running heads of the pages it covers', async () => {
    // Set lower than the furniture test reads, larger than the list's own heading.
    const running: TextSpec[] = [
      { font: 'bold', size: 16, text: 'iTests', x: 330, y: 718 },
      { font: 'bold', size: 9, text: 'OPEN ACCESS', x: 72, y: 714 },
    ];
    const entries = (from: number, top: number) =>
      [0, 1, 2, 3].map((i) => ({
        size: 10,
        text: `${from + i}. Author${from + i} A. A research article. Journal ${2000 + from + i}.`,
        x: 72,
        y: top - 12 * i,
      }));
    const result = await parsePdf(
      buildPdf({
        pages: [
          [...HEAD, ...entries(1, 540)],
          [...running, ...entries(5, 690)],
          // A page that sets one of its halves alone.
          [running[0] as TextSpec, ...entries(9, 690)],
          [...running, ...entries(13, 690)],
          [...running, ...entries(17, 690)],
        ],
      }),
    );
    if (!result.ok) throw new Error(result.error.message);
    expect(result.document.references.map((entry) => entry.text)).toEqual(
      Array.from(
        { length: 20 },
        (_, i) => `Author${i + 1} A. A research article. Journal ${2001 + i}.`,
      ),
    );
  });

  it('ends at a heading of its own after it, numbered or not', async () => {
    for (const heading of ['Author biographies', '5 Supplementary methods', 'Appendix A']) {
      const result = await parsePdf(
        buildPdf({
          pages: [
            [
              ...HEAD,
              line(`1. ${FIRST}`, 0),
              line(`2. ${SECOND}`, 1),
              { font: 'bold', size: 12, text: heading, x: 72, y: 490 },
              line('Text of the section that follows the list, which is no part of it.', 6),
            ],
          ],
        }),
      );
      if (!result.ok) throw new Error(result.error.message);
      expect(result.document.references.map((entry) => entry.text)).toEqual([FIRST, SECOND]);
    }
  });
});

describe('PDF reference lists set in more columns than the page', () => {
  /** Lines of 7 pt text down one column of the list, 9 points apart. */
  const column = (texts: string[], x: number, top = 540): TextSpec[] =>
    texts.map((text, row) => ({
      size: 7,
      text: text.trimStart(),
      // A line opening with a space continues an entry, under a hanging indent.
      x: text.startsWith(' ') ? x + 14 : x,
      y: top - 9 * row,
    }));
  const entry = (n: number, name: string) => [
    `${n}. ${name} A, Other B. ${2000 + n} A`,
    ' study of some animals. J.',
    ` Tests ${n}, 100-110.`,
  ];
  const NAMES = ['Adams', 'Baker', 'Clark', 'Davis', 'Evans', 'Fuller', 'Grant', 'Hayes', 'Irwin'];
  const TEXTS = NAMES.map(
    (name, i) =>
      `${name} A, Other B. ${2001 + i} A study of some animals. J. Tests ${i + 1}, 100-110.`,
  );
  const block = (from: number) =>
    NAMES.slice(from, from + 3).flatMap((name, i) => entry(from + i + 1, name));

  it('reads a list in three columns under one column of text down each column', async () => {
    const list = [...column(block(0), 72), ...column(block(3), 222), ...column(block(6), 372)];
    expect((await references(list)).map((each) => each.text)).toEqual(TEXTS);
  });

  it('reads the columns apart when their baselines are not level', async () => {
    const list = [...column(block(0), 72), ...column(block(3), 222, 538), ...column(block(6), 372)];
    expect((await references(list)).map((each) => each.text)).toEqual(TEXTS);
  });

  it('keeps a number hung left of a later column with its entry', async () => {
    // Two entries a column: too few numbers to show an edge of their own.
    const hung = (from: number, x: number): TextSpec[] =>
      [from, from + 1].flatMap((n, i) => [
        { size: 7, text: `${n}.`, x, y: 540 - 27 * i },
        { size: 7, text: `${NAMES[n - 1]} A. ${2000 + n} A study of`, x: x + 18, y: 540 - 27 * i },
        { size: 7, text: 'the ways of some wild animals.', x: x + 18, y: 531 - 27 * i },
        { size: 7, text: `J. Tests ${n}, 100-110.`, x: x + 18, y: 522 - 27 * i },
      ]);
    expect((await references([...hung(1, 72), ...hung(3, 250)])).map((each) => each.text)).toEqual(
      [1, 2, 3, 4].map(
        (n) =>
          `${NAMES[n - 1]} A. ${2000 + n} A study of the ways of some wild animals. J. Tests ${n}, 100-110.`,
      ),
    );
  });

  it('keeps the numbers of a one-column list with their entries', async () => {
    // A number set apart from its entry is a cell of its own, in a column too narrow for text.
    const list = NAMES.flatMap((name, i): TextSpec[] => [
      { size: 7, text: `${i + 1}.`, x: 72, y: 540 - 18 * i },
      { size: 7, text: `${name} A, Other B. A study of some animals.`, x: 96, y: 540 - 18 * i },
      { size: 7, text: `J. Tests ${i + 1}, 100-110.`, x: 96, y: 531 - 18 * i },
    ]);
    expect(await references(list)).toEqual(
      NAMES.map((name, i) => ({
        label: `${i + 1}`,
        text: `${name} A, Other B. A study of some animals. J. Tests ${i + 1}, 100-110.`,
      })),
    );
  });
});

describe('a two-column author-year list across pages with a running footer (#83)', () => {
  it('reads each entry of the Frontiers 2021 list apart, with no footer text', async () => {
    const source = new URL(
      '../../../corpus/pdf/frontiers-fcell.2021.786454/source.pdf',
      import.meta.url,
    );
    const result = await parsePdf(new Uint8Array(readFileSync(source)));
    if (!result.ok) throw new Error(result.error.message);
    const { references } = result.document;
    expect(references.filter((entry) => entry.text.length > 1000)).toEqual([]);
    expect(
      references.filter((entry) => /frontiersin\.org|Article 786454/.test(entry.text)),
    ).toEqual([]);
    expect(references[138]?.text).toMatch(/^Zhou, K\. I\., Parisien, M\., /);
  });
});

describe('PDF reference entries broken over lines', () => {
  /** The first entry of a numbered list, set over the given lines. */
  async function first(...texts: string[]): Promise<Reference | undefined> {
    const lines = [`[1] ${texts[0]}`, ...texts.slice(1), `[2] ${SECOND}`, '[3] Roe R. J. 2022.'];
    const specs = lines.map((text, i) => line(text, i, text.startsWith('[') ? 72 : 90));
    const result = await parsePdf(buildPdf({ pages: [[...HEAD, ...specs]] }));
    if (!result.ok) throw new Error(result.error.message);
    expect(result.document.references).toHaveLength(3);
    return result.document.references[0];
  }

  it('reads a DOI broken at any of its marks, in the entry and in its text', async () => {
    for (const [broken, doi] of [
      [['A. J. 2001. https://doi.org/10.1016/', 'j.cub.2007.05.069'], '10.1016/j.cub.2007.05.069'],
      [['A. J. 2001. (doi:10.', '1016/j.cub.2007.05.069)'], '10.1016/j.cub.2007.05.069'],
      [['A. J. 2001. https://doi.org/10.1038/ijo.', '2012.127.'], '10.1038/ijo.2012.127'],
      [
        ['A. J. 2001. https://doi.org/10.1128/IAI.01549-', '07 PMID: 18426888'],
        '10.1128/iai.01549-07',
      ],
      [['A. J. 2001. https://doi.org/10.1038/nn-', 'abc.2'], '10.1038/nn-abc.2'],
      [
        ['A. J. 2001. https:/', '/doi.org/10.1177/030098589603300308'],
        '10.1177/030098589603300308',
      ],
      [
        ['A. J. 2001. https://doi.', 'org/10.1111/j.1742-4658.2005.05021.', 'x.'],
        '10.1111/j.1742-4658.2005.05021.x',
      ],
      [
        ['A. J. 2001. https://doi.org/10.1016/j.cell', '.2019.01.001'],
        '10.1016/j.cell.2019.01.001',
      ],
      // A DOI’s own `.10.` is no prefix broken off (#116).
      [
        ['A. J. 2001. https://doi.org/10.1016/j.cell.2013.10.', '034, PMID: 24267896'],
        '10.1016/j.cell.2013.10.034',
      ],
      [
        ['A. J. 2001. https://doi.org/10.', '1016/j.cell.2013.10.', '034'],
        '10.1016/j.cell.2013.10.034',
      ],
      [
        ['A. J. 2001. https://doi.org/10.1016/s0300-9084(03)', '00048-8 PMID: 12765785'],
        '10.1016/s0300-9084(03)00048-8',
      ],
    ] as [string[], string][]) {
      const entry = await first(...broken);
      expect(entry?.doi, broken.join(' | ')).toBe(doi);
      expect(entry?.text.toLowerCase(), broken.join(' | ')).toContain(doi);
    }
  });

  it('ends a DOI or link where its line ends it', async () => {
    const prose = await first('A. J. 2001. https://doi.org/10.1038/nrmicro840', 'PMID: 15083155');
    expect(prose).toMatchObject({ doi: '10.1038/nrmicro840' });
    expect(prose?.text).toMatch(/nrmicro840 PMID: 15083155$/);
    const next = await first('A. https://doi.org/10.1234/abc.', 'Accessed 15 Nov 2017.');
    expect(next).toMatchObject({ doi: '10.1234/abc' });
    // A bracket around the DOI ends it, whatever comes next.
    const bracketed = await first('A. J. (doi:10.1234/abc)', '2017 edition.');
    expect(bracketed).toMatchObject({ doi: '10.1234/abc' });
    expect(bracketed?.text).toMatch(/abc\) 2017 edition\.$/);
    expect((await first('A. J. https://www.cdc.', 'gov/nchs/hus14.pdf. Accessed 2017.'))?.url).toBe(
      'https://www.cdc.gov/nchs/hus14.pdf',
    );
    for (const after of ['Accessed 12 May 2019.', '(accessed May 2019).', '[cited 2019 May 12]']) {
      const link = await first('A. J. https://www.who.int/en/', after);
      expect(link?.url).toBe('https://www.who.int/en/');
      expect(link?.text).toBe(`A. J. https://www.who.int/en/ ${after}`);
    }
    expect((await first('A. J. https://www.who.int/', 'en/news. Accessed 2017.'))?.url).toBe(
      'https://www.who.int/en/news',
    );
  });

  it('keeps the hyphen of a name or a range and drops one that breaks a word', async () => {
    const text = 'Hau-Riege, S. Serial crystallography. J. Tests 2001, 12, 1281-1290.';
    expect(
      (
        await first(
          'Hau-',
          'Riege, S. Serial crystal-',
          'lography. J. Tests 2001, 12, 1281-',
          '1290.',
        )
      )?.text,
    ).toBe(text);
  });

  it('reads the PubMed ID an entry prints', async () => {
    expect((await first('A. J. 2001. PMID: 15083155'))?.pmid).toBe('15083155');
    expect((await first('A. J. 2001. [Medline: 35914779]'))?.pmid).toBe('35914779');
    expect((await first('A. J. 2001; 15083155.'))?.pmid).toBeUndefined();
    expect((await first('A. J. Tests in Medline 1966 to 2002.'))?.pmid).toBeUndefined();
    // eLife breaks one over two lines at any digit.
    const broken = await first('A. J. 2001. PMID: 2494', '9979');
    expect(broken).toMatchObject({ pmid: '24949979', text: 'A. J. 2001. PMID: 24949979' });
    // A number after a whole one is no more of it.
    expect((await first('A. J. PMID: 15083155', '2001.'))?.pmid).toBe('15083155');
    expect((await first('A. J. PMID: 678901', '10.1000/xyz'))?.pmid).toBe('678901');
  });

  it('reads an entry of many broken addresses in linear time', async () => {
    const run = (text: string, y: number) =>
      ({ bold: false, italic: false, math: false, size: 9, text, width: 90, x: 72, y }) as const;
    const input = (n: number): Line[] =>
      Array.from({ length: n / 20 }, (_, i) => {
        const text = i === 0 ? '1. https://doi.org/10.1/' : 'https://a.b/10.1234/';
        const cells = [[run(text, -i)]];
        return {
          bold: false,
          cells,
          column: 0,
          math: 0,
          page: 1,
          right: 162,
          size: 9,
          text,
          x: 72,
          y: -i,
        };
      });
    const at = { bodySize: 10, lineGap: 12, lines: [], printed: new Set<string>() };
    await expectLinear(input, (lines) => readReferences(lines, at), { from: 5_000, to: 320_000 });
  });
});

describe('finding a PDF reference list in linear time', () => {
  /** `n` lines of `cells`, each cell `width` wide, on `pages` pages. */
  const build = (n: number, pages: number, cells: (i: number) => [x: number, text: string][]) =>
    Array.from({ length: n }, (_, i): Line => {
      const runs = cells(i).map(([x, text]) => {
        const style = { bold: false, italic: false, math: false, size: 9, y: 700 - (i % 60) };
        return [{ ...style, text, width: 60, x }];
      });
      const text = cells(i)
        .map(([, part]) => part)
        .join(' ');
      const page = 1 + (i % pages);
      const { x = 0, y = 0 } = runs[0]?.[0] ?? {};
      return {
        bold: false,
        cells: runs,
        column: 0,
        math: 0,
        page,
        right: x + 60,
        size: 9,
        text,
        x,
        y,
      };
    });

  it('reads one page of rows whose cells line up nowhere or in many columns', async () => {
    const scattered = (n: number) =>
      build(n / 10, 1, (i) => [
        [72 + ((i * 7) % 90), 'a b'],
        [250 + Math.floor(i / 3) * 2, 'c d'],
      ]);
    await expectLinear(scattered, inColumns, { from: 5_000, to: 320_000 });
  });

  it('follows numbers that start over again and again', async () => {
    const numbered = (n: number) =>
      build(n / 10, 200, (i) => [[72, `${1 + (i % 7)}. Smith A. Tests. 2019.`]]);
    const none = new Set<Line>();
    await expectLinear(numbered, (lines) => unheadedList(lines, none), {
      from: 5_000,
      to: 320_000,
    });
  });

  it('compares the heads of many pages', async () => {
    const heads = (n: number) => build(n / 10, n / 20, (i) => [[72, `Head ${i % 3} here`]]);
    await expectLinear(heads, runningLines, { from: 5_000, to: 320_000 });
  });
});

describe('PDF reference arXiv IDs (#65)', () => {
  /** Each entry's arXiv ID and URL, the entries set as a numbered list. */
  async function identifiers(entries: string[]): Promise<Pick<Reference, 'arxiv' | 'url'>[]> {
    const lines = entries.map((entry, i) => line(`[${i + 1}] ${entry}`, i));
    const result = await parsePdf(buildPdf({ pages: [[...HEAD, ...lines]] }));
    if (!result.ok) throw new Error(`${result.error.reason}: ${result.error.message}`);
    return result.document.references.map(({ arxiv, url }) => ({
      ...(arxiv && { arxiv }),
      ...(url && { url }),
    }));
  }

  it('reads the arXiv ID an entry prints, labelled, linked, or in the old style', async () => {
    expect(
      await identifiers([
        'A. Author. Old paper. arXiv:hep-th/9711200, 1997.',
        'A. Author. Knots. arXiv:math.GT/0309136.',
        'A. Author. Old paper. Nucl. Phys. B 1 (1998) 1, hep-th/9711200.',
        'A. Author. arXiv:cond-mat/0501001v2.',
        'C. Author. Newer. arXiv:2105.00001v2.',
        'B. Author. New. https://arxiv.org/abs/2105.00001.',
        'B. Author. New. https://arxiv.org/abs/2105.00001v3.',
        'B. Author. New. https://arxiv.org/pdf/2105.00001.',
        'B. Author. Old. http://arxiv.org/abs/hep-th/9711200.',
      ]),
    ).toEqual([
      { arxiv: 'hep-th/9711200' },
      { arxiv: 'math/0309136' },
      { arxiv: 'hep-th/9711200' },
      { arxiv: 'cond-mat/0501001v2' },
      { arxiv: '2105.00001v2' },
      { arxiv: '2105.00001', url: 'https://arxiv.org/abs/2105.00001' },
      { arxiv: '2105.00001v3', url: 'https://arxiv.org/abs/2105.00001v3' },
      { arxiv: '2105.00001', url: 'https://arxiv.org/pdf/2105.00001' },
      { arxiv: 'hep-th/9711200', url: 'http://arxiv.org/abs/hep-th/9711200' },
    ]);
  });

  it('reads no arXiv ID from what only looks like one', async () => {
    expect(
      await identifiers([
        'D. Author. Data and/1234567 samples.',
        'D. Author. arXiv:foo-bar/9901001.',
        'D. Author. A preprint, hep-th/0805123.',
        'D. Author. Phys. Rev. 1999.12345 (2001).',
        'E. Author. https://example.org/abs/2105.00001.',
      ]),
    ).toEqual([{}, {}, {}, {}, { url: 'https://example.org/abs/2105.00001' }]);
  });
});
