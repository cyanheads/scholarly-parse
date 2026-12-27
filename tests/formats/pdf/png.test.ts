/**
 * @fileoverview The PNG encoder: the pixels that go in come out of a separate reader, grey
 * pictures are stored as grey, and the time grows with the picture.
 * @module tests/formats/pdf/png.test
 */
import { describe, expect, it } from 'vitest';
import { encodePng } from '../../../src/formats/pdf/png.js';
import { expectLinear } from '../../linear.js';
import { readPng } from './read-png.js';

/** An RGB picture whose pixel at column `x` and row `y` is `pixel(x, y)`. */
function picture(width: number, height: number, pixel: (x: number, y: number) => number[]) {
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 3);
  return { data, height, width };
}

describe('encodePng', () => {
  it('keeps every pixel', async () => {
    // Rows that rise to the right, repeat the row above, do both, and follow no rule.
    const pixel = (x: number, y: number) => {
      if (y < 4) return [x * 5, 255 - x * 5, 40];
      if (y < 8) return [(x * 97) % 256, (x * 31) % 256, 7];
      if (y < 12) return [x * 3 + y * 4, x + y, 200 - x - y];
      return [(x * x * 7 + y * 131) % 256, (x * y * 13) % 256, (x * 201 + y * y) % 256];
    };
    const { channels, height, rows, width } = readPng(await encodePng(picture(50, 16, pixel)));
    expect([width, height, channels]).toEqual([50, 16, 3]);
    for (const [y, row] of rows().entries())
      for (const [x, found] of row.entries()) expect(found).toEqual(pixel(x, y));
  });

  it('stores a picture as grey when all of it is', async () => {
    const grey = (x: number, y: number) => Array.from({ length: 3 }, () => (x * 9 + y * 50) % 256);
    const stored = readPng(await encodePng(picture(20, 5, grey)));
    expect(stored.channels).toBe(1);
    expect(stored.rows()[4]?.[19]).toEqual([115, 115, 115]);
    const tinted = (x: number, y: number) => (x === 19 && y === 4 ? [115, 115, 116] : grey(x, y));
    const colored = readPng(await encodePng(picture(20, 5, tinted)));
    expect(colored.channels).toBe(3);
    expect(colored.rows()[4]?.[19]).toEqual([115, 115, 116]);
  });

  it('writes a picture of one pixel, and one taller than it takes in at a time', async () => {
    const one = readPng(await encodePng(picture(1, 1, () => [1, 2, 3])));
    expect(one.rows()).toEqual([[[1, 2, 3]]]);
    const tall = readPng(await encodePng(picture(2, 70_000, (x, y) => [x, y % 251, y >> 9])));
    expect(tall.height).toBe(70_000);
    expect(tall.rows()[69_999]?.[1]).toEqual([1, 69_999 % 251, 69_999 >> 9]);
  });

  it('takes time in proportion to the pixels', async () => {
    const noise = (n: number) =>
      picture(500, n / 500, (x, y) => [(x * y * 31) % 256, (x * 7 + y * 13) % 256, x % 256]);
    await expectLinear(noise, encodePng, { from: 20_000, to: 1_280_000 });
  });
});
