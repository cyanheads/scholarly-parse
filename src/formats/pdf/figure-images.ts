/**
 * @fileoverview Which of a PDF's pictures belong to which figure caption. A caption's pictures
 * stand on the side of it where the document sets its figures, with no other text between, and
 * make up the figure: one drawn as paths, with a photograph or a colour bar in it, has none,
 * and so has one whose lettering is text set over the picture, since a wrong or partial
 * picture under a caption is worse than no picture.
 * @module src/formats/pdf/figure-images
 */
import { largest, smallest } from '../../model/extremes.js';
import { quantile } from '../../model/lists.js';
import { captionLines } from './captions.js';
import { TABLE_LABEL } from './float-labels.js';
import type { Layout, Line } from './layout.js';
import { formulaOf, isCaptionStart, words } from './lines.js';
import type { Page } from './load.js';
import type { Box } from './operators.js';
import { around, imageAddress, type PageGraphics } from './page-images.js';

type Picture = PageGraphics['pictures'][number];

/** An extent across the page. */
interface Span {
  left: number;
  right: number;
}

/** Text no picture is matched past: a caption, a line of running text, a display equation. */
interface Barrier {
  box: Box;
  /** A table's label: what stands under it, down to a clear gap, is the table. */
  table: boolean;
}

interface Caption extends Barrier {
  /** Its first line. */
  line: Line;
  /** Where its pictures may stand: over its column, or anywhere across a page it is set wide on. */
  reach: Span;
}

type Side = 'above' | 'below' | 'beside';

interface Candidate {
  caption: Caption;
  side: Side;
}

/** A page's pictures and the text around them. */
interface Scene {
  barriers: Barrier[];
  /** Each picture's captions, at most one a side. */
  candidates: Candidate[][];
  graphics: PageGraphics;
  /** The page's height. */
  height: number;
  /** The pieces of the lettering that say more than which panel is which. */
  labels: Label[];
  /** Text that is no barrier: a figure's own, or a stray line. */
  lettering: Box[];
}

/** A piece of lettering, by the middle of where it is set. */
interface Label {
  chars: number;
  x: number;
  y: number;
}

/** The pictures standing by a caption, and how much else is drawn there. */
interface Figure {
  /** What is painted past the pictures' own extent, as a share of their area: other panels. */
  beyond: number;
  /** How many characters of text are set on the pictures, which come without them. */
  lettered: number;
  /** The caption's first line. */
  line: Line;
  /** What is painted between and close around the pictures, as a share of their area. */
  near: number;
  pictures: Picture[];
  /** An image shows in the figure that can't be read back, so its pictures are not all of it. */
  unread: boolean;
}

/** How far around the pictures, in points, their axis titles and labels are set. */
const LABEL_MARGIN = 24;

/** The most drawn between and close around a figure's pictures, as a share of their area. */
const MAX_NEAR = 0.5;

/** The most drawn past them, as a share of their area: more is a panel set as paths. */
const MAX_BEYOND = 0.2;

/**
 * The most characters set on a figure's pictures as text, the letters of its panels aside. In
 * the 300 papers of the PMC set 95% of the figures with pictures have none. Up to this many are
 * a scale bar or a sample's name on a photograph; past it, a legend's words or a flowchart's.
 */
const MAX_LETTERED = 10;

/** A panel's letter: `A`, `(b)`, `c.`. */
const PANEL_LETTER = /^[([]?[a-z][)\].:]?$/i;

/** The most pictures a figure is given as: more are the pieces of a mosaic, which say little one by one. */
const MAX_FIGURE_PICTURES = 12;

/**
 * The addresses of each figure's pictures, by its caption's first line: `baseUrl` with the
 * fragment `#page=5&image=1`. The limits were set on the 1,224 captions with pictures by them
 * in 314 PDFs: 87% have next to nothing else drawn there (under a tenth of the pictures' area
 * near them and a twentieth past them), and the limits pass 93%.
 */
export function figureAddresses(
  layout: Layout,
  pages: Page[],
  baseUrl: string | undefined,
): Map<Line, string[]> {
  return new Map(
    figuresOf(layout, pages)
      .filter(
        ({ beyond, lettered, near, pictures, unread }) =>
          !unread &&
          near <= MAX_NEAR &&
          beyond <= MAX_BEYOND &&
          lettered <= MAX_LETTERED &&
          pictures.length <= MAX_FIGURE_PICTURES,
      )
      .map(({ line, pictures }) => [
        line,
        pictures.map(({ number }) => imageAddress(baseUrl, line.page, number)),
      ]),
  );
}

/** The pictures standing by each figure caption that has any. */
function figuresOf(layout: Layout, pages: Page[]): Figure[] {
  const measure = bodyMeasure(layout);
  const lines = new Map<number, Line[]>(pages.map(({ number }) => [number, []]));
  for (const line of layout.lines) lines.get(line.page)?.push(line);
  const scenes = pages.flatMap(({ graphics, height, number }) =>
    graphics ? [sceneOf(graphics, height, lines.get(number) ?? [], layout, measure)] : [],
  );
  const usual = usualSide(scenes);
  return scenes.flatMap((scene) => {
    const { painted, pictures, unread } = scene.graphics;
    const owned = new Map<Caption, { pictures: Picture[]; side: Side }>();
    for (const [i, picture] of pictures.entries()) {
      const own = scene.candidates[i]?.find(({ side }) => side === usual || side === 'beside');
      if (!own) continue;
      const figure = owned.get(own.caption);
      if (figure) figure.pictures.push(picture);
      else owned.set(own.caption, { pictures: [picture], side: own.side });
    }
    return [...owned].map(([caption, { pictures, side }]) => {
      const boxes = pictures.map(({ box }) => box);
      const extent = boxes.reduce(around);
      const area = boxes.reduce((sum, box) => sum + painted.count(box), 0);
      const within = regionOf(extent, caption, side, scene);
      const { beyond, near } = painted.besides(boxes, {
        near: grown(extent, LABEL_MARGIN),
        within,
      });
      return {
        beyond: beyond / area,
        lettered: scene.labels
          .filter(({ x, y }) => boxes.some((box) => isIn(box, x, y)))
          .reduce((sum, { chars }) => sum + chars, 0),
        line: caption.line,
        near: near / area,
        pictures,
        unread: unread.some((box) => shared(box, within) > 1 && level(box, within) > 1),
      };
    });
  });
}

/** How wide the document sets a line of its running text. */
function bodyMeasure({ bodySize, lines }: Layout): number {
  const widths = lines
    .filter(
      ({ cells, size, text }) =>
        cells.length === 1 && Math.abs(size - bodySize) <= 0.6 && words(text) >= 5,
    )
    .map(({ right, x }) => right - x);
  return quantile(widths, 0.5) ?? 0;
}

/**
 * Sort a page's text into captions, other barriers, and lettering, which is recorded with
 * what else the page paints, and find each picture's captions.
 */
function sceneOf(
  graphics: PageGraphics,
  height: number,
  lines: Line[],
  layout: Layout,
  measure: number,
): Scene {
  const { pictures } = graphics;
  const gutter = gutterOf(lines);
  const captions: Caption[] = [];
  const barriers: Barrier[] = [];
  const lettering: Box[] = [];
  const labels: Label[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as Line;
    const box = boxOf(line);
    if (isCaptionStart(line)) {
      const own = captionLines(lines, i);
      const whole = own.map(boxOf).reduce(around);
      captions.push({
        box: whole,
        line,
        reach: reachOf(whole, line, gutter),
        table: TABLE_LABEL.test(line.text),
      });
      i += own.length - 1;
    } else if (TABLE_LABEL.test(line.text)) barriers.push({ box, table: true });
    else if (
      formulaOf(line) ||
      (line.size >= 0.85 * layout.bodySize &&
        line.cells.length === 1 &&
        words(line.text) >= 4 &&
        box.right - box.left >= 0.6 * measure &&
        !pictures.some((picture) => setOn(picture.box, box)))
    )
      barriers.push({ box, table: false });
    else {
      lettering.push(box);
      labels.push(...labelsOf(line));
      graphics.painted.add(box);
    }
  }
  barriers.push(...captions);
  const candidates = pictures.map(({ box }) => {
    const sided = (['above', 'below'] as const).flatMap(
      (side) => captionBy(side, box, captions, barriers) ?? [],
    );
    return sided.length > 0 ? sided : [captionBeside(box, captions)].flatMap((own) => own ?? []);
  });
  return { barriers, candidates, graphics, height, labels, lettering };
}

function labelsOf({ cells, size, y }: Line): Label[] {
  return cells.flatMap((runs) => {
    const said = runs
      .map(({ text }) => text)
      .join('')
      .replace(/\s/g, '');
    const [first, last] = [runs[0], runs.at(-1)];
    if (!first || !last || PANEL_LETTER.test(said)) return [];
    return { chars: said.length, x: (first.x + last.x + last.width) / 2, y: y + 0.3 * size };
  });
}

/** The middle of the gap between a page's two columns, or undefined on a page of one. */
function gutterOf(lines: Line[]): number | undefined {
  const right = lines.filter(({ column }) => column === 1).map(({ x }) => x);
  const left = lines.filter(({ column }) => column === 0).map((line) => line.right);
  return right.length > 0 && left.length > 0 ? (smallest(right) + largest(left)) / 2 : undefined;
}

function reachOf(box: Box, { column }: Line, gutter: number | undefined): Span {
  const page = { left: Number.NEGATIVE_INFINITY, right: Number.POSITIVE_INFINITY };
  if (gutter === undefined || column < 0 || (box.left < gutter - 6 && box.right > gutter + 6))
    return page;
  return column === 0 ? { ...page, right: gutter } : { ...page, left: gutter };
}

/**
 * The caption nearest a picture that stands `side` it, with no other text between them. Of
 * captions set level with each other, the one the picture stands over most.
 */
function captionBy(
  side: 'above' | 'below',
  picture: Box,
  captions: Caption[],
  barriers: Barrier[],
): Candidate | undefined {
  const gap = ({ box }: Caption) =>
    side === 'above' ? picture.bottom - box.top : box.bottom - picture.top;
  const near = captions.filter(
    (caption) =>
      gap(caption) > -10 &&
      (shared(caption.reach, picture) >= 0.5 * (picture.right - picture.left) ||
        shared(caption.box, picture) >= 0.3 * (caption.box.right - caption.box.left)),
  );
  const [first] = near;
  if (!first) return;
  const nearest = near.reduce((a, b) => (gap(b) < gap(a) ? b : a), first);
  const caption = near
    .filter(({ box }) => level(box, nearest.box) > 0)
    .reduce((a, b) => (shared(b.box, picture) > shared(a.box, picture) ? b : a), nearest);
  if (caption.table) return;
  const between: Box = {
    bottom: (side === 'above' ? caption.box.top : picture.top) - 1,
    left: Math.max(caption.reach.left, picture.left),
    right: Math.min(caption.reach.right, picture.right),
    top: (side === 'above' ? picture.bottom : caption.box.bottom) + 1,
  };
  const clear = barriers.every(
    (barrier) =>
      barrier === caption ||
      shared(barrier.box, between) <= 2 ||
      level(barrier.box, between) <= 1.5,
  );
  return clear ? { caption, side } : undefined;
}

/** The caption set beside a picture, level with it and close by. */
function captionBeside(picture: Box, captions: Caption[]): Candidate | undefined {
  const gap = ({ box }: Caption) => -shared(box, picture);
  const [first, ...rest] = captions.filter((caption) => {
    const height = Math.min(caption.box.top - caption.box.bottom, picture.top - picture.bottom);
    return gap(caption) >= -2 && gap(caption) < 40 && level(caption.box, picture) > 0.6 * height;
  });
  if (!first) return;
  const caption = rest.reduce((a, b) => (gap(b) < gap(a) ? b : a), first);
  return caption.table ? undefined : { caption, side: 'beside' };
}

/** The side of its captions a document sets its figures on, by the captions that have pictures on one side only. */
function usualSide(scenes: Scene[]): Side {
  const sides = new Map<Caption, Side>();
  for (const { candidates } of scenes)
    for (const [only, other] of candidates) if (only && !other) sides.set(only.caption, only.side);
  const count = (of: Side) => [...sides.values()].filter((side) => side === of).length;
  return count('below') > count('above') ? 'below' : 'above';
}

/** The part of the page a figure fills: from its caption past its pictures to the next text. */
function regionOf(
  extent: Box,
  caption: Caption,
  side: Side,
  { barriers, height, lettering }: Scene,
): Box {
  const across = side === 'beside' ? extent : around(extent, caption.box);
  const beyond = barriers.filter(({ box }) => shared(box, extent) > 2);
  // A running header or footer is no part of the figure.
  let top = 0.92 * height;
  let table = false;
  for (const { box, table: labels } of beyond)
    if (box.bottom >= extent.top - 3 && box.bottom < top) {
      top = box.bottom;
      table = labels;
    }
  if (table) top = clearAbove(extent, lettering);
  const bottom = largest([
    0.08 * height,
    ...beyond.filter(({ box }) => box.top <= extent.bottom + 3).map(({ box }) => box.top),
  ]);
  return {
    bottom: Math.min(extent.bottom, side === 'above' ? caption.box.top : bottom),
    left: across.left,
    right: across.right,
    top: Math.max(extent.top, side === 'below' ? caption.box.bottom : top),
  };
}

/** Where the lettering that goes on from the top of `extent` ends: at a gap of a line or so. */
function clearAbove(extent: Box, lettering: Box[]): number {
  let { top } = extent;
  const above = lettering
    .filter((line) => line.bottom >= extent.top - 3 && shared(line, extent) > 2)
    .sort((a, b) => a.bottom - b.bottom);
  for (const line of above) {
    if (line.bottom - top >= 12) break;
    top = Math.max(top, line.top);
  }
  return top;
}

function boxOf({ right, size, x, y }: Line): Box {
  return { bottom: y - 0.25 * size, left: x, right, top: y + 0.8 * size };
}

function grown({ bottom, left, right, top }: Box, by: number): Box {
  return { bottom: bottom - by, left: left - by, right: right + by, top: top + by };
}

/** How far across two spans overlap; negative where they are apart. */
function shared(a: Span, b: Span): number {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left);
}

/** How far up two boxes overlap; negative where they are apart. */
function level(a: Box, b: Box): number {
  return Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom);
}

function isIn({ bottom, left, right, top }: Box, x: number, y: number): boolean {
  return x > left && x < right && y > bottom && y < top;
}

/** Whether a line is set mostly on a picture. */
function setOn(picture: Box, line: Box): boolean {
  return level(picture, line) > 0 && shared(picture, line) > 0.5 * (line.right - line.left);
}
