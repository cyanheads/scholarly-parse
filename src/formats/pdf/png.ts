/**
 * @fileoverview Pixels → a PNG file, with the platform's `CompressionStream` doing the
 * deflating, so it needs no dependency and runs on Workers.
 * @module src/formats/pdf/png
 */

/** A picture's pixels: red, green, and blue bytes, row by row from the top. */
export interface Raster {
  data: Uint8Array;
  height: number;
  width: number;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Colour types of the header. */
const GREY = 0;
const RGB = 2;

/** The row filter used throughout: choosing one per row made figures 1% smaller. */
const PAETH = 4;

/** Rows are handed to the compressor in runs of about this many bytes. */
const BAND_BYTES = 65_536;

/** A picture as a PNG file, 8 bits a sample: grey when every pixel is, else RGB. */
export async function encodePng({ data, height, width }: Raster): Promise<Uint8Array> {
  const grey = greySamples(data);
  const rows = filteredRows(grey ?? data, width * (grey ? 1 : 3), height, grey ? 1 : 3);
  const deflated = rows.pipeThrough(new CompressionStream('deflate'));
  const body = new Uint8Array(await new Response(deflated).arrayBuffer());

  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, grey ? GREY : RGB], 8);
  const chunks = [chunk('IHDR', header), chunk('IDAT', body), chunk('IEND', new Uint8Array())];
  const file = new Uint8Array(chunks.reduce((n, { length }) => n + length, SIGNATURE.length));
  file.set(SIGNATURE);
  let at = SIGNATURE.length;
  for (const part of chunks) {
    file.set(part, at);
    at += part.length;
  }
  return file;
}

/** One sample a pixel, or undefined when some pixel has a colour. */
function greySamples(data: Uint8Array): Uint8Array | undefined {
  for (let i = 0; i < data.length; i += 3)
    if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) return;
  const grey = new Uint8Array(data.length / 3);
  for (let i = 0; i < grey.length; i++) grey[i] = data[i * 3] as number;
  return grey;
}

/** The image data before compression, its rows filtered. */
function filteredRows(
  data: Uint8Array,
  stride: number,
  height: number,
  channels: number,
): ReadableStream<Uint8Array<ArrayBuffer>> {
  const rowsAtOnce = Math.max(1, Math.floor(BAND_BYTES / (stride + 1)));
  const blank = new Uint8Array(stride);
  let row = 0;
  return new ReadableStream({
    pull(controller) {
      const end = Math.min(height, row + rowsAtOnce);
      const band = new Uint8Array((end - row) * (stride + 1));
      for (let at = 0; row < end; row++, at += stride + 1) {
        const above = row > 0 ? data.subarray((row - 1) * stride, row * stride) : blank;
        filterRow(data.subarray(row * stride, (row + 1) * stride), above, channels, band, at);
      }
      controller.enqueue(band);
      if (row === height) controller.close();
    },
  });
}

/**
 * Write a row to `band` behind its filter's number, each sample as its distance from the
 * Paeth predictor: of the samples left (`a`), above (`b`), and above left (`c`), the one
 * nearest `a + b - c`.
 */
function filterRow(
  line: Uint8Array,
  above: Uint8Array,
  channels: number,
  band: Uint8Array,
  start: number,
): void {
  band[start] = PAETH;
  for (let i = 0; i < line.length; i++) {
    const a = i < channels ? 0 : (line[i - channels] as number);
    const b = above[i] as number;
    const c = i < channels ? 0 : (above[i - channels] as number);
    const fromA = Math.abs(b - c);
    const fromB = Math.abs(a - c);
    const fromC = Math.abs(a + b - 2 * c);
    let guess = c;
    if (fromA <= fromB && fromA <= fromC) guess = a;
    else if (fromB <= fromC) guess = b;
    band[start + 1 + i] = (line[i] as number) - guess;
  }
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(body.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  out.set(
    Array.from(type, (char) => char.charCodeAt(0)),
    4,
  );
  out.set(body, 8);
  view.setUint32(body.length + 8, crc32(out.subarray(4, body.length + 8)));
  return out;
}

/** The checksum's step for each byte. */
const CRC_STEPS = Uint32Array.from({ length: 256 }, (_, byte) => {
  let step = byte;
  for (let bit = 0; bit < 8; bit++) step = step & 1 ? 0xedb88320 ^ (step >>> 1) : step >>> 1;
  return step;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_STEPS[(crc ^ byte) & 255] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
