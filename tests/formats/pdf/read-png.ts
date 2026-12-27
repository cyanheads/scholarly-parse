/**
 * @fileoverview A PNG reader for tests, written from the specification and apart from the
 * encoder it checks: chunks with their checksums, Node's inflate, and the five row filters.
 * It reads 8-bit grey and RGB, the two kinds the image loader writes.
 * @module tests/formats/pdf/read-png
 */
import { crc32, inflateSync } from 'node:zlib';

/** A pixel's red, green, and blue. */
export type Rgb = [number, number, number];

export interface PngPixels {
  /** Samples per pixel as stored: 1 for grey, 3 for RGB. */
  channels: number;
  height: number;
  /** The pixels, by row from the top. */
  rows: () => Rgb[][];
  width: number;
}

const SIGNATURE = '89504e470d0a1a0a';

/** Read a PNG, or throw where the file is not one as the specification has it. */
export function readPng(file: Uint8Array): PngPixels {
  const bytes = Buffer.from(file);
  if (bytes.subarray(0, 8).toString('hex') !== SIGNATURE) throw new Error('No PNG signature');
  const chunks: { body: Buffer; type: string }[] = [];
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const typed = bytes.subarray(at + 4, at + 8 + length);
    if (crc32(typed) !== bytes.readUInt32BE(at + 8 + length)) throw new Error('A bad checksum');
    chunks.push({ body: typed.subarray(4), type: typed.toString('latin1', 0, 4) });
    at += 12 + length;
  }
  const types = chunks.map(({ type }) => type);
  if (types[0] !== 'IHDR' || types.at(-1) !== 'IEND') throw new Error(`Chunks ${types}`);
  const header = (chunks[0] as { body: Buffer }).body;
  const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)];
  const [depth, colour, ...methods] = header.subarray(8);
  const channels = { 0: 1, 2: 3 }[colour ?? -1];
  if (depth !== 8 || !channels || methods.some(Boolean)) throw new Error('Not a kind read here');

  const data = inflateSync(
    Buffer.concat(chunks.filter(({ type }) => type === 'IDAT').map(({ body }) => body)),
  );
  const stride = width * channels;
  if (data.length !== height * (stride + 1)) throw new Error('Not as many rows as the header says');
  return { channels, height, rows: () => unfiltered(data, stride, channels), width };
}

function unfiltered(data: Buffer, stride: number, channels: number): Rgb[][] {
  const rows: Rgb[][] = [];
  let above = new Uint8Array(stride);
  for (let y = 0; y < data.length / (stride + 1); y++) {
    const start = y * (stride + 1);
    const line = Uint8Array.from(data.subarray(start + 1, start + 1 + stride));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? (line[x - channels] as number) : 0;
      const b = above[x] as number;
      const c = x >= channels ? (above[x - channels] as number) : 0;
      line[x] = (line[x] as number) + predicted(data[start] as number, a, b, c);
    }
    rows.push(
      Array.from({ length: stride / channels }, (_, x) => {
        const [red = 0, green = red, blue = red] = line.subarray(x * channels, (x + 1) * channels);
        return [red, green, blue];
      }),
    );
    above = line;
  }
  return rows;
}

/** What a filter adds back, from the samples left of, above, and above left of one. */
function predicted(filter: number, a: number, b: number, c: number): number {
  switch (filter) {
    case 0:
      return 0;
    case 1:
      return a;
    case 2:
      return b;
    case 3:
      return Math.floor((a + b) / 2);
    case 4: {
      const p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      if (pa <= pb && pa <= pc) return a;
      return pb <= pc ? b : c;
    }
    default:
      throw new Error(`No filter ${filter}`);
  }
}
