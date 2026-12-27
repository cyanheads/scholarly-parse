/**
 * @fileoverview Small type below a page's text: footnotes by their printed labels, and the
 * affiliations, addresses, and licences a first page sets the same way.
 * @module src/formats/pdf/footnotes
 */
import type { Footnote } from '../../model/document.js';
import { smallest } from '../../model/extremes.js';
import { joinLines, lineMarkdown, noteLabel } from './inline.js';
import { byColumn, type Layout, type Line } from './layout.js';
import type { PrintedWords } from './line-breaks.js';
import { headingOf, isCaptionStart } from './lines.js';

/** The lines of the zones {@link footnoteZones} finds, sorted by what they hold. */
export interface NoteLines {
  /** First-page front matter set like a note (affiliations, correspondence, a licence): dropped. */
  front: Set<Line>;
  /** Footnotes: zones opening with a label. */
  notes: Set<Line>;
}

/** Text a first-page note zone holds when it is front matter: an affiliation, an address, a licence. */
const FRONT_NOTE =
  /\b(?:universit|institut|department|faculty|school of|hospital|cent(?:re|er)\b|college|laborator|e-?mail|correspondence)|@|©|creative commons|licen[cs]e|open access/i;

/** The article's own DOI on a line by itself, as some first pages close on, in the text's size or larger. */
const DOI_LINE = /^(?:doi:?\s*|https?:\/\/(?:dx\.)?doi\.org\/)10\.\S+$/i;

/**
 * Note zones sorted by their first line. A zone opening with a label holds footnotes,
 * unless on the first page it names an institution, an address, or a licence: that, and
 * any unlabelled zone on the first page, is front matter. An unlabelled zone on a later
 * page (back matter set small, a table's cells) stays where it is read.
 */
export function noteLines(layout: Layout): NoteLines {
  const firstPage = layout.lines[0]?.page;
  const sorted: NoteLines = { front: new Set(), notes: new Set() };
  for (const zone of footnoteZones(layout.lines, layout.bodySize)) {
    const [top] = zone;
    if (!top) continue;
    const front = top.page === firstPage;
    if (noteLabel(top) && !(front && FRONT_NOTE.test(zone.map((line) => line.text).join(' '))))
      for (const line of zone) sorted.notes.add(line);
    else if (front) for (const line of zone) sorted.front.add(line);
  }
  return sorted;
}

/**
 * Small lines closing a page's column, set off by a gap below all of its body text, one
 * zone per column: footnotes, affiliations, a correspondence address, a licence statement,
 * and a first page's DOI under them.
 */
function footnoteZones(lines: Line[], bodySize: number): Line[][] {
  const firstPage = lines[0]?.page;
  const isDoi = (line: Line) => line.page === firstPage && DOI_LINE.test(line.text.trim());
  const small = (line: Line) => line.size < bodySize - 0.3 || isDoi(line);
  const found: Line[][] = [];
  for (const column of byColumn(lines).values()) {
    const [first] = column;
    if (!first) continue;
    let start = column.length;
    while (start > 0) {
      const line = column[start - 1] as Line;
      if (!small(line) || (headingOf(line, bodySize) && !isDoi(line))) break;
      start--;
    }
    if (first.page === firstPage && column.slice(start).every(isDoi))
      start = addressesFrom(column.slice(0, start), bodySize) ?? start;
    // A column set entirely in small type (IEEE's abstract beside the opening section) has
    // footnotes only below its last gap; a figure caption's column has none.
    if (start === 0 && !column.some(isCaptionStart)) start = belowLastGap(column);
    const zone = new Set(column.slice(start));
    const [top] = zone;
    if (!top || [...zone].some(isCaptionStart)) continue;
    const previous = column[start - 1];
    if (previous && previous.y - top.y <= 1.6 * Math.max(previous.size, top.size)) continue;
    const above = lines.filter(
      (line) =>
        line.page === first.page &&
        !small(line) &&
        !zone.has(line) &&
        (first.column === -1 || line.column === first.column || line.column === -1),
    );
    const floor = smallest(above.map((line) => line.y));
    if ([...zone].every((line) => line.y < floor)) found.push([...zone]);
  }
  return found;
}

/**
 * Where the authors' addresses closing a first page's column begin, when they are set at the
 * document's size under text set larger: methods and references set small outweigh the text
 * in some papers. The text over them is two lines or more of one regular type, no larger than
 * a heading's, and they name an institution or an address within three lines.
 */
function addressesFrom(column: Line[], bodySize: number): number | undefined {
  const size = column.at(-1)?.size ?? 0;
  let start = column.length;
  while (start > 0 && (column[start - 1] as Line).size <= size + 0.3) start--;
  const [above, before] = [column[start - 1], column[start - 2]];
  const isText = (line: Line | undefined) =>
    line !== undefined && !line.bold && line.size === above?.size && line.size < size * 1.25;
  const opening = column.slice(start, start + 3).map((line) => line.text);
  return size <= bodySize + 0.3 &&
    isText(above) &&
    isText(before) &&
    FRONT_NOTE.test(opening.join(' '))
    ? start
    : undefined;
}

/** Where the lines below a column's lowest paragraph-sized gap begin, or its length when there is none. */
function belowLastGap(column: Line[]): number {
  for (let i = column.length - 1; i > 0; i--) {
    const above = column[i - 1] as Line;
    const line = column[i] as Line;
    if (above.y - line.y > 1.6 * Math.max(above.size, line.size)) return i;
  }
  return column.length;
}

/** Footnote lines as notes: each label opens one, which runs on over the lines after it. */
export function footnotesOf(lines: Line[], printed: PrintedWords): Footnote[] {
  const notes: { label: string; texts: string[] }[] = [];
  for (const line of lines) {
    const found = noteLabel(line);
    if (found) notes.push({ label: found.label, texts: [found.text] });
    else notes.at(-1)?.texts.push(lineMarkdown(line));
  }
  return notes.flatMap(({ label, texts }) => {
    const text = joinLines(texts.filter(Boolean), printed);
    return text ? [{ label, text }] : [];
  });
}
