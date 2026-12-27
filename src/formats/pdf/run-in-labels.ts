/**
 * @fileoverview Labels opening a line in a face of their own that goes on in regular type:
 * a run-in subsection heading, a structured abstract's part, and the back matter some
 * journals set inside or after a reference list.
 * @module src/formats/pdf/run-in-labels
 */
import { kindFromTitle } from '../../model/section-kinds.js';
import { cellText, insideBoldWord } from './cells.js';
import { joinLines, lineMarkdown, trimCells } from './inline.js';
import type { Line } from './layout.js';
import type { PrintedWords } from './line-breaks.js';
import { endsSentence, isItalic, words } from './lines.js';
import type { Run } from './load.js';
import { ABSTRACT_PART } from './section-names.js';

/** A run-in heading as inline Markdown and as the plain text its name is matched on, and the rest of its line. */
interface RunIn {
  heading: string;
  rest: Line;
  title: string;
}

/** A label opening a line, and what follows it there. */
interface LeadingLabel {
  /** The line cut down to the label. */
  label: Line;
  /** The rest of the line, without the stop that ends the label. */
  rest: Line;
  /** The full stop, colon, or em dash ending the label, whichever face it is set in. */
  stop?: string;
}

/**
 * A heading's lines as inline Markdown, read as the body is, but with no emphasis when every
 * run is italic: then the italics are the heading's style, not a word's.
 */
export function headingMarkdown(lines: Line[], printed?: PrintedWords): string {
  const italic = lines.every(isItalic);
  const upright = (line: Line): Line => ({
    ...line,
    cells: line.cells.map((cell) => cell.map((run) => ({ ...run, italic: false }))),
  });
  return joinLines(
    lines.map((line) => lineMarkdown(italic ? upright(line) : line)),
    printed,
  );
}

/**
 * The runs opening a line in `face` when it goes on in another. A regular run inside a bold
 * word (a ligature or apostrophe in another font) does not end it. The stop closing a label
 * is often set in the text's face (`**Diversity measures**. The number of…`).
 */
export function leadingLabel(line: Line, face: 'bold' | 'italic'): LeadingLabel | undefined {
  const [first = [], ...others] = line.cells;
  const inFace = (run: Run, index: number) =>
    face === 'bold' ? run.bold || insideBoldWord(first, index) : run.italic;
  const count = first.findIndex((run, index) => !inFace(run, index) && run.text.trim() !== '');
  if (count <= 0) return;
  const part = (cells: Run[][]): Line => ({ ...line, cells, text: cells.map(cellText).join(' ') });
  const label = part([first.slice(0, count)]);
  const rest = part([first.slice(count), ...others]);
  const own = /[.:—]$/.exec(label.text)?.[0];
  if (own) return { label, rest, stop: own };
  const stop = /^(?:[.:](?=\s|$)|—)/.exec(rest.text)?.[0];
  return stop ? { label, rest: part(trimCells(rest, stop)), stop } : { label, rest };
}

/** A label as a run-in heading: its stop and its closing punctuation left out of the title. */
function runIn({ label, rest }: LeadingLabel): RunIn {
  return {
    heading: headingMarkdown([label]),
    rest,
    title: label.text.replace(/[.:—]$/, '').trim(),
  };
}

/** A structured abstract's run-in label (`Background`, `Case presentation:`), and the rest of the line. */
export function abstractLabel(line: Line): Omit<RunIn, 'heading'> | undefined {
  const found = leadingLabel(line, 'bold');
  if (!found) return;
  const { rest, title } = runIn(found);
  // A bold symbol before a colon (`r₀ := …`) is no label: one opens with a capital.
  const labels = ABSTRACT_PART.test(title) || (found.stop && /^\P{L}*\p{Lu}/u.test(title));
  return labels && words(title) <= 5 ? { rest, title } : undefined;
}

/**
 * A label that numbers or names a statement, an item, or a file rather than a section: a
 * word or two and a number (`Step 1`, `Lemma 4`, `Figure supplement 2`), PLOS's supporting
 * items (`S1 Table`), and the statements set without one.
 */
const ENUMERATES =
  /^(?:\p{L}+[ -](?:\p{L}+ )?(?:\d{1,3}|[IVX]{1,4})|S\d{1,3} \p{L}+(?: \p{L}+)?|proof|remarks?|note)$/iu;

/** A printed section number of two parts or more, and the capital its title opens with: `2.1. Study population`. */
const SUBSECTION = /^\d{1,2}\.(?:\d{1,2}\.)*\d{1,2}\.?\s+\p{Lu}/u;

/**
 * A run-in subsection heading: a bold label ending in a full stop that opens a paragraph
 * (`Sampling locations.`), an italic one with a subsection's number (`2.1. Study population.`),
 * or one naming back matter.
 */
export function runInHeading(line: Line, previous: Line | undefined): RunIn | undefined {
  if ((previous && !endsSentence(previous.text)) || line.caption) return;
  const named = backMatterName(line);
  if (named) return named;
  const italic = SUBSECTION.test(line.text) ? leadingLabel(line, 'italic') : undefined;
  const found = leadingLabel(line, 'bold') ?? italic;
  if (
    !found?.stop ||
    words(found.label.text) > 10 ||
    !/^(?:(?:\d{1,2}\.)*\d{1,2}\.?\s+)?\p{Lu}/u.test(found.label.text)
  )
    return;
  const label = runIn(found);
  return ENUMERATES.test(label.title) ? undefined : label;
}

/**
 * A label naming back matter that opens a line in a face of its own, with or without a stop:
 * BMJ's `**Funding** This work…`, JBC's `*Author contributions*—J. A. K. …`, Springer's
 * `**Publisher’s note** Springer Nature…`. Of 96 without one in 200 papers, 95 were such a
 * label and the other went on with a comma.
 */
function backMatterName(line: Line): RunIn | undefined {
  const found = leadingLabel(line, 'bold') ?? leadingLabel(line, 'italic');
  if (!found || words(found.label.text) > 6 || !/^\P{P}/u.test(found.rest.text)) return;
  const label = runIn(found);
  return kindFromTitle(label.title) ? label : undefined;
}

/**
 * {@link backMatterName} inside the reference list, where it is end matter set after the last
 * entry with no heading of its own. A label with a comma or initials, or with initials after
 * it (`Funder DC:`, `Funder, D. C.:`, `Funder DC,`), is an author's name opening an entry.
 */
export function backMatterLabel(line: Line): RunIn | undefined {
  const found = backMatterName(line);
  const isAuthor =
    found &&
    (/,|\b\p{Lu}{1,3}\.?$|\b\p{Lu}\./u.test(found.title) ||
      /^\p{Lu}{1,3}\b/u.test(found.rest.text));
  return isAuthor ? undefined : found;
}
