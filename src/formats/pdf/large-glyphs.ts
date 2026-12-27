/**
 * @fileoverview Large glyphs set beside text: a paragraph's initial dropped over its first
 * lines, and the ornament a publisher sets before its headings. Either is tall enough to
 * share a row with every line beside it, so both are settled before rows are built.
 * @module src/formats/pdf/large-glyphs
 */
import type { Page, Run } from './load.js';

/** Dropped initials a page can hold; one with more large letters is set in them, as a poster is. */
const MOST_INITIALS = 20;

/** Squares, circles and triangles: ACS sets a 32 pt `■` before each section's 10.5 pt heading. */
const ORNAMENT = /^[\u25A0-\u25FF]+$/;

/**
 * A dropped initial's word and the initial set back before it, at the word's size, or
 * undefined for a letter that is none. Text in the body's size starts within half its size
 * after an initial, on the initial's own baseline and on one or more lines above that. In
 * 43 of 300 papers that open so, all the lines stand equally far from the letter, except
 * where it is a word of its own (`A repetitive…`) and the first line stands a space farther.
 */
function reset(initial: Run, runs: Run[], bodySize: number): Run | undefined {
  const right = initial.x + initial.width;
  const beside = runs.filter(
    (run) =>
      Math.abs(run.size - bodySize) <= 0.6 &&
      run.x >= right - 1 &&
      run.x <= right + 0.5 * bodySize &&
      run.y >= initial.y - 0.5 &&
      run.y <= initial.y + 0.8 * initial.size,
  );
  const last = beside.find((run) => Math.abs(run.y - initial.y) <= 0.5);
  if (!last) return;
  let word = last;
  for (const run of beside) if (run.y > word.y) word = run;
  if (word.y - last.y < 0.9 * bodySize) return;
  const apart = word.x - last.x > 0.2 * bodySize;
  const width = 0.6 * word.size;
  return {
    ...word,
    text: initial.text.trim(),
    width,
    x: word.x - width - (apart ? 0.3 * word.size : 0),
  };
}

/** The pages with dropped initials set back before their words and heading ornaments left out. */
export function settleLargeGlyphs(pages: Page[], bodySize: number): Page[] {
  return pages.map((page) => {
    const isInitial = (run: Run) => run.size >= 2 * bodySize && /^\s*\p{Lu}\s*$/u.test(run.text);
    const isOrnament = (run: Run) => run.size >= 1.5 * bodySize && ORNAMENT.test(run.text.trim());
    const initials = page.runs.filter(isInitial);
    const set = new Map<Run, Run>();
    if (initials.length <= MOST_INITIALS) {
      for (const initial of initials) {
        const back = reset(initial, page.runs, bodySize);
        if (back) set.set(initial, back);
      }
    }
    if (set.size === 0 && !page.runs.some(isOrnament)) return page;
    return {
      ...page,
      runs: page.runs.filter((run) => !isOrnament(run)).map((run) => set.get(run) ?? run),
    };
  });
}
