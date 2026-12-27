/**
 * @fileoverview Which pictures a figure caption is given: by side, past what text, with how
 * much else drawn beside them; what makes several images one picture; and how a picture is
 * numbered and addressed.
 * @module tests/formats/pdf/figure-images.test
 */
import { describe, expect, it } from 'vitest';
import { markCaptions } from '../../../src/formats/pdf/captions.js';
import { figureAddresses } from '../../../src/formats/pdf/figure-images.js';
import type { Layout, Line } from '../../../src/formats/pdf/layout.js';
import type { Page } from '../../../src/formats/pdf/load.js';
import type { Box } from '../../../src/formats/pdf/operators.js';
import {
  imageAddress,
  type PaintedImage,
  pagePictures,
  paintedImages,
} from '../../../src/formats/pdf/page-images.js';
import { PaintedCells } from '../../../src/formats/pdf/painted-cells.js';
import { expectLinear } from '../../linear.js';

const PAGE: Box = { bottom: 0, left: 0, right: 600, top: 800 };

/** An image painted upright over `[left, bottom, right, top]`, two pixels a point. */
function image(number: number, [left, bottom, right, top]: number[]): PaintedImage {
  const [l = 0, b = 0, r = 0, t = 0] = [left, bottom, right, top];
  return {
    height: 2 * (t - b),
    matrix: [r - l, 0, 0, t - b, l, b],
    number,
    objectId: `img_${number}`,
    visible: { bottom: b, left: l, right: r, top: t },
    width: 2 * (r - l),
  };
}

/** A line of text from `x` to `right`, its label bold when it is a caption. */
function line(text: string, y: number, x = 60, right = 540, extra: Partial<Line> = {}): Line {
  const run = { bold: /^(?:Fig|Table)/.test(text), italic: false, math: false, size: 10, y };
  return {
    bold: false,
    cells: [[{ ...run, text, width: right - x, x }]],
    column: 0,
    math: 0,
    page: 1,
    right,
    size: 10,
    text,
    x,
    y,
    ...extra,
  };
}

const PROSE = 'A line of the running text set as wide as the column it stands in.';

/** The addresses a page's captions are given, by label. */
function addresses(
  images: PaintedImage[],
  lines: Line[],
  boxes: Box[] = [],
  unread: Box[] = [],
  whole = PAGE,
) {
  const painted = new PaintedCells(whole);
  for (const box of boxes) painted.add(box);
  const pictures = images.map(({ number, visible }) => ({ box: visible, number }));
  const page: Page = {
    graphics: { page: whole, painted, pictures, unread },
    height: whole.top - whole.bottom,
    number: 1,
    runs: [],
    width: whole.right,
  };
  const type = { bodySize: 10, leading: 12, lineGap: 12 };
  const layout: Layout = {
    bodySize: 10,
    lineGap: 12,
    lines: markCaptions(lines, type),
    printed: new Set(),
  };
  return Object.fromEntries(
    [...figureAddresses(layout, [page], undefined)].map(([{ text }, found]) => [
      text.slice(0, 8),
      found,
    ]),
  );
}

describe('figureAddresses', () => {
  const text = [line(PROSE, 700), line(PROSE, 688)];
  const caption = line('Figure 1. The apparatus.', 380);

  it('gives a caption the picture over it', () => {
    expect(addresses([image(1, [100, 400, 500, 650])], [...text, caption])).toEqual({
      'Figure 1': ['#page=1&image=1'],
    });
  });

  it('lists every panel, in paint order', () => {
    const panels = [image(2, [80, 400, 290, 640]), image(5, [310, 400, 520, 640])];
    expect(addresses(panels, [...text, caption])).toEqual({
      'Figure 1': ['#page=1&image=2', '#page=1&image=5'],
    });
  });

  it('gives none past running text, a table’s caption, or an equation', () => {
    const picture = [image(1, [100, 420, 500, 650])];
    const equation = line('E = mc', 400, 200, 400, { math: 1 });
    for (const between of [line(PROSE, 400), line('Table 1. Doses.', 400), equation])
      expect(addresses(picture, [...text, between, caption])).toEqual({});
  });

  it('gives a figure drawn as paths no address for the picture in it', () => {
    const inset = [image(1, [400, 400, 500, 500])];
    const curves = [{ bottom: 400, left: 80, right: 380, top: 660 }];
    expect(addresses(inset, [...text, caption], curves)).toEqual({});
    expect(addresses(inset, [...text, caption])).toEqual({ 'Figure 1': ['#page=1&image=1'] });
  });

  it('looks as far up a page whose box does not start at 0', () => {
    const whole = { bottom: 120, left: 0, right: 600, top: 920 };
    const under = [line('Figure 1. The apparatus.', 620), line(PROSE, 500), line(PROSE, 488)];
    const photo = [image(1, [100, 640, 500, 730])];
    const plot = [{ bottom: 760, left: 100, right: 500, top: 850 }];
    expect(addresses(photo, under, plot, [], whole)).toEqual({});
    // The running head above it is no part of the figure.
    const head = [{ bottom: 870, left: 100, right: 500, top: 910 }];
    expect(addresses(photo, under, head, [], whole)).toEqual({ 'Figure 1': ['#page=1&image=1'] });
  });

  it('does not count the frame around a picture as more of the figure', () => {
    const frame = [{ bottom: 392, left: 60, right: 540, top: 670 }];
    expect(addresses([image(1, [200, 420, 400, 640])], [...text, caption], frame)).toEqual({
      'Figure 1': ['#page=1&image=1'],
    });
  });

  it('gives a figure none when an image in it can’t be read back', () => {
    const picture = [image(1, [100, 400, 300, 650])];
    const label = (left: number, bottom: number) => [
      { bottom, left, right: left + 30, top: bottom + 8 },
    ];
    for (const inFigure of [label(150, 500), label(480, 430)])
      expect(addresses(picture, [...text, caption], [], inFigure)).toEqual({});
    // A mark in the text over the figure, or under its caption, is not in it.
    for (const elsewhere of [label(150, 720), label(150, 300)])
      expect(addresses(picture, [...text, caption], [], elsewhere)).toEqual({
        'Figure 1': ['#page=1&image=1'],
      });
  });

  it('gives a figure none when more than a few words of it are text set on its pictures', () => {
    const picture = [image(1, [100, 400, 500, 650])];
    const label = (text: string, y: number, x = 200) => line(text, y, x, x + 6 * text.length);
    const given = { 'Figure 1': ['#page=1&image=1'] };
    // A flowchart whose boxes come without their words.
    const boxes = [label('27 plans', 600), label('9 excluded', 500)];
    expect(addresses(picture, [...text, ...boxes, caption])).toEqual({});
    // Panel letters and a scale bar leave a photograph whole.
    const panels = ['(a)', '(b)', 'C', 'd.', 'e)', '[f]', 'G', 'H', 'I', 'J', 'K', 'L'];
    const letters = panels.map((letter, i) => label(letter, 640 - 20 * i, 110));
    expect(addresses(picture, [...text, ...letters, label('90 mm', 410), caption])).toEqual(given);
    // Axis titles around a picture are not on it.
    const around = [label('time in days', 392), label('probability of survival', 655)];
    expect(addresses(picture, [...text, ...around, caption])).toEqual(given);
  });

  it('gives a mosaic of more than twelve pictures none', () => {
    const tiles = (count: number) =>
      Array.from({ length: count }, (_, i) => image(i + 1, [62 + 36 * i, 400, 92 + 36 * i, 440]));
    expect(addresses(tiles(12), [...text, caption])['Figure 1']).toHaveLength(12);
    expect(addresses(tiles(13), [...text, caption])).toEqual({});
  });

  it('reads captions set over their figures from the one that has a single reading', () => {
    // Two captions over two pictures: the first picture stands between them, the last under one only.
    const over = [
      line('Figure 1. Prompts chosen.', 685),
      image(1, [60, 430, 540, 670]),
      line('Figure 2. Videos chosen.', 410),
      image(2, [60, 210, 540, 395]),
    ];
    const lines = over.filter((item): item is Line => 'text' in item);
    const images = over.filter((item): item is PaintedImage => 'number' in item);
    expect(addresses(images, lines)).toEqual({
      'Figure 1': ['#page=1&image=1'],
      'Figure 2': ['#page=1&image=2'],
    });
  });

  it('takes the last line of a caption set across two columns as its own', () => {
    const wide = { column: -1, size: 8.5 };
    const lines = [
      line('Figure 1. Prompts chosen by the patients of the two clinics.', 685, 60, 540, wide),
      line('Figure 2. Videos chosen by the patients of the two clinics.', 410, 60, 540, wide),
      line('requested by each patient. GP: general practitioner.', 400, 60, 230, { size: 8.5 }),
      line(PROSE, 180, 60, 290),
      line(PROSE, 180, 310, 540, { column: 1 }),
    ];
    const images = [image(1, [60, 430, 540, 670]), image(2, [60, 210, 540, 390])];
    expect(addresses(images, lines)).toEqual({
      'Figure 1': ['#page=1&image=1'],
      'Figure 2': ['#page=1&image=2'],
    });
  });

  it('passes over a sentence that opens a line with a figure’s label', () => {
    const cited = line('Fig. 1b–e) and its maximum gives the next point to measure.', 676);
    expect(addresses([image(1, [100, 400, 500, 665])], [...text, cited])).toEqual({});
  });
});

describe('pagePictures', () => {
  const numbers = (images: PaintedImage[]) =>
    pagePictures(images).map(({ pieces }) => pieces.map(({ number }) => number));

  it('joins strips that overlap by a row, and tiles of different widths', () => {
    const strips = [0, 1, 2, 3].map((i) => image(i + 1, [100, 400 + 9.5 * i, 500, 410 + 9.5 * i]));
    expect(numbers(strips)).toEqual([[1, 2, 3, 4]]);
    const tiles = [
      image(1, [100, 400, 340, 500]),
      image(2, [340, 400, 470, 500]),
      image(3, [100, 500, 340, 560]),
      image(4, [340, 500, 470, 560]),
    ];
    expect(numbers(tiles)).toEqual([[1, 2, 3, 4]]);
  });

  it('keeps panels apart that leave a gap, or that together are no rectangle', () => {
    expect(numbers([image(1, [100, 400, 200, 500]), image(2, [204, 400, 304, 500])])).toEqual([
      [1],
      [2],
    ]);
    expect(numbers([image(1, [100, 400, 200, 500]), image(2, [200, 400, 300, 450])])).toEqual([
      [1],
      [2],
    ]);
  });

  it('keeps images of different resolution apart', () => {
    const fine = { ...image(2, [200, 400, 300, 500]), height: 800, width: 800 };
    expect(numbers([image(1, [100, 400, 200, 500]), fine])).toEqual([[1], [2]]);
  });
});

/** pdf.js's operator codes. */
const OPS = {
  beginAnnotation: 80,
  beginGroup: 76,
  beginMarkedContent: 69,
  beginMarkedContentProps: 70,
  clip: 29,
  constructPath: 91,
  endAnnotation: 81,
  endGroup: 77,
  endMarkedContent: 71,
  endPath: 28,
  eoClip: 30,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  paintImageMaskXObject: 83,
  paintImageXObject: 85,
  paintInlineImageXObject: 86,
  restore: 11,
  save: 10,
  setGState: 9,
  shadingFill: 62,
  transform: 12,
};

describe('paintedImages', () => {
  type Op = [number, unknown[]];
  /** An image drawn over the box `[100, 400, 300, 600]`, with `before` set for it alone. */
  const drawn = (name: string, ...before: Op[]): Op[] => [
    [OPS.save, []],
    ...before,
    [OPS.transform, [200, 0, 0, 200, 100, 400]],
    [OPS.paintImageXObject, [name, 400, 400]],
    [OPS.restore, []],
  ];
  const listOf = (ops: Op[]) => ({
    argsArray: ops.map(([, args]) => args),
    fnArray: ops.map(([fn]) => fn),
  });
  const read = (ops: Op[]) => paintedImages(listOf(ops), OPS, PAGE).images;
  /** A clip to the shape with corners `[x, y]`, as pdf.js writes one: 0 moves, 1 draws, 4 closes. */
  const clip = (corners: number[][], by = OPS.clip): Op[] => {
    const [xs, ys] = [corners.map(([x = 0]) => x), corners.map(([, y = 0]) => y)];
    const path = corners.flatMap(([x = 0, y = 0], i) => [i === 0 ? 0 : 1, x, y]);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    return [
      [by, []],
      [OPS.constructPath, [OPS.endPath, [Float32Array.of(...path, 4)], Float32Array.from(box)]],
    ];
  };
  const box = (left: number, bottom: number, right: number, top: number) => [
    [left, bottom],
    [right, bottom],
    [right, top],
    [left, top],
  ];

  it('leaves out an image under a clip that is no rectangle, until the clip is undone', () => {
    const triangle = [
      [100, 400],
      [300, 400],
      [200, 600],
    ];
    const inTriangle = [...clip(triangle), ...clip(box(150, 450, 250, 500))];
    const { images, unread } = paintedImages(
      listOf([...drawn('a', ...inTriangle), ...drawn('b')]),
      OPS,
      PAGE,
    );
    expect(images).toMatchObject([{ number: 2, objectId: 'b' }]);
    expect(unread).toEqual([{ bottom: 450, left: 150, right: 250, top: 500 }]);
    // A box drawn slanted is none on the page, and neither is one with a hole.
    const slanted: Op[] = [
      [OPS.save, []],
      [OPS.transform, [1, 0.5, 0, 1, 0, 0]],
      ...clip(box(150, 400, 250, 500)),
      [OPS.transform, [1, -0.5, 0, 1, 0, 0]],
      ...drawn('c'),
      [OPS.restore, []],
    ];
    expect(read(slanted)).toEqual([]);
    const hole = [...box(100, 400, 300, 600), [100, 400], ...box(150, 450, 250, 550)];
    expect(read(drawn('d', ...clip(hole, OPS.eoClip)))).toEqual([]);
  });

  it('cuts an image to its clip, set by a path or a form’s box', () => {
    const clipped = drawn('a', ...clip(box(150, 450, 250, 700)));
    const inForm: Op[] = [
      [OPS.paintFormXObjectBegin, [null, [0, 0, 200, 500]]],
      ...drawn('b'),
      [OPS.paintFormXObjectEnd, []],
    ];
    expect(read([...clipped, ...inForm]).map(({ visible }) => visible)).toEqual([
      { bottom: 450, left: 150, right: 250, top: 600 },
      { bottom: 400, left: 100, right: 200, top: 500 },
    ]);
  });

  it('counts an image it leaves out, so the numbers after it hold', () => {
    const left = [
      drawn('masked', [OPS.setGState, [[['SMask', true]]]]),
      drawn('faded', [OPS.setGState, [[['ca', 0.5]]]]),
      drawn('blended', [OPS.setGState, [[['BM', 'multiply']]]]),
      drawn('slanted', [OPS.transform, [1, 0.3, -0.3, 1, 0, 0]]),
      drawn('off the page', [OPS.transform, [1, 0, 0, 1, 900, 0]]),
      [
        [OPS.beginMarkedContentProps, ['OC', { id: '6R', type: 'OCG' }]],
        [OPS.beginMarkedContentProps, ['Figure', 3]],
        [OPS.endMarkedContent, []],
        ...drawn('in a layer'),
        [OPS.endMarkedContent, []],
      ],
      [[OPS.beginGroup, [{ smask: {} }]], ...drawn('mask'), [OPS.endGroup, []]],
      [[OPS.beginAnnotation, []], ...drawn('stamp'), [OPS.endAnnotation, []]],
    ] as Op[][];
    const tagged: Op[] = [
      [OPS.beginMarkedContentProps, ['Figure', 3]],
      ...drawn('tagged'),
      [OPS.endMarkedContent, []],
    ];
    const list = listOf([...left.flat(), ...drawn('shown'), ...tagged]);
    const { images, unread } = paintedImages(list, OPS, PAGE);
    expect(images).toMatchObject([
      { number: 9, objectId: 'shown' },
      { number: 10, objectId: 'tagged' },
    ]);
    // Masked, faded, blended, slanted, and in a layer: each may show, and the rest do not.
    expect(unread).toHaveLength(5);
  });

  it('leaves out an image in a group the page fades, masks, or blends, whatever the group sets', () => {
    const plain: Op = [OPS.setGState, [Object.entries({ BM: 'source-over', SMask: false, ca: 1 })]];
    const form = (content: Op[]): Op[] => [
      [OPS.paintFormXObjectBegin, [null, null]],
      plain,
      ...content,
      [OPS.paintFormXObjectEnd, []],
    ];
    const group = (content: Op[]): Op[] => [
      [OPS.beginGroup, [{ bbox: null, smask: null }]],
      ...form(content),
      [OPS.endGroup, [{}]],
    ];
    const under = (key: string, value: unknown, content: Op[]): Op[] => [
      [OPS.save, []],
      [OPS.setGState, [[[key, value]]]],
      ...content,
      [OPS.restore, []],
    ];
    const left = [
      under('ca', 0.3, group(drawn('faded'))),
      under('SMask', true, group(drawn('masked'))),
      under('BM', 'multiply', group(group(drawn('blended')))),
    ];
    const shown = [
      group(drawn('in a plain group')),
      // A form that is no group is painted piece by piece, each as its own state says.
      under('ca', 0.3, form(drawn('in a form'))),
      drawn('after'),
    ];
    const { images, unread } = paintedImages(listOf([...left, ...shown].flat()), OPS, PAGE);
    expect(images.map(({ objectId }) => objectId)).toEqual([
      'in a plain group',
      'in a form',
      'after',
    ]);
    expect(unread).toHaveLength(3);
  });

  it('does not number an image mask or a small inline image, but says where it shows', () => {
    const at = (fn: number, args: unknown[]): Op[] => [
      [OPS.save, []],
      [OPS.transform, [50, 0, 0, 20, 100, 400]],
      [fn, args],
      [OPS.restore, []],
    ];
    const mask = at(OPS.paintImageMaskXObject, [{ data: 'mask_1', height: 20, width: 50 }]);
    const inline = at(OPS.paintInlineImageXObject, [{ height: 20, width: 50 }]);
    const { images, unread } = paintedImages(
      listOf([...mask, ...inline, ...drawn('shown')]),
      OPS,
      PAGE,
    );
    expect(images).toMatchObject([{ number: 1, objectId: 'shown' }]);
    const shows = { bottom: 400, left: 100, right: 150, top: 420 };
    expect(unread).toEqual([shows, shows]);
  });
});

describe('time', () => {
  it('grows with a page’s images, whether or not they make up a picture', async () => {
    // Steps down the page: each touches the one before, and together they fill no rectangle.
    const steps = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        image(i, [i % 500, i % 700, (i % 500) + 9, (i % 700) + 9]),
      );
    const strips = (n: number) =>
      Array.from({ length: n }, (_, i) => image(i, [100, i / 100, 500, (i + 1) / 100]));
    for (const images of [steps, strips])
      await expectLinear(images, pagePictures, { from: 5_000, to: 320_000 });
  });

  it('grows with the operators a page’s images and clips take', async () => {
    const path = [Float32Array.of(0, 9, 9, 1, 500, 9, 1, 500, 700, 1, 9, 700, 4)];
    const step: [number, unknown[]][] = [
      [OPS.save, []],
      [OPS.clip, []],
      [OPS.constructPath, [OPS.endPath, path, Float32Array.of(9, 9, 500, 700)]],
      [OPS.paintImageXObject, ['a', 9, 9]],
    ];
    const list = (n: number) => ({
      argsArray: Array.from({ length: n }, (_, i) => step[i % 4]?.[1] ?? []),
      fnArray: Array.from({ length: n }, (_, i) => step[i % 4]?.[0] ?? 0),
    });
    await expectLinear(list, (read) => paintedImages(read, OPS, PAGE), {
      from: 5_000,
      to: 320_000,
    });
  });

  it('grows with the text on a page of pictures, each with a caption', async () => {
    const side = 3_072;
    const spots = Array.from({ length: 200 }, (_, i) => [150 * (i % 20) + 9, 300 * (i >> 4) + 60]);
    const images = spots.map(([x = 0, y = 0], i) => image(i + 1, [x, y, x + 100, y + 100]));
    const captions = spots.map(([x = 0, y = 0], i) =>
      line(`Figure ${i + 1}. A dot.`, y - 12, x, x + 100),
    );
    const page = (n: number) => {
      const text = Array.from({ length: n }, (_, i) =>
        line('mark', (i * 7) % side, i % side, (i % side) + 20),
      );
      return [...captions, ...text];
    };
    const whole = { ...PAGE, right: side, top: side };
    expect(Object.keys(addresses(images, page(0), [], [], whole)).length).toBeGreaterThan(5);
    await expectLinear(page, (lines) => addresses(images, lines, [], [], whole), {
      from: 2_000,
      to: 32_000,
    });
  });
});

describe('imageAddress', () => {
  it('puts the page and the image’s number in the fragment, replacing any there', () => {
    expect(imageAddress('https://a.co/p.pdf', 5, 1)).toBe('https://a.co/p.pdf#page=5&image=1');
    expect(imageAddress('https://a.co/p.pdf?v=2#toc', 12, 3)).toBe(
      'https://a.co/p.pdf?v=2#page=12&image=3',
    );
    expect(imageAddress(undefined, 5, 1)).toBe('#page=5&image=1');
  });
});
