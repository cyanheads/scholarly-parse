/**
 * @fileoverview The type a document's text is set in, which every other line is read
 * against: a heading is larger or bolder than the text, a caption or a footnote smaller.
 * @module src/formats/pdf/body-type
 */
import { respaced } from './letter-spacing.js';
import type { Page, Run } from './load.js';
import { bareTitle, REFERENCES_HEADING } from './section-names.js';

/** Round to half a point, the precision font sizes are compared at. */
export function half(size: number): number {
  return Math.round(size * 2) / 2;
}

/**
 * Whether a run is set in the size it reports. pdf.js gives a run the size and position of
 * its first glyph, so a run of 15 or more characters advancing under 0.27 em a character
 * (9 pt text after a raised `®`, reported at the `®`'s 16 pt, advances 0.23) was set
 * smaller than it says. Every other run that long in the corpus's PDFs advances 0.33 em a
 * character or more, and a condensed bold heading can advance 0.28.
 */
export function sized(run: Run): boolean {
  const holds = (chars: number) => chars < 15 || run.width >= 0.27 * run.size * chars;
  // A string has no more characters than UTF-16 units: count them only when the units fail.
  return holds(run.text.length) || holds([...run.text].length);
}

/** The size that the most text is set in, by length, the first met of equals; undefined for none. */
function commonestSize(
  items: readonly { size: number; text: string }[],
  sizeOf: (size: number) => number,
): number | undefined {
  const weight = new Map<number, number>();
  for (const { size, text } of items)
    weight.set(sizeOf(size), (weight.get(sizeOf(size)) ?? 0) + text.length);
  return [...weight].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** The size carrying the most characters, among the runs set in the size they report when any is. */
export function dominantSize(all: Run[]): number {
  return commonestSize(all.some(sized) ? all.filter(sized) : all, half) ?? 10;
}

/** The size carrying the most characters across `lines`, whose sizes are already rounded. */
export function linesSize(lines: readonly { size: number; text: string }[]): number {
  return commonestSize(lines, (size) => size) ?? 0;
}

/** Whether a run is a reference list's heading. */
function headsReferences(run: Run): boolean {
  const text = run.text.trim();
  return REFERENCES_HEADING.test(bareTitle(respaced(text) ?? text));
}

/**
 * The size a document's text is set in: the one carrying the most characters on the pages
 * before its reference list. A long list set smaller, and what follows it (a supplement set
 * as a manuscript), can hold more characters than the text. A line so named with less than
 * a quarter of the document before it heads something else, such as a table's column.
 */
export function textSize(pages: Page[]): number {
  const runs = pages.flatMap((page) => page.runs);
  const quarter = runs.reduce((sum, run) => sum + run.text.length, 0) / 4;
  let before = 0;
  for (const [index, page] of pages.entries()) {
    if (before >= quarter && page.runs.some(headsReferences))
      return dominantSize(pages.slice(0, index).flatMap((earlier) => earlier.runs));
    before += page.runs.reduce((sum, run) => sum + run.text.length, 0);
  }
  return dominantSize(runs);
}

/**
 * The pages with `bold` read beside the text's own weight: taken off every run when most of
 * the text at the body size is bold, where it marks nothing. Of 330 PDFs measured, 328 set
 * at most 14.3% of that text in bold and the other two 89.3% and 100%, so half, the point
 * where bold becomes the text's own weight, lies far from both.
 */
export function boldBesideText(pages: Page[], bodySize: number): Page[] {
  let bold = 0;
  let all = 0;
  for (const page of pages) {
    for (const run of page.runs) {
      if (Math.abs(run.size - bodySize) > 0.3) continue;
      all += run.text.length;
      if (run.bold) bold += run.text.length;
    }
  }
  if (bold <= all / 2) return pages;
  return pages.map((page) => ({
    ...page,
    runs: page.runs.map((run) => (run.bold ? { ...run, bold: false } : run)),
  }));
}
