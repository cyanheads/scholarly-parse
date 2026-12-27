/**
 * @fileoverview Which lines are captions. A label opening a line (`Fig. 2`, `Table 1`) is
 * either a caption's or a citation in running text that wrapped there, and only the page
 * tells them apart: a caption starts a block of its own, usually in smaller type or behind
 * a bold label. So the decision is made once, over the document's lines in reading order,
 * and written on them for every later pass.
 * @module src/formats/pdf/captions
 */
import { CAPTION_START, TABLE_LABEL } from './float-labels.js';
import type { Line } from './layout.js';
import { words } from './lines.js';

/** All a caption's first line says when a float goes on from an earlier page: `Continued.`, `(continued)`, `Cont.` */
const CONTINUED = /^\(?(?:legend\s)?\(?cont(?:inued)?\s?\.?\s?\)?\.?$/i;

/**
 * The lines, each caption's first line marked `start` and the lines it runs on over `text`.
 * A figure's notice that it continues from an earlier page (`Figure 3. Continued.`) names no
 * figure of its own and is left out, and caption text under it is set after the caption it
 * goes on with; a table's notice stays, since it heads the rows after it. `leading` is the
 * closest usual distance between the text's lines, and `lineGap` the median.
 */
export function markCaptions(
  lines: Line[],
  { bodySize, leading, lineGap }: { bodySize: number; leading: number; lineGap: number },
): Line[] {
  // Runs of lines in reading order: each caption is one, which a notice can add to later.
  const runs: Line[][] = [[]];
  const captions = new Map<string, Line[]>();
  let caption: Caption | undefined;
  for (const [index, printed] of lines.entries()) {
    const line = joinedLabel(printed);
    if (startsCaption(line, lines[index - 1], bodySize, leading)) {
      const label = labelOf(line);
      const known = captions.get(label);
      if (CONTINUED.test(captionText(line)) && !TABLE_LABEL.test(line.text)) {
        // What follows is set as the caption was, which the notice need not be.
        const size = known?.at(-1)?.size ?? line.size;
        const last = { ...line, size };
        caption = known && { labelOnly: false, last, run: known, wide: line.column === -1 };
        continue;
      }
      const labelOnly = CAPTION_START.exec(line.text)?.[0].length === line.text.length;
      const run: Line[] = [{ ...line, caption: 'start' }];
      runs.push(run, []);
      captions.set(label, run);
      caption = { labelOnly, last: line, run, wide: line.column === -1 };
    } else if (caption && continuesCaption(line, caption, lineGap)) {
      caption.run.push({ ...line, caption: 'text' });
      caption = { ...caption, labelOnly: false, last: line };
    } else {
      caption = undefined;
      runs.at(-1)?.push(line);
    }
  }
  return runs.flat();
}

/** A caption as it is read: its lines so far, and the line on the page its next would go on from. */
interface Caption {
  /** Whether it is so far a label alone on its line. */
  labelOnly: boolean;
  last: Line;
  run: Line[];
  /** Whether it is set across a page's columns. */
  wide: boolean;
}

/** The lines of the caption that opens at `lines[at]`, as {@link markCaptions} marked them. */
export function captionLines(lines: Line[], at: number): Line[] {
  let end = at + 1;
  while (lines[end]?.caption === 'text') end++;
  return lines.slice(at, end);
}

/** A label Wiley's templates letter-space, in a run of its own: `F I G U R E 1 2`, kerned `TA B L E 1`. */
const SPACED_LABEL = /^(F I G U R E|T ?A B L E)((?: \d){1,3})$/;

/** The line with a letter-spaced label at its start written together: `FIGURE 12`. */
function joinedLabel(line: Line): Line {
  const [[label, ...others] = [], ...cells] = line.cells;
  const spaced = label && SPACED_LABEL.exec(label.text.trim());
  if (!spaced) return line;
  const text = `${spaced[1]?.replaceAll(' ', '')} ${spaced[2]?.replaceAll(' ', '')}`;
  return {
    ...line,
    cells: [[{ ...label, text }, ...others], ...cells],
    text: text + line.text.slice(label.text.trim().length),
  };
}

/** The label a caption line opens with, in one case and spacing: `Figure 3` and `FIGURE 3`. */
function labelOf(line: Line): string {
  return (CAPTION_START.exec(line.text)?.[1] ?? '').replace(/\s+/g, '').toLowerCase();
}

/** A caption line's text after its label and the separator. */
function captionText(line: Line): string {
  return line.text.slice(CAPTION_START.exec(line.text)?.[0].length ?? 0);
}

/**
 * Whether a line opens a caption. One that goes on from the line above cites a float, unless
 * it is small and its label bold: figure lettering can end right above a caption. Otherwise
 * punctuation, a capital, or the line's end after the label opens one. Anything else needs
 * type to vouch for it: a bracket small type (`Fig. 2 (A) …`), a digit or a lower-case word a
 * bold label as well, since `Fig. 2 shows …` starts paragraphs too.
 */
function startsCaption(
  line: Line,
  above: Line | undefined,
  bodySize: number,
  leading: number,
): boolean {
  const match = CAPTION_START.exec(line.text);
  if (!match) return false;
  const small = line.size < bodySize - 0.3;
  const bold = line.cells[0]?.find((run) => run.text.trim())?.bold === true;
  if (!(small && bold) && above && goesOn(line, above, leading)) return false;
  const text = captionText(line);
  // Alone at the top of a column, `Table 2.` in the text's own type ends a sentence from the last one.
  if (text === '') return small || bold || !/\.$/.test(line.text);
  if (/[.:|—–-]\s*$/.test(match[0]) || /^\p{Lu}/u.test(text)) return true;
  if (!small || CONTINUED.test(text)) return false;
  return bold || text.startsWith('(');
}

/**
 * Whether a line goes on with the paragraph of the line above it: set in the same size at
 * the text's leading, under a line long enough to have wrapped (0.6 of this one's width; a
 * shorter one ended its paragraph).
 */
function goesOn(line: Line, above: Line, leading: number): boolean {
  const gap = above.y - line.y;
  return (
    above.page === line.page &&
    above.column === line.column &&
    Math.abs(above.size - line.size) < 0.5 &&
    gap > 0 &&
    gap <= leading * 1.45 &&
    above.right - above.x >= 0.6 * (line.right - line.x)
  );
}

/**
 * Whether a line with gaps in it is a full line of a figure's caption: a symbol whose font
 * gives it no text leaves a gap as wide as one between cells. Lettering is shorter, and
 * under a table's caption such a line is a row.
 */
function isFullLine(line: Line, { labelOnly, last, run }: Caption): boolean {
  return (
    !labelOnly &&
    !TABLE_LABEL.test(run[0]?.text ?? '') &&
    words(line.text) >= 8 &&
    Math.abs(line.x - last.x) <= 2 &&
    Math.abs(line.size - last.size) <= 0.3 &&
    line.right - line.x >= 0.8 * (last.right - last.x)
  );
}

/**
 * Whether `line` goes on with the caption so far. A label set alone on its line runs into
 * text of another size or column width that starts where it does or is centred under it. A
 * caption set across the page's columns ends on a line that can be short enough to stand in
 * the left one.
 */
function continuesCaption(line: Line, caption: Caption, lineGap: number): boolean {
  const { labelOnly, last, wide } = caption;
  if (line.page !== last.page || (line.cells.length > 1 && !isFullLine(line, caption)))
    return false;
  const drop = last.y - line.y;
  if (wide && !labelOnly && (line.column === 0 || last.column === 0))
    return (
      line.column <= 0 &&
      Math.abs(line.x - last.x) <= 2 &&
      Math.abs(line.size - last.size) <= 0.3 &&
      drop > 0 &&
      drop <= 1.45 * last.size
    );
  const centre = (of: Line) => (of.x + of.right) / 2;
  if (
    labelOnly
      ? Math.abs(line.x - last.x) > 4 && Math.abs(centre(line) - centre(last)) > 4
      : line.column !== last.column || Math.abs(line.size - last.size) > 0.6
  )
    return false;
  return drop <= Math.max(lineGap, last.size * 1.2, line.size * 1.2) * 1.45;
}
