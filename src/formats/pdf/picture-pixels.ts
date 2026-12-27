/**
 * @fileoverview A picture's pixels as its page shows them: its pieces put together, cut to
 * their clips, upright, with square pixels, on white.
 * @module src/formats/pdf/picture-pixels
 */
import type { Box } from './operators.js';
import { MAX_IMAGE_PIXELS, type PagePicture, type PaintedImage, settingOf } from './page-images.js';
import type { Raster } from './png.js';

/** An image as pdf.js decodes it, as far as it is read here. */
export interface DecodedImage {
  /** Row by row from the top. */
  data: Uint8Array | Uint8ClampedArray;
  height: number;
  /** One of pdf.js's `ImageKind`s. */
  kind: number;
  width: number;
}

/** pdf.js's `ImageKind`: what a decoded image's bytes are. */
export interface ImageKinds {
  /** A bit a pixel, set for white, each row padded to whole bytes. */
  GRAYSCALE_1BPP: number;
  RGB_24BPP: number;
  RGBA_32BPP: number;
}

/** How far the resolutions along the two axes may differ by the rounding of a picture's size alone. */
const ROUNDING = 0.02;

/** The most pixels painted for one picture, its pieces' overlaps counted each time. */
const MAX_PAINTED = 2 * MAX_IMAGE_PIXELS;

/** Where on the picture a piece shows, in the picture's pixels from its top left. */
interface Placed {
  bottom: number;
  image: DecodedImage;
  left: number;
  piece: PaintedImage;
  right: number;
  top: number;
}

/**
 * The pixels of `picture`, whose pieces' images `imageOf` gives, or undefined when it lacks
 * one, an image's data is short, or the picture is past the bounds on its size.
 */
export function picturePixels(
  { box, pieces }: PagePicture,
  imageOf: (piece: PaintedImage) => DecodedImage | null | undefined,
  kinds: ImageKinds,
): Raster | undefined {
  const images = pieces.map(imageOf);
  const [first] = images;
  if (!first || !images.every((image) => image && isWhole(image, kinds))) return;
  const scale = resolutionOf(pieces[0], first);
  const width = Math.max(1, Math.round((box.right - box.left) * scale.x));
  const height = Math.max(1, Math.round((box.top - box.bottom) * scale.y));
  if (!(width * height <= MAX_IMAGE_PIXELS)) return;

  const placed = pieces.map((piece, i): Placed => {
    const across = (x: number) => clamp(Math.round((x - box.left) * scale.x), width);
    const down = (y: number) => clamp(Math.round((box.top - y) * scale.y), height);
    const { bottom, left, right, top } = piece.visible;
    // Pieces that touch share an edge, so rounding it leaves no seam between them.
    return {
      bottom: down(bottom),
      image: images[i] as DecodedImage,
      left: across(left),
      piece,
      right: across(right),
      top: down(top),
    };
  });
  const painted = placed.reduce(
    (sum, { bottom, left, right, top }) => sum + (right - left) * (bottom - top),
    0,
  );
  if (painted > MAX_PAINTED) return;
  const raster = { data: new Uint8Array(width * height * 3).fill(255), height, width };
  for (const piece of placed) paint(raster, piece, box, scale, kinds);
  return raster;
}

/** Whether an image's data holds all its pixels: a file cut short leaves some out. */
function isWhole({ data, height, kind, width }: DecodedImage, kinds: ImageKinds): boolean {
  if (!data) return false;
  if (kind === kinds.GRAYSCALE_1BPP) return data.length >= Math.ceil(width / 8) * height;
  return data.length >= width * height * (kind === kinds.RGBA_32BPP ? 4 : 3);
}

/** Pixels per point along each axis: the image's own, or the finer one for both where the page stretches it. */
function resolutionOf(piece: PaintedImage, { height, width }: DecodedImage) {
  // The decoded size: pdf.js scales an image up to a soft mask finer than it.
  const { x, y } = settingOf({ ...piece, height, width });
  return Math.abs(x - y) <= ROUNDING * Math.max(x, y)
    ? { x, y }
    : { x: Math.max(x, y), y: Math.max(x, y) };
}

function clamp(value: number, most: number): number {
  return Math.min(most, Math.max(0, value));
}

/** Paint a piece where it shows, each pixel the one of its image under that pixel's middle. */
function paint(
  { data, width }: Raster,
  { bottom, image, left, piece, right, top }: Placed,
  box: Box,
  scale: { x: number; y: number },
  kinds: ImageKinds,
): void {
  const [a, b, c, d, e, f] = piece.matrix;
  const { turned } = settingOf(piece);
  const bits = image.kind === kinds.GRAYSCALE_1BPP;
  const stride = bits ? 8 * Math.ceil(image.width / 8) : image.width;
  const column = (u: number) => clamp(Math.floor(u * image.width), image.width - 1);
  const row = (v: number) => clamp(Math.floor((1 - v) * image.height), image.height - 1) * stride;
  // An image turned by quarters or not, one coordinate on the page sets its column and the
  // other its row, so the pixel's index is a sum of one part for each.
  const acrossPart = Float64Array.from({ length: right - left }, (_, i) => {
    const x = box.left + (left + i + 0.5) / scale.x - e;
    return turned ? row(x / c) : column(x / a);
  });
  const [first = 0] = acrossPart;
  const rgb = image.kind === kinds.RGB_24BPP;
  /** Each row is a run of the image's own bytes, as in any picture set upright at its size. */
  const copied = rgb && acrossPart.every((part, i) => part === first + i);
  for (let y = top; y < bottom; y++) {
    const up = box.top - (y + 0.5) / scale.y - f;
    const downPart = turned ? column(up / b) : row(up / d);
    let to = (y * width + left) * 3;
    if (copied) {
      const from = (downPart + first) * 3;
      data.set(image.data.subarray(from, from + acrossPart.length * 3), to);
      continue;
    }
    for (let i = 0; i < acrossPart.length; i++, to += 3) {
      const at = downPart + (acrossPart[i] as number);
      if (bits) {
        const white = (image.data[at >> 3] as number) & (0x80 >> (at & 7));
        data[to] = data[to + 1] = data[to + 2] = white ? 255 : 0;
        continue;
      }
      const from = at * (rgb ? 3 : 4);
      const alpha = rgb ? 1 : (image.data[from + 3] as number) / 255;
      for (let k = 0; k < 3; k++)
        data[to + k] = Math.round(
          alpha * (image.data[from + k] as number) + (1 - alpha) * (data[to + k] as number),
        );
    }
  }
}
