/**
 * @fileoverview `pdfImageLoader`: known pixels drawn into a PDF come back as the page shows
 * them, for each kind of colour pdf.js hands out and each way a picture is set; what has no
 * picture loads as nothing; and every file opened is closed.
 * @module tests/formats/pdf/image-loader.test
 */
import { readFileSync } from 'node:fs';
import { getDocumentProxy } from 'unpdf';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePdf, pdfImageLoader } from '../../../src/formats/pdf/index.js';
import { inlineImages, toMarkdown } from '../../../src/render/index.js';
import { buildPdf, type ImageSpec, paragraph } from './build-pdf.js';
import { type Rgb, readPng } from './read-png.js';

// Unchanged, but recorded: a test reaches the documents the loader opened.
vi.mock('unpdf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('unpdf')>();
  return { ...actual, getDocumentProxy: vi.fn(actual.getDocumentProxy) };
});

const opened = vi.mocked(getDocumentProxy);
beforeEach(() => {
  opened.mockClear();
});

const R: Rgb = [255, 0, 0];
const G: Rgb = [0, 255, 0];
const B: Rgb = [0, 0, 255];
const K: Rgb = [0, 0, 0];
const W: Rgb = [255, 255, 255];
const Y: Rgb = [255, 255, 0];

/** An RGB image of the rows given. */
function rgb(...rows: Rgb[][]): ImageSpec {
  return { data: rows.flat(2), height: rows.length, width: rows[0]?.length ?? 0 };
}

async function load(bytes: Uint8Array, address: string) {
  const png = await pdfImageLoader(bytes)({ alt: '', url: `https://a.co/p.pdf${address}` });
  return png && readPng(png);
}

/** The pixels of the first picture on a page drawn with `draw`. */
async function shown(draw: string, images: Record<string, ImageSpec>, resources = '') {
  const bytes = buildPdf({ images, pages: [{ draw }], resources });
  return (await load(bytes, '#page=1&image=1'))?.rows();
}

/** One image, 40 points a pixel, its lower left corner at (100, 100). */
function upright(image: ImageSpec) {
  return shown(`${image.width * 40} 0 0 ${image.height * 40} 100 100 cm /A Do`, { A: image });
}

describe('pdfImageLoader', () => {
  describe('gives back the pixels of an image', () => {
    it('in RGB', async () => {
      expect(await upright(rgb([R, G, B], [K, W, Y]))).toEqual([
        [R, G, B],
        [K, W, Y],
      ]);
    });

    it('in grey, stored as grey', async () => {
      const image = { colorSpace: '/DeviceGray', data: [0, 90, 180, 255], height: 2, width: 2 };
      const draw = '200 0 0 200 100 100 cm /A Do';
      const bytes = buildPdf({ images: { A: image }, pages: [{ draw }] });
      const png = await load(bytes, '#page=1&image=1');
      expect(png?.channels).toBe(1);
      expect(png?.rows()).toEqual([
        [
          [0, 0, 0],
          [90, 90, 90],
        ],
        [
          [180, 180, 180],
          [255, 255, 255],
        ],
      ]);
    });

    it('in one bit a pixel, its rows padded to whole bytes', async () => {
      // 1011 0000 01.. ....  and  0000 0000 11.. ....
      const bits = { bits: 1, colorSpace: '/DeviceGray', height: 2, width: 10 };
      const image = { ...bits, data: [0b10110000, 0b01000000, 0, 0b11000000] };
      const rows = [
        [W, K, W, W, K, K, K, K, K, W],
        [K, K, K, K, K, K, K, K, W, W],
      ];
      expect(await upright(image)).toEqual(rows);
      const negative = rows.map((row) => row.map((pixel) => (pixel === K ? W : K)));
      expect(await upright({ ...image, entries: '/Decode [1 0]' })).toEqual(negative);
    });

    it('in a palette', async () => {
      const colorSpace = '[/Indexed /DeviceRGB 2 <FF0000 0000FF FFFF00>]';
      const image = { bits: 2, colorSpace, data: [0b00011000], height: 1, width: 3 };
      expect(await upright(image)).toEqual([[R, B, Y]]);
    });

    it('under a soft mask, laid on white', async () => {
      const softMask = { data: [255, 0, 51], height: 1, width: 3 };
      expect(await upright({ ...rgb([R, K, K]), softMask })).toEqual([[R, W, [204, 204, 204]]]);
    });

    it('under a soft mask finer than the image', async () => {
      const softMask = { data: [255, 255, 255, 0, 255, 255, 255, 255], height: 2, width: 4 };
      expect(await upright({ ...rgb([R, B]), softMask })).toEqual([
        [R, R, B, W],
        [R, R, B, B],
      ]);
    });
  });

  describe('gives a picture as the page shows it', () => {
    const image = rgb([R, G, B], [K, W, Y]);
    const drawn = (matrix: string, before = '') =>
      shown(`${before} ${matrix} cm /A Do`, { A: image });

    it('flipped', async () => {
      expect(await drawn('-300 0 0 200 400 100')).toEqual([
        [B, G, R],
        [Y, W, K],
      ]);
      expect(await drawn('300 0 0 -200 100 300')).toEqual([
        [K, W, Y],
        [R, G, B],
      ]);
    });

    it('turned by a quarter either way, and turned and flipped', async () => {
      const left = [
        [B, Y],
        [G, W],
        [R, K],
      ];
      expect(await drawn('0 300 -200 0 300 100')).toEqual(left);
      expect(await drawn('0 -300 200 0 100 400')).toEqual([
        [K, R],
        [W, G],
        [Y, B],
      ]);
      expect(await drawn('0 300 200 0 100 100')).toEqual(left.map((row) => row.toReversed()));
    });

    it('cut to its clip', async () => {
      expect(await drawn('300 0 0 200 100 100', '200 100 200 100 re W n')).toEqual([[W, Y]]);
      expect(await drawn('0 300 -200 0 300 100', '100 200 100 200 re W n')).toEqual([[B], [G]]);
    });

    it('cut to its page, wherever the page’s box starts', async () => {
      const images = { A: rgb([R, G], [B, K]) };
      // The right half of the picture is past the page's edge.
      const draw = '200 0 0 200 512 300 cm /A Do';
      for (const corner of [
        [0, 0],
        [-300, 80],
        [250, -90],
      ] as [number, number][]) {
        const bytes = buildPdf({ corner, images, pages: [{ draw }] });
        expect((await load(bytes, '#page=1&image=1'))?.rows(), String(corner)).toEqual([[R], [B]]);
      }
    });

    it('with square pixels, where the page stretches it', async () => {
      expect(await shown('200 0 0 100 100 100 cm /A Do', { A: rgb([R], [G]) })).toEqual([
        [R, R, R, R],
        [G, G, G, G],
      ]);
      // Half a percent off is rounding, and each pixel stays one.
      expect(await shown('200 0 0 199 100 100 cm /A Do', { A: rgb([R, G], [B, K]) })).toEqual([
        [R, G],
        [B, K],
      ]);
    });
  });

  describe('puts the pieces of a picture together', () => {
    it('from strips, whichever order they are painted in', async () => {
      const images = { A: rgb([R, R], [G, G]), B: rgb([B, W]), C: rgb([K, Y]) };
      const strips = ['200 0 0 200 100 300 cm /A Do', '200 0 0 100 100 200 cm /B Do'];
      const last = '200 0 0 100 100 100 cm /C Do';
      const rows = [
        [R, R],
        [G, G],
        [B, W],
        [K, Y],
      ];
      const draw = (parts: string[]) => parts.map((part) => `q ${part} Q`).join(' ');
      expect(await shown(draw([...strips, last]), images)).toEqual(rows);
      expect(await shown(draw([last, ...strips.toReversed()]), images)).toEqual(rows);
    });

    it('without a seam where the strips’ edges fall between pixels', async () => {
      // Three strips of 7 rows at 300 pixels an inch, each set to a hundredth of a point.
      const strip = rgb(...Array.from({ length: 7 }, () => Array.from({ length: 100 }, () => B)));
      const draw = [0, 1.68, 3.36]
        .map((y) => `q 24 0 0 1.68 100.37 ${(100.21 + y).toFixed(2)} cm /A Do Q`)
        .join(' ');
      const rows = await shown(draw, { A: strip });
      expect(rows).toHaveLength(21);
      expect(new Set(rows?.flat().map(String))).toEqual(new Set([String(B)]));
    });

    it('the later one over the earlier where they overlap', async () => {
      const draw = 'q 100 0 0 200 100 100 cm /A Do Q q 100 0 0 200 100 200 cm /B Do Q';
      expect(await shown(draw, { A: rgb([R], [R]), B: rgb([G], [G]) })).toEqual([[G], [G], [R]]);
    });
  });

  it('puts a fixture’s figures in its Markdown', async () => {
    const source = new URL('../../../corpus/pdf/pmc-pmc6982747/source.pdf', import.meta.url);
    const bytes = new Uint8Array(readFileSync(source));
    const before = bytes.slice();
    const result = await parsePdf(bytes, { baseUrl: 'https://a.co/p.pdf' });
    if (!result.ok) throw new Error(result.error.message);
    const markdown = toMarkdown(result.document);
    opened.mockClear();
    const parts = await inlineImages(markdown, pdfImageLoader(bytes));
    const pictures = parts.filter((part) => part.type === 'image');
    const found = pictures.map(({ alt, data, mimeType }) => {
      const { channels, height, width } = readPng(new Uint8Array(Buffer.from(data, 'base64')));
      return `${alt}: ${mimeType} ${width}x${height} ${channels === 1 ? 'grey' : 'color'}`;
    });
    // The page trims a few pixels off all but the second and the seventh.
    expect(found).toEqual([
      'Figure 1 (1 of 2): image/png 1339x674 color',
      'Figure 1 (2 of 2): image/png 789x431 color',
      'Figure 2: image/png 822x612 grey',
      'Figure 3: image/png 774x305 color',
      'Figure 4 (1 of 2): image/png 432x330 color',
      'Figure 4 (2 of 2): image/png 231x324 color',
      'Figure 5 (1 of 2): image/png 633x472 grey',
      'Figure 5 (2 of 2): image/png 1185x444 color',
    ]);
    // They stand on four pages, each read once.
    expect(opened).toHaveBeenCalledTimes(4);
    expect(Buffer.compare(bytes, before)).toBe(0);
  });

  describe('loads nothing', () => {
    const bytes = buildPdf({
      images: { A: rgb([R]) },
      pages: [{ draw: '100 0 0 100 100 100 cm /A Do' }, paragraph(['No picture.'], { y: 700 })],
    });

    it('for an address that is not one of its own, without opening the file', async () => {
      const addresses = [
        '',
        '#page=1',
        '#image=1&page=1',
        '#page=1&image=1&x=1',
        '#page=01&image=1',
        '#page=0&image=1',
        '#page=1&image=-1',
        '#page=1&image=1.5',
        '#page=1e0&image=1',
        '#page=1&image=1\n',
        '#page=1&image=1#page=1&image=1',
        '#page=1&image=99999999999999999999',
      ];
      for (const address of addresses) expect(await load(bytes, address), address).toBeUndefined();
      expect(opened).not.toHaveBeenCalled();
    });

    it('for a page or an image that is not there', async () => {
      expect(await load(bytes, '#page=1&image=1')).toBeDefined();
      for (const address of ['#page=1&image=2', '#page=2&image=1', '#page=3&image=1'])
        expect(await load(bytes, address), address).toBeUndefined();
    });

    it('from bytes that are no PDF, which it tries once', async () => {
      const loader = pdfImageLoader(new TextEncoder().encode('<html>Not found</html>'));
      const image = { alt: '', url: '#page=1&image=1' };
      expect(await Promise.all([loader(image), loader(image)])).toEqual([undefined, undefined]);
      expect(await loader(image)).toBeUndefined();
      expect(opened).toHaveBeenCalledTimes(1);
    });

    it('for a picture some of whose pixels are missing', async () => {
      const whole = rgb([R, G], [B, K]);
      const short = { ...whole, data: Array.from(whole.data).slice(0, 7) };
      expect(await upright(short)).toBeUndefined();
      expect(await upright({ ...whole, entries: '/Filter /DCTDecode' })).toBeUndefined();
      const strips = 'q 200 0 0 200 100 300 cm /A Do Q q 200 0 0 200 100 100 cm /B Do Q';
      expect(await shown(strips, { A: whole, B: whole })).toHaveLength(4);
      expect(await shown(strips, { A: whole, B: short })).toBeUndefined();
    });

    it('for a picture that would hold over forty million pixels', async () => {
      // A row of 1,000 pixels in a point: made square, they are a million where it is a point high.
      const wide = { ...rgb([R]), data: new Uint8Array(3 * 1_000), width: 1_000 };
      const loaded = (height: number) => {
        const draw = `1 0 0 ${height} 100 100 cm /A Do`;
        const bytes = buildPdf({ images: { A: wide }, pages: [{ draw }] });
        return pdfImageLoader(bytes)({ alt: '', url: '#page=1&image=1' });
      };
      expect(await loaded(1)).toBeDefined();
      expect(await loaded(40.1)).toBeUndefined();
    });

    it('for a picture painted over and over', async () => {
      const large = {
        colorSpace: '/DeviceGray',
        data: new Uint8Array(300 * 300),
        height: 300,
        width: 300,
      };
      const over = (times: number) => Array(times).fill('q 9 0 0 9 9 9 cm /A Do Q').join(' ');
      expect(await shown(over(3), { A: large })).toBeDefined();
      expect(await shown(over(1_000), { A: large })).toBeUndefined();
    });
  });

  it('opens a page once for loads asked for together, and closes every file', async () => {
    const page = (names: string[]) => ({
      draw: names.map((name, i) => `q 90 0 0 90 ${100 + 100 * i} 100 cm /${name} Do Q`).join(' '),
    });
    const images = { A: rgb([R]), B: rgb([G]), C: rgb([B]) };
    const loader = pdfImageLoader(
      buildPdf({ images, pages: [page(['A', 'B', 'C']), page(['C'])] }),
    );
    const places = ['1&image=1', '1&image=2', '1&image=3', '2&image=1', '9&image=1'];
    const pngs = await Promise.all(
      places.map((place) => loader({ alt: '', url: `#page=${place}` })),
    );
    expect(pngs.map((png) => png && readPng(png).rows()[0]?.[0])).toEqual([R, G, B, B, undefined]);
    expect(opened).toHaveBeenCalledTimes(3);
    const files = await Promise.all(opened.mock.results.map(({ value }) => value));
    expect(files.map(({ loadingTask }) => loadingTask.destroyed)).toEqual([true, true, true]);
  });
});
