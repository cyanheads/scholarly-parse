/**
 * @fileoverview Markdown with its images → text and pictures in reading order, for a
 * reader that sees a picture only when it is sent the picture: a model given a link sees an
 * address. The caller loads each image, so nothing here fetches; this finds the images,
 * checks that what was loaded is a picture, and puts each one where it belongs.
 * @module src/render/images
 */
import { markdownLines } from './lines.js';
import { type LinkSpan, readInline } from './read-inline.js';
import { stripInline } from './text.js';

/** An image the Markdown links to. */
export interface MarkdownImage {
  /**
   * Its label as plain text: `Figure 1`, `Figure 2 (1 of 3)`, `formula` for a formula published as
   * an image, or `image` for a picture set in a line of text.
   */
  alt: string;
  url: string;
}

/** A run of the Markdown, as written. */
export interface TextPart {
  text: string;
  type: 'text';
}

/** A picture. `type`, `data`, and `mimeType` are the fields of an MCP image content block. */
export interface ImagePart extends MarkdownImage {
  /** The image file, base64. */
  data: string;
  mimeType: ImageMimeType;
  type: 'image';
}

export type ContentPart = ImagePart | TextPart;

/** The image types vision models read. */
export type ImageMimeType = 'image/gif' | 'image/jpeg' | 'image/png' | 'image/webp';

/**
 * Gets an image's file, or `undefined` to leave it a link. What may be fetched is decided
 * here: the address comes from the document, so check its host before requesting it.
 */
export type ImageLoader = (
  image: MarkdownImage,
) => Promise<Uint8Array | undefined> | Uint8Array | undefined;

/** The part of the Markdown to return, in characters. */
export interface MarkdownWindow {
  limit?: number;
  offset?: number;
}

/** How many images load at once. */
const LOADS_AT_ONCE = 4;

/**
 * Split Markdown this package rendered into text and pictures, each picture right after the
 * link that names it. The text parts joined are the Markdown unchanged, links included.
 *
 * An image stays only a link when the loader returns nothing for it, or a file that is not
 * a PNG, JPEG, GIF, or WebP by its opening bytes. An address linked more than once is
 * loaded once per call and its picture shown at the first link the window holds. Loads start
 * in reading order, a few at a time; if one throws, no more start and this rejects with its
 * error. An image inside a link's text, a formula's or a symbol's, is not loaded: a picture
 * there would cut the link in two.
 *
 * To page a long document, pass the whole Markdown and a `window` of it, not a slice: a
 * slice can start inside a code block or cut a link in two. An image belongs to the window
 * its link ends in, so consecutive windows hold each one exactly once.
 */
export async function inlineImages(
  markdown: string,
  loadImage: ImageLoader,
  { limit = Number.POSITIVE_INFINITY, offset = 0 }: MarkdownWindow = {},
): Promise<ContentPart[]> {
  const stop = Math.min(offset + limit, markdown.length);
  const images = findImages(markdown).filter(({ end }) => end > offset && end <= stop);
  const pictures = await loadPictures(images, loadImage);

  const parts: ContentPart[] = [];
  let at = offset;
  for (const { end, image } of images) {
    const picture = pictures.get(image.url);
    if (!picture) continue;
    pictures.delete(image.url);
    parts.push({ text: markdown.slice(at, end), type: 'text' }, picture);
    at = end;
  }
  if (at < stop) parts.push({ text: markdown.slice(at, stop), type: 'text' });
  return parts;
}

/** An image and where its link ends in the Markdown. */
interface PlacedImage {
  end: number;
  image: MarkdownImage;
}

/** Every image in the Markdown, in order. Code and math hold none, and an escaped `!` opens none. */
function findImages(markdown: string): PlacedImage[] {
  const found: PlacedImage[] = [];
  for (const { kind, rest, start } of markdownLines(markdown)) {
    if (kind !== 'text' || !rest.includes('![')) continue;
    for (const span of readInline(rest).images)
      found.push({ end: start + span.end, image: imageAt(rest, span) });
  }
  return found;
}

/** The image whose link is at `span`: its label's plain text, and its address with the escapes a destination needs removed. */
function imageAt(markdown: string, { close, end, start }: LinkSpan): MarkdownImage {
  return {
    alt: stripInline(markdown.slice(start + 1, close)),
    url: markdown.slice(close + 2, end - 1).replace(/\\([!-/:-@[-`{-~])/g, '$1'),
  };
}

/** The picture at each address, for those that load as one. */
async function loadPictures(
  images: readonly PlacedImage[],
  loadImage: ImageLoader,
): Promise<Map<string, ImagePart>> {
  const wanted = new Map<string, MarkdownImage>();
  for (const { image } of images) if (!wanted.has(image.url)) wanted.set(image.url, image);

  const queue = [...wanted.values()];
  const pictures = new Map<string, ImagePart>();
  let next = 0;
  const load = async () => {
    for (let image = queue[next++]; image; image = queue[next++]) {
      try {
        const bytes = await loadImage(image);
        if (!bytes) continue;
        const mimeType = imageMimeType(bytes);
        if (mimeType)
          pictures.set(image.url, { ...image, data: toBase64(bytes), mimeType, type: 'image' });
      } catch (error) {
        next = queue.length;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: LOADS_AT_ONCE }, load));
  return pictures;
}

/** The type of an image file by its opening bytes, not by what a server called it: a challenge page is none. */
function imageMimeType(bytes: Uint8Array): ImageMimeType | undefined {
  const opening = String.fromCharCode(...bytes.subarray(0, 12));
  if (opening.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (opening.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (/^GIF8[79]a/.test(opening)) return 'image/gif';
  if (opening.startsWith('RIFF') && opening.endsWith('WEBP')) return 'image/webp';
  return undefined;
}

/** Bytes encoded at a time: a multiple of three, so only the last piece is padded. */
const BASE64_CHUNK = 24_576;

function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let at = 0; at < bytes.length; at += BASE64_CHUNK)
    out += btoa(String.fromCharCode(...bytes.subarray(at, at + BASE64_CHUNK)));
  return out;
}
