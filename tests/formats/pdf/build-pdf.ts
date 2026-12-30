/**
 * @fileoverview A minimal PDF writer for tests: pages of text set at given positions in
 * the standard Helvetica faces, clipped or turned where a test asks, and of images, with
 * an exact cross-reference table, so a test controls the layout the parser sees. A page can
 * share an earlier page's content stream.
 * @module tests/formats/pdf/build-pdf
 */

/** One run of text, positioned by its baseline's left end in PDF points. */
export interface TextSpec {
  /** Show the run only inside this box, `[left, bottom, right, top]`. */
  clip?: [number, number, number, number];
  /** `hanging` is a math extension font: its glyphs reach three ems below their origin. */
  font?: 'bold' | 'hanging' | 'italic' | 'regular';
  size?: number;
  text: string;
  /** Degrees the run is turned counterclockwise about its position. */
  turn?: 0 | 90 | 180 | 270;
  x: number;
  y: number;
}

/** An image XObject: its samples as the PDF stores them, row by row from the top. */
export interface ImageSpec {
  /** Bits per sample. Defaults to 8. */
  bits?: number;
  /** Defaults to `/DeviceRGB`. */
  colorSpace?: string;
  data: ArrayLike<number>;
  /** More dictionary entries, as written: `/Decode [1 0]`. */
  entries?: string;
  height: number;
  /** The grey image that says how opaque each pixel is. */
  softMask?: ImageSpec;
  width: number;
}

/** A page with more on it than text. */
export interface PageSpec {
  /** Content stream operators, run before the text. `/Name Do` paints an image or a form. */
  draw: string;
  text?: TextSpec[];
}

export interface PdfSpec {
  /** More catalog entries, as written. */
  catalog?: string;
  /** Where the page's box starts, all that is on the page moved with it. Defaults to `[0, 0]`. */
  corner?: [number, number];
  height?: number;
  /** The document's images by the name every page paints them under. */
  images?: Record<string, ImageSpec>;
  /** Entries for the document Info dictionary (`Title`, `Author`). */
  info?: Record<string, string>;
  /** Further objects' bodies, as written; the first is object 6. */
  objects?: string[];
  /** What each page holds, or the index of an earlier page whose content stream it points at. */
  pages: (TextSpec[] | PageSpec | number)[];
  /** More entries for every page's resources, as written: `/ExtGState << /G 6 0 R >>`. */
  resources?: string;
  /** Degrees clockwise the file asks a viewer to turn every page (`/Rotate`). */
  rotate?: 0 | 90 | 180 | 270;
  width?: number;
}

const FONT_RESOURCE = { bold: 'F2', hanging: 'F4', italic: 'F3', regular: 'F1' } as const;

const HANGING_FONT = `<< /Type /Font /Subtype /Type1 /BaseFont /CMEX10 /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 126 /Widths [${Array(95).fill(500).join(' ')}] /FontDescriptor << /Type /FontDescriptor /FontName /CMEX10 /Flags 4 /FontBBox [0 -2959 1387 50] /ItalicAngle 0 /Ascent 50 /Descent -2959 /CapHeight 50 /StemV 50 >> >>`;

/** The first two numbers of a text matrix turned by each angle; the other two are `-b a`. */
const TURNS = { 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] } as const;

/** The operators that show one run. */
function show({ clip, font = 'regular', size = 10, text, turn = 0, x, y }: TextSpec): string {
  const [a, b] = TURNS[turn];
  const run = `BT /${FONT_RESOURCE[font]} ${size} Tf ${a} ${b} ${0 - b} ${a} ${x} ${y} Tm ${literal(text)} Tj ET`;
  if (!clip) return run;
  const [left, bottom, right, top] = clip;
  return `q ${left} ${bottom} ${right - left} ${top - bottom} re W n ${run} Q`;
}

/** Codes in WinAnsiEncoding of the curly quotation marks and the em dash, written as octal escapes. */
const WIN_ANSI: Record<string, string> = {
  '‘': '221',
  '’': '222',
  '“': '223',
  '”': '224',
  '—': '227',
};

function literal(text: string): string {
  return `(${text.replace(/[\\()‘’“”—]/g, (char) => `\\${WIN_ANSI[char] ?? char}`)})`;
}

/** A stream object's body. */
export function stream(content: string, entries = ''): string {
  return `<< ${entries} /Length ${content.length} >>\nstream\n${content}\nendstream`;
}

/** Add an image, and its soft mask before it, to the objects. Returns its object number. */
function addImage(bodies: string[], image: ImageSpec): number {
  const {
    bits = 8,
    colorSpace = '/DeviceRGB',
    data,
    entries = '',
    height,
    softMask,
    width,
  } = image;
  const mask = softMask && addImage(bodies, { colorSpace: '/DeviceGray', ...softMask });
  // Hex keeps the file ASCII, so an offset in the text is an offset in the bytes.
  const hex = Array.from(data, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return bodies.push(
    stream(
      `${hex}>`,
      `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${colorSpace} /BitsPerComponent ${bits} /Filter /ASCIIHexDecode ${mask ? `/SMask ${mask} 0 R` : ''} ${entries}`,
    ),
  );
}

/** Build the PDF. Text must be ASCII, a curly quotation mark, or an em dash. */
export function buildPdf({
  catalog = '',
  corner: [left, bottom] = [0, 0],
  height = 792,
  images = {},
  info,
  objects = [],
  pages,
  resources = '',
  rotate = 0,
  width = 612,
}: PdfSpec): Uint8Array {
  const bodies: string[] = [
    `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>',
    ...objects,
  ];
  const painted = Object.entries(images).map(
    ([name, image]) => `/${name} ${addImage(bodies, image)} 0 R`,
  );
  const xObjects = painted.length > 0 ? `/XObject << ${painted.join(' ')} >>` : '';
  const pageIds: number[] = [];
  const contentIds: number[] = [];
  for (const page of pages) {
    const pageId = bodies.push('');
    let contentId: number | undefined;
    if (typeof page === 'number') {
      contentId = contentIds[page];
      if (contentId === undefined) throw new Error(`Page ${page} is not an earlier page`);
    } else {
      const { draw, text = [] } = Array.isArray(page) ? { draw: '', text: page } : page;
      const move = left || bottom ? `1 0 0 1 ${left} ${bottom} cm` : '';
      contentId = bodies.push(stream([move, draw, ...text.map(show)].filter(Boolean).join('\n')));
    }
    bodies[pageId - 1] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [${left} ${bottom} ${left + width} ${bottom + height}] /Rotate ${rotate} /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 ${HANGING_FONT} >> ${xObjects} ${resources} >> /Contents ${contentId} 0 R >>`;
    pageIds.push(pageId);
    contentIds.push(contentId);
  }
  bodies[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  const infoId = info
    ? bodies.push(
        `<< ${Object.entries(info)
          .map(([key, value]) => `/${key} ${literal(value)}`)
          .join(' ')} >>`,
      )
    : undefined;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const [i, body] of bodies.entries()) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R${infoId ? ` /Info ${infoId} 0 R` : ''} >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

/** Lines of body text starting at `y`, one every `leading` points. */
export function paragraph(
  lines: string[],
  {
    leading = 12,
    size = 10,
    x = 72,
    y,
  }: { leading?: number; size?: number; x?: number; y: number },
): TextSpec[] {
  return lines.map((text, i) => ({ size, text, x, y: y - i * leading }));
}
