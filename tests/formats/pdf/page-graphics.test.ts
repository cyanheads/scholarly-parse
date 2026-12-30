/**
 * @fileoverview What is read of a page's pictures and paths from a real file: how much of it
 * a document may hold, counted in cells, and that nothing malformed in a page's graphics
 * costs the parse its text.
 * @module tests/formats/pdf/page-graphics.test
 */
import { describe, expect, it } from 'vitest';
import { type LoadedPdf, loadPdf } from '../../../src/formats/pdf/load.js';
import { PaintedCells } from '../../../src/formats/pdf/painted-cells.js';
import { DEFAULT_BUDGETS, parsePdf } from '../../../src/formats/pdf/parse.js';
import { toMarkdown } from '../../../src/render/markdown.js';
import { buildPdf, type ImageSpec, type PdfSpec, paragraph, stream } from './build-pdf.js';

const DOT: ImageSpec = { data: [200, 30, 30], height: 1, width: 1 };

const PICTURE = 'q 300 0 0 200 150 480 cm /Dot Do Q';

const TEXT = [
  ...paragraph(
    [
      'The text of the page goes on over the picture, long enough to be read as',
      'running text, and it says the same whatever the graphics under it hold, so',
      'that a file with a broken picture in it reads as it did before pictures were',
      'looked for at all.',
    ],
    { y: 740 },
  ),
  { font: 'bold' as const, text: 'Figure 1.', x: 72, y: 464 },
  { text: 'A dot, drawn large.', x: 122, y: 464 },
];

async function load(spec: PdfSpec): Promise<LoadedPdf> {
  const loaded = await loadPdf(buildPdf(spec), DEFAULT_BUDGETS);
  if ('reason' in loaded) throw new Error(loaded.message);
  return loaded;
}

describe('PaintedCells', () => {
  const page = (right: number, top: number) => ({ bottom: 0, left: 0, right, top });

  it('takes a cell for every six points of an ordinary page', () => {
    // 102 by 132 cells, and the row and column that close them.
    expect(new PaintedCells({ height: 792, width: 612 }).size).toBe(103 * 133);
  });

  it('takes no more than 512 cells a side, whatever size a page says it is', () => {
    const sizes = [3_370, 14_400, 1e9, 1e300, Number.POSITIVE_INFINITY];
    for (const right of [1, ...sizes])
      for (const top of [1, ...sizes])
        expect(new PaintedCells({ height: top, width: right }).size).toBeLessThanOrEqual(513 * 513);
  });

  it('measures the same share of a page whatever the size of its cells', () => {
    for (const side of [600, 60_000]) {
      const cells = new PaintedCells({ height: side, width: side });
      const whole = page(side, side);
      cells.add({ bottom: 0, left: 0, right: side / 2, top: side / 100 });
      const { beyond, near } = cells.besides([], { near: whole, within: whole });
      expect((beyond + near) / cells.count(whole)).toBeCloseTo(0.005, 2);
    }
  });
});

describe('what a document holds of its graphics', () => {
  it('is nothing for a page that paints no picture a figure could be', async () => {
    const frame = '72 500 200 100 re S';
    const speck = `${frame} q 10 0 0 10 150 480 cm /Dot Do Q`;
    const { pages } = await load({
      images: { Dot: DOT },
      pages: [
        { draw: frame, text: TEXT },
        { draw: speck, text: TEXT },
        { draw: PICTURE, text: TEXT },
      ],
    });
    expect(pages.map(({ graphics }) => graphics?.pictures.length)).toEqual([
      undefined,
      undefined,
      1,
    ]);
  });

  it('stays under eight million cells, and the pages past them keep their text', async () => {
    const { pages, stop } = await load({
      height: 14_400,
      images: { Dot: DOT },
      pages: Array.from({ length: 40 }, () => ({ draw: PICTURE, text: TEXT })),
      width: 14_400,
    });
    const held = pages.map(({ graphics }) => graphics?.painted.size ?? 0);
    expect(held.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(8_000_000);
    expect(held[0]).toBeGreaterThan(0);
    expect(held.at(-1)).toBe(0);
    expect(stop).toBeUndefined();
    expect(pages.every(({ runs }) => runs.length === TEXT.length)).toBe(true);
  });
});

describe('a figure’s address', () => {
  const hrefOf = async (draw: string) => {
    const bytes = buildPdf({ images: { Dot: DOT }, pages: [{ draw, text: TEXT }] });
    const result = await parsePdf(bytes, { baseUrl: 'https://a.co/p.pdf' });
    if (!result.ok) throw new Error(result.error.message);
    const figures = result.document.body.flatMap(({ blocks }) => blocks);
    const figure = figures.find((block) => block.type === 'figure');
    expect(figure).toMatchObject({ caption: 'A dot, drawn large.', label: 'Figure 1' });
    return figure?.type === 'figure' ? figure.href : undefined;
  };

  it('is the picture’s page and number', async () => {
    expect(await hrefOf(PICTURE)).toBe('https://a.co/p.pdf#page=1&image=1');
  });

  it('is left out where the picture shows through a shape, or something in it can’t be read', async () => {
    const triangle = 'q 150 480 m 450 480 l 300 680 l h W n 300 0 0 200 150 480 cm /Dot Do Q';
    expect(await hrefOf(triangle)).toBeUndefined();
    const stencil = 'q 40 0 0 9 200 600 cm BI /W 2 /H 1 /IM true /BPC 1 ID @ EI Q';
    expect(await hrefOf(`${PICTURE} ${stencil}`)).toBeUndefined();
  });
});

describe('malformed graphics', () => {
  const markdown = async (spec: Partial<PdfSpec>) => {
    const pages = [{ draw: PICTURE, text: TEXT }];
    const result = await parsePdf(buildPdf({ images: { Dot: DOT }, pages, ...spec }));
    if (!result.ok) throw new Error(result.error.message);
    const { warnings } = result.document.diagnostics;
    expect(warnings.filter(({ code }) => code === 'truncated-input')).toEqual([]);
    return toMarkdown(result.document);
  };
  const drawn = (draw: string, spec: Partial<PdfSpec> = {}) =>
    markdown({ ...spec, pages: [{ draw: `q ${draw} Q ${PICTURE}`, text: TEXT }] });

  it('in the layers leave the text as it is', async () => {
    const plain = await markdown({});
    expect(plain).toContain('whatever the graphics under it hold');
    expect(plain).toContain('A dot, drawn large.');
    const properties = [
      '5',
      '[1 2]',
      '<< /OCGs 3 /D [1] >>',
      '<< /OCGs [6 0 R 99 0 R null] /D << /BaseState 4 /ON [99 0 R 7] /OFF /None >> >>',
      '<< /OCGs [6 0 R] /D << /BaseState /OFF /RBGroups [[6 0 R] 3 [[6 0 R]]] >> >>',
      // An order that holds itself.
      '<< /OCGs [6 0 R] /D << /Order 7 0 R >> >>',
    ];
    for (const value of properties) {
      const objects = ['<< /Type /OCG /Name 3 >>', `[(x)${' 7 0 R'.repeat(7)}]`];
      expect(await markdown({ catalog: `/OCProperties ${value}`, objects }), value).toBe(plain);
    }
  });

  it('in an image leave the text as it is', async () => {
    const plain = await markdown({});
    const image = (entries: string, colors = '/ColorSpace /DeviceRGB /BitsPerComponent 8') =>
      stream('abc', `/Type /XObject /Subtype /Image ${colors} ${entries}`);
    const bodies = [
      image(''),
      image('/Width (x) /Height /y'),
      image('/Width -4 /Height 0'),
      image('/Width 1000000 /Height 1000000'),
      image('/Width 0.5 /Height 1.5'),
      image('/Width 1 /Height 1 /SMask 6 0 R'),
      image('/Width 1 /Height 1 /SMask [1] /Mask (x)'),
      image('/Width 1 /Height 1 /OC 5'),
      image('/Width 1 /Height 1 /Filter /Nothing /DecodeParms 3'),
      image('/Width 1 /Height 1', '/ColorSpace /Nothing /BitsPerComponent 7'),
      image('/Width 1 /Height 1', '/ColorSpace [/Indexed 6 0 R -1 3] /BitsPerComponent (x)'),
      stream('abc', '/Type /XObject /Subtype 4'),
      '(no stream)',
    ];
    for (const body of bodies) {
      const spec = { images: {}, objects: [body], resources: '/XObject << /Dot 6 0 R >>' };
      expect(await markdown(spec), body).toBe(plain);
    }
  });

  it('in an operator leave the text as it is', async () => {
    const plain = await markdown({});
    const resources =
      '/ExtGState << /A << /ca /x /BM 5 /SMask 7 >> /B << /ca [1] /BM [] >> /C 3 >> /Properties << /P 6 0 R /Q 7 >>';
    const objects = ['<< /Type /OCMD /OCGs 99 0 R /VE [/And 3 [/Not]] >>'];
    const operators = [
      '/a /b /c /d /e /f cm /Dot Do',
      '1 cm (x) cm /Dot Do',
      '1e308 0 0 1e308 0 0 cm 1e308 0 0 1e308 1e308 0 cm /Dot Do 0 0 9 9 re f',
      '0 0 0 0 0 0 cm /Dot Do',
      '(x) Do /None Do 5 Do Do',
      '/A gs /Dot Do /B gs /Dot Do /C gs /None gs 5 gs',
      '/x /y /z /w re f 1 re f W n f 1 2 m S',
      'Q Q Q Q EMC EMC EMC',
      'q q q /OC /P BDC /OC /Q BDC /OC /None BDC /OC 5 BDC 5 5 BDC BDC /Dot Do',
      'BI /W 2 /H 2 ID ab EI BI ID EI',
    ];
    for (const draw of operators)
      expect(await drawn(draw, { objects, resources }), draw).toBe(plain);
  });
});
