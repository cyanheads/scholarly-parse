/**
 * @fileoverview What a PDF line is, read from its text and type: a heading and how
 * sure that is, a caption's first line, a figure's panel label, a display equation.
 * @module src/formats/pdf/lines
 */
import { cellText } from './cells.js';
import type { Line } from './layout.js';
import type { Run } from './load.js';
import { bareTitle, KNOWN_HEADING, stripNumber } from './section-names.js';

export function words(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** Whether text closes on a full stop, `!`, `?`, or a colon, a closing quote or parenthesis after it included. */
export function endsSentence(text: string): boolean {
  return /[.!?:]["”’)]?$/.test(text);
}

/** Whether text is set in capitals: no lower case, and three capitals in a row. */
function inCapitals(text: string): boolean {
  return text === text.toUpperCase() && /\p{Lu}{3}/u.test(text);
}

/** Whether a line opens a caption, as `markCaptions` decided. */
export function isCaptionStart(line: Line): boolean {
  return line.caption === 'start';
}

/** The letter of a one-letter panel label opening a line: `A)`, `(b)`. */
function panelLetter(text: string): string | undefined {
  return /^\(?(\p{L})\)(?:\s|$)/u.exec(text.trim())?.[1];
}

/**
 * Whether a line opens with a figure's panel label: a one-letter label (`A)`, `(A)`) whose
 * next line opens with the next letter's label or starts a caption. A lettered subsection
 * heading (`(a) Background`) goes on with prose instead.
 */
export function isPanelLabel(line: Line, next: Line | undefined): boolean {
  const letter = panelLetter(line.text);
  if (!letter || !next) return false;
  const following = panelLetter(next.text)?.codePointAt(0);
  return following === (letter.codePointAt(0) ?? 0) + 1 || isCaptionStart(next);
}

export interface HeadingStyle {
  bold: boolean;
  /** Set mostly in italics, ranked below the same style upright. */
  italic: boolean;
  /** A bold label opening a paragraph, ranked below a heading on a line of its own. */
  runIn?: boolean;
  size: number;
  /** Set in capitals, ranked above the same style in mixed case. */
  upper: boolean;
}

/** Whether every run of a line is italic. */
export function isItalic(line: Line): boolean {
  return line.cells.flat().every((run) => run.italic || !run.text.trim());
}

/** Whether most of a line's letters are italic: a gene's name in an italic heading is set upright. */
function isMostlyItalic(line: Line): boolean {
  const letters = (run: Run) => run.text.match(/\p{L}/gu)?.length ?? 0;
  const balance = line.cells
    .flat()
    .reduce((sum, run) => sum + (run.italic ? letters(run) : -letters(run)), 0);
  return balance > 0;
}

export function styleOf(line: Line, text: string): HeadingStyle {
  return {
    bold: line.bold,
    italic: isMostlyItalic(line),
    size: line.size,
    upper: inCapitals(stripNumber(text)),
  };
}

interface Heading {
  depth?: number;
  /** Numbered, or a name papers use for their sections: enough to end the front matter. */
  strong: boolean;
}

/** Whether a line reads as a heading, and its level when numbering says. */
export function headingOf(line: Line, bodySize: number): Heading | undefined {
  const text = line.text.trim();
  if (!text || text.length > 160 || words(text) > 18 || /[,;]$/.test(text) || line.caption) return;
  if (line.cells.length > 1 || line.math > 0.3) return;
  const bare = bareTitle(text);
  const known = KNOWN_HEADING.test(bare) && words(bare) <= 6;
  // A panel label ("B)") or a fragment starting in lower case is figure lettering, not a
  // heading; a symbol whose lower-case letters a digit or capital follows (`m6A`, `mTOR`, `p53`) may open one.
  const symbol = /^\p{Ll}+[\p{N}\p{Lu}]/u.test(bare);
  if ((bare.match(/\p{L}/gu)?.length ?? 0) < 2 || (/^\p{Ll}/u.test(bare) && !known && !symbol))
    return;
  const numbered = /^((?:\d{1,2}\.)*\d{1,2})\.?\s+\p{Lu}/u.exec(text);
  const roman = /^[IVX]{1,4}\.\s+\p{Lu}/u.test(text);
  const big = line.size >= bodySize + 0.9 && line.size <= bodySize * 2.6;
  const bold = line.bold && line.size >= bodySize - 0.3;
  const upper = inCapitals(bare);
  const terminal = /[.!?]$/.test(text) && !known;
  const heading = () => ({
    strong: known || !!numbered || roman,
    ...(numbered?.[1] ? { depth: numbered[1].split('.').length } : roman && { depth: 1 }),
  });
  if (big && !terminal) return heading();
  if (bold && (numbered || roman || known || words(text) <= 12) && !(terminal && words(text) > 8))
    return heading();
  // With neither size nor weight to mark it, a name in lower case is the last word of a paragraph.
  if (known && /^\p{Lu}/u.test(bare) && (upper || numbered || roman || words(text) === words(bare)))
    return heading();
  if ((numbered || roman) && (upper || isItalic(line))) return heading();
  return;
}

/** A display equation: mostly math-font text, or anything ending in a right-set `(3)`. */
export function formulaOf(line: Line): { label?: string; text: string } | undefined {
  const last = line.cells.at(-1);
  const numbered =
    last && line.cells.length > 1 ? /^\((\d+[a-z]?)\)$/.exec(cellText(last))?.[1] : undefined;
  if (line.math < 0.5 && !(numbered && line.math > 0.2)) return;
  let text = (numbered ? line.cells.slice(0, -1) : line.cells)
    .map(cellText)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  // The number may sit in the same cell as the equation when the gap before it is narrow.
  const trailing = numbered ? undefined : /\s\((\d+[a-z]?)\)$/.exec(text);
  if (trailing) text = text.slice(0, trailing.index).trim();
  const label = numbered ?? trailing?.[1];
  // Punctuation closing a numbered equation belongs to the sentence around it.
  if (label) text = text.replace(/\s*[,.:;]$/, '');
  return text ? { text, ...(label && { label }) } : undefined;
}
