/**
 * @fileoverview A PDF paragraph's lines joined into one text: hyphens a line break added are
 * taken out and a compound's own are kept, by the words the paper prints inside its lines;
 * emphasis broken over lines is closed up; and the join costs time in proportion to the text.
 * @module tests/formats/pdf/inline.test
 */
import { describe, expect, it } from 'vitest';
import { joinLines } from '../../../src/formats/pdf/inline.js';
import { printedWords } from '../../../src/formats/pdf/line-breaks.js';
import { expectLinear } from '../../linear.js';

describe('joinLines', () => {
  it.each([
    [
      'a space between lines',
      ['The first line', 'and the second'],
      'The first line and the second',
    ],
    ['a word broken at a hyphen', ['an ex-', 'periment'], 'an experiment'],
    ['a word broken at a soft hyphen', ['an ex\u00AD', 'periment'], 'an experiment'],
    ['a word broken twice', ['a counter-', 'revolution-', 'ary'], 'a counterrevolutionary'],
    ['a hyphen before a capital', ['the Bose-', 'Einstein model'], 'the Bose-Einstein model'],
    [
      'a hyphen after a capital',
      ['found by COVID-', 'specific tests'],
      'found by COVID-specific tests',
    ],
    ['a hyphen before a digit', ['of COVID-', '19 cases'], 'of COVID-19 cases'],
    ['a hyphen after a digit', ['a 10-', 'fold rise'], 'a 10-fold rise'],
    [
      'a hyphen after a raised charge',
      ['a Ca^{2+}-', 'dependent step'],
      'a Ca^{2+}-dependent step',
    ],
    ['a hyphen after a bracket', ['poly(A)-', 'binding'], 'poly(A)-binding'],
    ['a hyphen before "to" that ends its word', ['aged 3-', 'to 5'], 'aged 3- to 5'],
    [
      'a hyphen before "and" that ends its word',
      ['in pre-', 'and postnatal'],
      'in pre- and postnatal',
    ],
    [
      'a hyphen before "to" inside a word',
      ['the signal-', 'to-noise ratio'],
      'the signal-to-noise ratio',
    ],
    ['a hyphen inside an address', ['at https://a-', 'site.org/x'], 'at https://a-site.org/x'],
    [
      'a slash that ends an address',
      ['at https://a.org/x/', 'and the data'],
      'at https://a.org/x/ and the data',
    ],
    ['a slash inside an address', ['at https://a.org/', 'x/data-2'], 'at https://a.org/x/data-2'],
    ['an address in brackets', ['(https://a.org/x/', 'tool) runs'], '(https://a.org/x/tool) runs'],
    [
      'a repository’s name',
      ['at https://github.com/lab/', 'Tool and more'],
      'at https://github.com/lab/Tool and more',
    ],
    ['a slash', ['in mg/', 'mL of it'], 'in mg/mL of it'],
    ['an en dash', ['the Mann–', 'Whitney test'], 'the Mann–Whitney test'],
    ['an em dash', ['two groups—', 'both small'], 'two groups—both small'],
    ['a dash set apart', ['two groups –', 'both small'], 'two groups – both small'],
    ['a dash before punctuation', ['the range 1–', '(upper)'], 'the range 1– (upper)'],
    ['a raised minus', ['from NO_3^-', 'reduction'], 'from NO_3^- reduction'],
    [
      'an italic word broken at a hyphen',
      ['by *Yan-*', '*nakoudakis* 2015'],
      'by *Yannakoudakis* 2015',
    ],
    ['an italic word broken twice', ['*Esche-*', '*rich-*', '*ia coli*'], '*Escherichia coli*'],
    ['an italic compound', ['of *dve-*', '*1p* worms'], 'of *dve-1p* worms'],
    ['a hyphen before italics', ['a non-', '*cis* form'], 'a non-*cis* form'],
    ['a hyphen after italics', ['the *cis-*', 'regulatory part'], 'the *cis-* regulatory part'],
    ['emphasis broken over lines', ['*N Engl J*', '*Med*, 2020'], '*N Engl J Med*, 2020'],
    ['an empty line at the start', ['', 'Text'], 'Text'],
    ['an empty line in the middle', ['an ex-', '', 'periment'], 'an ex-  periment'],
    ['no lines', [], ''],
  ])('joins %s', (_, lines, text) => {
    expect(joinLines(lines)).toBe(text);
  });

  describe('by the words the paper prints inside its lines', () => {
    it.each([
      ['a compound it prints', 'the two-layer model', ['a two-', 'layer net'], 'a two-layer net'],
      [
        'a compound inside a longer one',
        'the state-of-the-art',
        ['state-of-', 'the-art'],
        'state-of-the-art',
      ],
      [
        'a compound at a sentence start',
        'Two-layer models',
        ['a two-', 'layer net'],
        'a two-layer net',
      ],
      ['a word it prints whole', 'the CPTAC data', ['the CP-', 'TAC data'], 'the CPTAC data'],
      ['a word printed both ways', 'a co-factor or cofactor', ['a co-', 'factor'], 'a cofactor'],
      ['a word ending in "or" it prints whole', 'each vector', ['a vect-', 'or of'], 'a vector of'],
      [
        'a range whose digits are a number it prints',
        'all 12 of them',
        ['steps 1-', '2 of it'],
        'steps 1-2 of it',
      ],
      [
        'a compound printed with a non-breaking hyphen',
        'the two\u2011layer model',
        ['a two-', 'layer net'],
        'a two-layer net',
      ],
    ])('joins %s', (_, printed, lines, text) => {
      expect(joinLines(lines, printedWords([printed]))).toBe(text);
    });
  });

  it.each([
    ['whole words', 'a line of text'],
    ['words broken at a hyphen', 'broken line of te-'],
    ['italic words broken at a hyphen', '*broken line of te-*'],
    ['words broken at a slash', 'broken line of te/'],
  ])('takes time linear in the lines, %s', async (_, line) => {
    await expectLinear(
      (n) => Array.from({ length: n }, () => line),
      (lines) => joinLines(lines),
      {
        from: 1_000,
        to: 64_000,
      },
    );
  });

  it('takes time linear in a word broken over two lines', async () => {
    await expectLinear(
      (n) => [`${'a'.repeat(n)}-`, 'a'.repeat(n)],
      (lines) => joinLines(lines),
      {
        from: 5_000,
        to: 320_000,
      },
    );
  });
});

describe('printedWords', () => {
  it.each([
    ['one long compound', (n: number) => ['a-'.repeat(n)]],
    ['one long word', (n: number) => ['a'.repeat(n)]],
    ['many words', (n: number) => ['ab cd '.repeat(n)]],
  ])('takes time linear in the text, %s', async (_, build) => {
    await expectLinear(build, printedWords, { from: 1_000, to: 64_000 });
  });
});
