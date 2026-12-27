/**
 * @fileoverview A PDF reference list → `Reference[]`: entries split at their printed
 * numbers, else at a hanging or first-line indent, else at vertical gaps, with the DOI,
 * arXiv ID, or URL read from each entry's text.
 * @module src/formats/pdf/references
 */
import { arxivInText } from '../../model/arxiv.js';
import type { Reference } from '../../model/document.js';
import { doiInText } from '../../model/doi.js';
import { smallest } from '../../model/extremes.js';
import { quantile } from '../../model/lists.js';
import { byColumn, type Layout, type Line } from './layout.js';
import { isCaptionStart } from './lines.js';
import { inColumns } from './reference-columns.js';
import { entryNumber, isShortList, numberedStarts } from './reference-numbers.js';
import { entryText } from './reference-text.js';

/**
 * A PubMed ID after its label: PLOS prints `PMID: 15083155`, JMIR `[Medline: 35914779]`. With
 * no colon, `Medline 1966 to 2002` is a title's.
 */
const PMID = /\b(?:PMID:?|Medline:)\s{0,4}(\d{1,9})\b/i;
const URL = /\bhttps?:\/\/[^\s<>"]+[^\s<>".,;)]/;

/**
 * Reference entries. Numbered lists split at their numbers; otherwise at a hanging
 * indent (continuation lines indented) or, failing both, at vertical gaps.
 */
export function references(lines: Line[], layout: Layout): Reference[] {
  const texts = inColumns(lines).filter((line) => line.text.trim() && !isCaptionStart(line));
  if (texts.length === 0) return [];
  let starts = numberedStarts(texts);
  if (starts.size < 3 && !isShortList(texts, starts)) {
    starts = indentStarts(texts);
    if (starts.size < 2) starts = gapStarts(texts, layout);
  }

  const entries: Line[][] = [];
  for (const line of texts) {
    if (starts.has(line) || entries.length === 0) entries.push([line]);
    else entries.at(-1)?.push(line);
  }
  return entries.flatMap((entry, index) => {
    const { plain, text: whole } = entryText(entry, layout.printed);
    let text = whole;
    const numbered = entryNumber(text);
    if (numbered) text = text.slice(numbered.length);
    if (!text) return [];
    const doi = doiInText(plain)?.toLowerCase();
    const arxiv = arxivInText(plain);
    const pmid = PMID.exec(plain)?.[1];
    const url = doi ? undefined : URL.exec(plain)?.[0];
    return [
      {
        label: numbered?.label ?? String(index + 1),
        text,
        ...(doi && { doi }),
        ...(arxiv && { arxiv }),
        ...(pmid && { pmid }),
        ...(url && { url }),
      },
    ];
  });
}

/**
 * Entry starts marked by indentation: the lines at a column's left edge under a hanging
 * indent, or the indented lines where each entry's first line is indented instead.
 * Either way the starts are the group holding the list's first line, which always opens
 * an entry. Unless the other lines are a fifth of the list or more, and the starts are too
 * or nearly always follow a line ending an entry, indentation marks nothing: one indented
 * line in a flush list is no hanging indent.
 */
function indentStarts(lines: Line[]): Set<Line> {
  const atEdge = new Set<Line>();
  const indented = new Set<Line>();
  for (const group of byColumn(lines).values()) {
    const edge = smallest(group.map((line) => line.x));
    for (const line of group) {
      if (line.x <= edge + line.size * 0.4) atEdge.add(line);
      else if (line.x <= edge + line.size * 3) indented.add(line);
    }
  }
  // A start follows a line that ends an entry. The first line's group wins unless its other
  // lines follow one less often than the other group's: a first entry set flush under a
  // first-line indent.
  const followsEnd = (group: Set<Line>) => {
    let count = 0;
    let follows = 0;
    lines.forEach((line, i) => {
      const previous = lines[i - 1];
      if (!previous || !group.has(line)) return;
      count++;
      if (/[.)\d]$/.test(previous.text.trim())) follows++;
    });
    return count ? follows / count : undefined;
  };
  const [first, other] =
    lines[0] && indented.has(lines[0]) ? [indented, atEdge] : [atEdge, indented];
  const [own, rival] = [followsEnd(first), followsEnd(other)];
  const floor = lines.length * 0.2;
  // Entries of many lines (every author of a large group named) leave few starts, but each
  // still follows the end of the entry before it.
  if (other.size < floor || (first.size < floor && (own ?? 0) < 0.8)) return new Set();
  return own !== undefined && rival !== undefined && rival > own ? other : first;
}

function gapStarts(lines: Line[], layout: Layout): Set<Line> {
  // The list's own leading when it is tighter than the body's: a list set smaller is led closer.
  const gaps = lines
    .flatMap((line, i) => {
      const previous = lines[i - 1];
      return previous && previous.page === line.page && previous.column === line.column
        ? [previous.y - line.y]
        : [];
    })
    .filter((gap) => gap > 0);
  const leading = Math.min(layout.lineGap, quantile(gaps, 0.5) ?? layout.lineGap);
  const starts = new Set<Line>();
  lines.forEach((line, i) => {
    const previous = lines[i - 1];
    if (!previous || previous.page !== line.page || previous.column !== line.column) {
      // No gap to go by at a column's top: an entry starts there when the last one ended,
      // which an abbreviation (`Nat. Rev.`) does not show.
      if (!previous || /(?<!\s\p{Lu}\p{L}{0,3})[.)]$/u.test(previous.text)) starts.add(line);
      return;
    }
    if (previous.y - line.y > Math.max(leading, line.size * 1.15) * 1.3) starts.add(line);
  });
  return starts;
}
