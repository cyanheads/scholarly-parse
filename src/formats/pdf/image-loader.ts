/**
 * @fileoverview `pdfImageLoader`: the pictures `parsePdf` addresses inside a file, read back
 * from the file's bytes as PNG for `inlineImages`.
 * @module src/formats/pdf/image-loader
 */
import { MissingPeerError } from '../../model/result.js';
import type { ImageLoader } from '../../render/images.js';
import { loadUnpdf, openPdf, type PdfjsDocument, type PdfjsPage, readOperators } from './load.js';
import { addressedImage, type PagePicture, pagePictures, paintedImages } from './page-images.js';
import { type DecodedImage, type ImageKinds, picturePixels } from './picture-pixels.js';
import { encodePng } from './png.js';

/** The file, opened for one page. */
interface OpenPage {
  document: PdfjsDocument;
  number: number;
  /** The page's pictures, none when it can't be read. */
  pictures: PagePicture[];
  proxy?: PdfjsPage;
}

/**
 * A loader for `inlineImages` that gives each figure of a PDF its picture, as PNG. `bytes` is
 * the file that was parsed with a `baseUrl`; the loader reads the page and image an address
 * names after its `#`, and doesn't compare the part before it.
 *
 * A picture comes as the page shows it: in one piece where the file stores it in strips or
 * tiles, cut to the part shown, and on white where it is transparent. An address that names
 * no picture of the file loads as `undefined`, and so does a picture that can't be decoded
 * whole, one over 40 million pixels, and every picture of a file that can't be opened.
 *
 * Reading a page decodes all its images, so loads run one at a time, and those asked for
 * together share the reading of a page. The file is closed once none is waiting: between
 * loads the loader holds only `bytes`, which must not change while it is in use.
 *
 * Requires the optional `unpdf` peer. JPEG 2000, JBIG2, and CCITT fax pictures need unpdf
 * 2.1 or later.
 */
export function pdfImageLoader(bytes: Uint8Array): ImageLoader {
  let open: OpenPage | undefined;
  let unreadable = false;
  let waiting = 0;
  let last: Promise<unknown> = Promise.resolve();

  const close = async () => {
    const closing = open;
    open = undefined;
    // A document that is only dropped stays in memory: pdf.js keeps hold of it until this.
    await closing?.document.loadingTask.destroy();
  };
  const load = async ({ number, page }: { number: number; page: number }) => {
    try {
      if (open?.number !== page) {
        await close();
        const document = unreadable ? undefined : await openFile(bytes);
        unreadable = !document;
        if (!document) return;
        open = { document, number: page, pictures: [] };
        await readPictures(open);
      }
      return await pictureOf(open, number);
    } finally {
      if (--waiting === 0) await close();
    }
  };

  return ({ url }) => {
    const address = addressedImage(url);
    if (!address) return;
    waiting++;
    const loaded = last.then(() => load(address));
    // The next load waits for this one, and takes neither its picture nor its error.
    last = loaded.then(
      () => {},
      () => {},
    );
    return loaded;
  };
}

/** Open the file so that images come as pixels, or undefined when pdf.js can't. */
async function openFile(bytes: Uint8Array): Promise<PdfjsDocument | undefined> {
  // unpdf before 2.1 has no decoders to register.
  (await loadUnpdf()).registerImageDecoders?.();
  try {
    return await openPdf(bytes, {
      isImageDecoderSupported: false,
      isOffscreenCanvasSupported: false,
    });
  } catch (error) {
    if (error instanceof MissingPeerError) throw error;
    return;
  }
}

/** Find the pictures of the page the file was opened for. */
async function readPictures(open: OpenPage): Promise<void> {
  try {
    const page = await open.document.getPage(open.number);
    const { box, list, ops } = await readOperators(page);
    open.proxy = page;
    open.pictures = pagePictures(paintedImages(list, ops, box).images);
  } catch {
    // No such page, or one pdf.js can't read: it has no pictures.
  }
}

async function pictureOf(
  { pictures, proxy }: OpenPage,
  number: number,
): Promise<Uint8Array | undefined> {
  const picture = pictures.find(({ pieces }) => pieces.some((piece) => piece.number === number));
  if (!picture || !proxy) return;
  const { ImageKind } = await (await loadUnpdf()).getResolvedPDFJS();
  const images = new Map<string, DecodedImage | null>();
  for (const { objectId } of picture.pieces)
    if (!images.has(objectId)) images.set(objectId, await decodedImage(proxy, objectId));
  const pixels = picturePixels(
    picture,
    ({ objectId }) => images.get(objectId),
    ImageKind as ImageKinds,
  );
  return pixels && encodePng(pixels);
}

/** An image's pixels once pdf.js has decoded it, or null when it couldn't. */
function decodedImage(page: PdfjsPage, objectId: string): Promise<DecodedImage | null> {
  // An image several pages use is kept with the document, under a name that says so.
  const objects = objectId.startsWith('g_') ? page.commonObjs : page.objs;
  return new Promise((resolve) => objects.get(objectId, resolve));
}
