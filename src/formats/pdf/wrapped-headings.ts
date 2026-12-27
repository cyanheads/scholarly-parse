/**
 * @fileoverview A heading as it is printed: the lines it wraps over, and the text that
 * follows it on its last line where it runs into its paragraph. Prose set in a heading's
 * type, such as an abstract in bold, is told from one by how far it goes on.
 * @module src/formats/pdf/wrapped-headings
 */

import { quantile } from '../../model/lists.js';
import type { Line } from './layout.js';
import { headingOf, isItalic, words } from './lines.js';
import { leadingLabel } from './run-in-labels.js';

/** Where each page column's text ends on the right. */
export type ColumnEdges = ReadonlyMap<string, number>;

interface PrintedHeading {
  lines: Line[];
  /** The text after the heading on its last line. */
  rest?: Line;
}

/** Words a line of a heading may hold: the widest column's bold lines hold up to 16. */
const LONGEST_LINE = 18;

/**
 * Lines a heading may wrap over. In 314 PDFs the longest heading wraps over six, and the
 * shortest prose in heading type runs over nine.
 */
const MOST_LINES = 6;

/** What sets a line apart from text of `textSize`; a line larger than it needs no face to. */
function markOf(line: Line, textSize: number): { face?: 'bold' | 'italic'; large: boolean } {
  const large = line.size > textSize + 0.9;
  if (line.bold) return { face: 'bold', large };
  return { large, ...(!large && isItalic(line) && { face: 'italic' }) };
}

/** Whether `next` is set in the size of `last` and no more than a line under it, or higher, as in a next column. */
function follows(last: Line, next: Line): boolean {
  return next.page === last.page && next.size === last.size && last.y - next.y < last.size * 1.6;
}

/**
 * The lines of prose set in a heading's type: each run of more than {@link MOST_LINES} lines
 * that wrap, and what goes on in its type after it, its last line and its next column with it.
 */
export function proseInHeadingType(
  lines: Line[],
  textSizeAt: (line: Line) => number,
  edges: ColumnEdges,
): Set<Line> {
  const prose = new Set<Line>();
  for (let at = 0; at < lines.length; ) {
    const first = lines[at] as Line;
    const { face, large } = markOf(first, textSizeAt(first));
    /** Whether `next` can be text after `last`: past a sentence's end a next column can open with a heading. */
    const goesOn = (last: Line, next: Line) =>
      next.size === last.size &&
      next.bold === last.bold &&
      (face !== 'italic' || isItalic(next)) &&
      !next.caption &&
      !headingOf(next, textSizeAt(next))?.strong &&
      ((follows(last, next) && next.y < last.y) || !/[.!?]$/.test(last.text.trim()));
    let end = at + 1;
    const grow = (wrapping: boolean) => {
      for (let next = lines[end]; next; next = lines[++end]) {
        const last = lines[end - 1] as Line;
        if (!goesOn(last, next)) break;
        if (wrapping && !(follows(last, next) && wrapped(last, next, edges))) break;
      }
    };
    if (face || large) grow(true);
    if (end - at > MOST_LINES) {
      grow(false);
      for (const line of lines.slice(at, end)) prose.add(line);
    }
    at = end;
  }
  return prose;
}

/**
 * The heading opening at `lines[at]`, in text of `textSize`. It goes on over lines of its
 * own size and face for as long as each line before them stopped only because the next word
 * would not fit, and ends inside a line that opens in its face and goes on as text after a
 * full stop or a colon.
 */
export function printedHeading(
  lines: Line[],
  at: number,
  textSize: number,
  edges: ColumnEdges,
): PrintedHeading {
  const first = lines[at] as Line;
  const heading = [first];
  const { face, large } = markOf(first, textSize);
  if (!face && !large) return { lines: heading };
  for (let next = lines[at + 1]; next; next = lines[at + heading.length]) {
    const last = heading.at(-1) as Line;
    if (
      !follows(last, next) ||
      next.caption ||
      /[.:]$/.test(last.text.trim()) ||
      headingOf(next, textSize)?.strong ||
      !wrapped(last, next, edges)
    )
      break;
    const whole = next.bold === first.bold && (face !== 'italic' || isItalic(next));
    if (whole && words(next.text) <= LONGEST_LINE) {
      heading.push(next);
      continue;
    }
    const found = face && !whole ? leadingLabel(next, face) : undefined;
    if (!found?.stop) break;
    return { lines: [...heading, found.label], rest: found.rest };
  }
  return { lines: heading };
}

/** Each column's right edge: the furthest reach of most of the lines at their page's text size. */
export function columnEdges(lines: Line[], sizeAt: (line: Line) => number): ColumnEdges {
  const rights = new Map<string, number[]>();
  for (const line of lines) {
    if (Math.abs(line.size - sizeAt(line)) > 0.6) continue;
    for (const key of [`${line.page}:${line.column}`, `${line.page}:*`]) {
      const values = rights.get(key);
      if (values) values.push(line.right);
      else rights.set(key, [line.right]);
    }
  }
  return new Map([...rights].map(([key, values]) => [key, quantile(values, 0.9) ?? 0]));
}

/** Whether `line` ended only because the first word of `next` would not fit before its column's edge. */
function wrapped(line: Line, next: Line, edges: ColumnEdges): boolean {
  const edge =
    edges.get(`${line.page}:${line.column}`) ?? edges.get(`${line.page}:*`) ?? line.right;
  const firstWord = next.text.split(/\s+/)[0] ?? '';
  const wordWidth = ((next.right - next.x) * firstWord.length) / Math.max(1, next.text.length);
  return line.right + wordWidth + line.size * 0.25 >= edge - line.size * 0.5;
}
