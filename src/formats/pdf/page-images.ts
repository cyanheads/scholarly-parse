/**
 * @fileoverview The pictures a page paints: its image XObjects in paint order with the part
 * of the page each one shows on, the pieces of a picture cut into strips or tiles put
 * together, and where the page's paths draw. The parser matches these with captions and the
 * image loader finds an address's picture among them, so both count alike.
 * @module src/formats/pdf/page-images
 */
import {
  type Box,
  type Matrix,
  mapBox,
  type OperatorList,
  overlap,
  pathBounds,
  type StateOps,
  squared,
  type Visit,
  walkOperators,
} from './operators.js';
import { type CellBudget, PaintedCells } from './painted-cells.js';
import type { Placement } from './turn.js';

/**
 * The most pixels an image may hold. pdf.js drops a larger one before decoding it and leaves
 * no trace of it in the operator list, so whoever counts images must open the file with the
 * same bound: it is part of what an image's number means.
 */
export const MAX_IMAGE_PIXELS = 40_000_000;

/** The pdf.js operator codes this module reads. */
interface ImageOps extends StateOps {
  beginAnnotation: number;
  beginMarkedContent: number;
  beginMarkedContentProps: number;
  endAnnotation: number;
  endGroup: number;
  endMarkedContent: number;
  endPath: number;
  paintImageMaskXObject: number;
  paintImageXObject: number;
  paintInlineImageXObject: number;
  shadingFill: number;
}

/** An image XObject a page paints, upright or turned by quarters. */
export interface PaintedImage {
  /** Its height in pixels, as the PDF declares it. */
  height: number;
  /** Maps the unit square, which an image is painted into with its top edge at y = 1, to the page. */
  matrix: Matrix;
  /**
   * Its place among the image XObjects the page paints, from 1. Image masks and small inline
   * images are not counted: pdf.js names those only once it has decoded them, so whether they
   * appear depends on the decoders an application registered.
   */
  number: number;
  /** pdf.js's name for the image's pixels. */
  objectId: string;
  /** The part of the page it shows on, its clip applied. */
  visible: Box;
  width: number;
}

/** A picture on a page: an image, or the pieces of one cut into strips or tiles. */
export interface PagePicture {
  /** The part of the page it shows on. */
  box: Box;
  /** In paint order; the first one's number is the picture's. */
  pieces: [PaintedImage, ...PaintedImage[]];
}

/** The images on a page. */
interface PaintedImages {
  /** Those that can be read back as the page shows them, in paint order. */
  images: PaintedImage[];
  /** Where others show. */
  unread: Box[];
}

/** What is kept of a page to match its pictures with captions. */
export interface PageGraphics {
  /** The page's height. */
  height: number;
  /** Where its paths and shadings paint. */
  painted: PaintedCells;
  /** The pictures large enough to be a figure's. */
  pictures: { box: Box; number: number }[];
  /** Where images show that can't be read back as the page shows them. */
  unread: Box[];
}

/** A picture smaller than this either way, in points, is an icon, a legend's key, or a logo. */
const MIN_SIDE = 24;

/** On a page with more pictures than this no caption's own can be told. */
const MAX_PAGE_PICTURES = 200;

/** On a page with more images than this that can't be read back, none of its pictures is used. */
const MAX_UNREAD = 1000;

/**
 * What to keep of a page: nothing where no caption could be given one of its pictures, or
 * where its grid is more than the document's `budget` has left, which what is kept draws on.
 */
export function pageGraphics(
  list: OperatorList,
  ops: ImageOps,
  placed: Placement,
  budget: CellBudget,
): PageGraphics | undefined {
  // Paths matter only beside a picture, and most pages paint none.
  if (!list.fnArray.includes(ops.paintImageXObject)) return;
  const painted = new PaintedCells(placed);
  const { images, unread } = paintedImages(list, ops, placed, painted);
  const pictures = pagePictures(images)
    .filter(({ box }) => Math.min(box.right - box.left, box.top - box.bottom) >= MIN_SIDE)
    .map(({ box, pieces: [{ number }] }) => ({ box, number }));
  if (pictures.length === 0 || pictures.length > MAX_PAGE_PICTURES || unread.length > MAX_UNREAD)
    return;
  if (painted.size > budget.cells) return;
  budget.cells -= painted.size;
  return { height: placed.height, painted, pictures, unread };
}

/**
 * The images a page paints, and where its paths do, recorded in `painted`, all in the
 * coordinates the page is read in.
 *
 * An image is counted but not returned where it isn't part of the page (in a soft mask's own
 * drawing or an annotation, or clipped away) and where the page may not show it as it is:
 * then it is `unread`. That is an image in an optional layer, since whether the document
 * shows the layer is not looked up; one under a soft mask, a blend mode, transparency, or a
 * clip that is no rectangle, or in a group painted under one of the first three; and one
 * turned by anything but quarters. Image masks and small inline images are `unread` too.
 */
export function paintedImages(
  list: OperatorList,
  ops: ImageOps,
  placed: Placement,
  painted?: PaintedCells,
): PaintedImages {
  const page = { bottom: 0, left: 0, right: placed.width, top: placed.height };
  const images: PaintedImage[] = [];
  const unread: Box[] = [];
  let number = 0;
  let annotations = 0;
  /** The marked content open, of which layers count. */
  const layers = new Nesting();
  /** The groups open, of which those that draw a soft mask count. */
  const masks = new Nesting();
  const visit: Visit = (fn, args, state) => {
    const drawn = !masks.inside && annotations === 0;
    const paintsImage =
      fn === ops.paintImageXObject ||
      fn === ops.paintImageMaskXObject ||
      fn === ops.paintInlineImageXObject;
    if (fn === ops.constructPath) {
      if (!drawn || args[0] === ops.endPath) return;
      const bounds = pathBounds(args, state.ctm);
      if (bounds) painted?.add(overlap(bounds, state.clip));
    } else if (fn === ops.shadingFill) {
      if (drawn && state.clip) painted?.add(state.clip);
    } else if (paintsImage) {
      if (fn === ops.paintImageXObject) number++;
      if (!drawn) return;
      const visible = overlap(overlap(mapBox([0, 0, 1, 1], state.ctm), state.clip), page);
      // Asked this way round, a side that is not a number leaves the image out too.
      if (!(visible.right > visible.left && visible.top > visible.bottom)) return;
      const { alpha, blended, ctm, masked, shaped, veiled } = state;
      const asItIs = alpha === 1 && !blended && !masked && !shaped && !veiled && !layers.inside;
      if (fn === ops.paintImageXObject && asItIs && squared(ctm)) {
        const [objectId, width, height] = args as [string, number, number];
        images.push({ height, matrix: ctm, number, objectId, visible, width });
      } else unread.push(visible);
    } else if (fn === ops.beginAnnotation) annotations++;
    else if (fn === ops.endAnnotation) annotations--;
    else if (fn === ops.beginGroup) masks.open(!!(args[0] as { smask?: unknown }).smask);
    else if (fn === ops.endGroup) masks.close();
    else if (fn === ops.beginMarkedContent) layers.open(false);
    else if (fn === ops.beginMarkedContentProps) layers.open(args[0] === 'OC');
    else if (fn === ops.endMarkedContent) layers.close();
  };
  walkOperators(list, ops, visit, placed.matrix);
  return { images, unread };
}

/** Brackets that nest, of which only some count. */
class Nesting {
  #counted = 0;
  readonly #open: boolean[] = [];

  /** Whether one that counts is open. */
  get inside(): boolean {
    return this.#counted > 0;
  }

  open(counts: boolean): void {
    this.#open.push(counts);
    if (counts) this.#counted++;
  }

  close(): void {
    if (this.#open.pop()) this.#counted--;
  }
}

/** How an image is set on the page. */
interface Setting {
  /** Its columns run right to left, or, where it is turned, top to bottom. */
  flipX: boolean;
  /** Its rows run bottom to top, or, where it is turned, right to left. */
  flipY: boolean;
  /** Its rows run along the page's y axis. */
  turned: boolean;
  /** Pixels per point along the page's x axis. */
  x: number;
  /** Pixels per point along the page's y axis. */
  y: number;
}

/** How an image is turned and flipped, and its resolution on the page. */
export function settingOf({ height, matrix: [a, b, c, d], width }: PaintedImage): Setting {
  return Math.abs(b) > Math.abs(a)
    ? { flipX: b < 0, flipY: c > 0, turned: true, x: height / Math.abs(c), y: width / Math.abs(b) }
    : {
        flipX: a < 0,
        flipY: d < 0,
        turned: false,
        x: width / Math.abs(a),
        y: height / Math.abs(d),
      };
}

/** How far apart, in points, two pieces of one picture may be set. */
const SEAM = 0.75;

/** The share of the box around them that a picture's pieces fill, seams aside. */
const FILLED = 0.97;

/**
 * A page's pictures. Images painted one after another, at one resolution and turned alike,
 * each touching the ones before it, are one picture when together they fill a rectangle: a
 * picture some tools cut into strips or tiles to print.
 */
export function pagePictures(images: PaintedImage[]): PagePicture[] {
  const pictures: PagePicture[] = [];
  for (let at = 0; at < images.length; ) {
    const first = images[at] as PaintedImage;
    let picture = { box: first.visible, count: 1 };
    let box = first.visible;
    let covered = areaOf(box);
    // A grid's next row fills the rectangle again within as many pieces as fill it so far, so
    // looking no further than that reads every page in time that grows with its images.
    for (let count = 1; count < 2 * picture.count + 8; count++) {
      const next = images[at + count];
      if (!next || !continues(next, first, box)) break;
      box = around(box, next.visible);
      covered += areaOf(next.visible);
      if (covered >= FILLED * areaOf(box)) picture = { box, count: count + 1 };
    }
    const pieces = images.slice(at, at + picture.count) as PagePicture['pieces'];
    pictures.push({ box: picture.box, pieces });
    at += picture.count;
  }
  return pictures;
}

/** Whether `next` goes on with a picture whose first piece is `first` and whose pieces so far lie in `box`. */
function continues(next: PaintedImage, first: PaintedImage, box: Box): boolean {
  const [one, other] = [settingOf(first), settingOf(next)];
  const { bottom, left, right, top } = next.visible;
  return (
    one.turned === other.turned &&
    one.flipX === other.flipX &&
    one.flipY === other.flipY &&
    alike(one.x, other.x, right - left) &&
    alike(one.y, other.y, top - bottom) &&
    left <= box.right + SEAM &&
    right >= box.left - SEAM &&
    bottom <= box.top + SEAM &&
    top >= box.bottom - SEAM
  );
}

/** Whether two resolutions put the pixels of a side `length` points long within one pixel of each other. */
function alike(one: number, other: number, length: number): boolean {
  return Math.abs(one - other) * length <= 1;
}

function areaOf({ bottom, left, right, top }: Box): number {
  return Math.max(0, right - left) * Math.max(0, top - bottom);
}

/** The box around two boxes. */
export function around(a: Box, b: Box): Box {
  return {
    bottom: Math.min(a.bottom, b.bottom),
    left: Math.min(a.left, b.left),
    right: Math.max(a.right, b.right),
    top: Math.max(a.top, b.top),
  };
}

/** Where a picture of a file is: `baseUrl`, any fragment of its own replaced, at the page and the image's number on it. */
export function imageAddress(baseUrl: string | undefined, page: number, number: number): string {
  return `${baseUrl?.replace(/#.*$/s, '') ?? ''}#page=${page}&image=${number}`;
}

/** The page and image number in an address {@link imageAddress} wrote, or undefined for any other. */
export function addressedImage(address: string): { number: number; page: number } | undefined {
  const [, fragment = '', ...more] = address.split('#', 3);
  const match = /^page=([1-9]\d{0,8})&image=([1-9]\d{0,8})$/.exec(fragment);
  return match && more.length === 0
    ? { number: Number(match[2]), page: Number(match[1]) }
    : undefined;
}
