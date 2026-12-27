/**
 * @fileoverview The numbers a reference list prints its entries under: the marker forms
 * they are set in, the lines of a list that open an entry by its number, and a numbered
 * list found in a document that sets it under no heading.
 * @module src/formats/pdf/reference-numbers
 */

import { quantile } from '../../model/lists.js';
import type { Line } from './layout.js';

/**
 * An entry's printed number, one group per marker form: `[n]`; `n.` or `n)` before a space,
 * a capital, or a bracket; a bare `n` before a word, a quotation mark, or a bracket; and
 * `(n)` before the same. An ornament a template sets at the list's head may come first.
 */
const NUMBERED_ENTRY =
  /^\s*(?:\p{So}\s*)?(?:\[(\d{1,4})\]|(\d{1,4})[.)](?=\s|\p{Lu}|[[(])|(\d{1,4})(?=\s+[\p{L}"“‘'([])|\((\d{1,4})\)(?=\s*[\p{L}"“‘'([]))\s*/u;

/** An entry's printed number, the marker form it is set in, and how much of the text it takes. */
interface EntryNumber {
  form: number;
  label: string;
  length: number;
}

/** The entry number opening `text`, if one does. */
export function entryNumber(text: string): EntryNumber | undefined {
  const match = NUMBERED_ENTRY.exec(text);
  if (!match) return;
  const form = match.findIndex((group, index) => index > 0 && group !== undefined);
  return { form, label: match[form] ?? '', length: match[0].length };
}

/** Lines, by index, opening with consecutive numbers in one marker form. */
interface NumberRun {
  next: number;
  starts: number[];
}

/**
 * Add a line's number to a run it goes on with. One number may go unread (a line that
 * starts oddly); the next one picks the run back up.
 */
function extend(run: NumberRun, number: number, index: number): void {
  if (number !== run.next && number !== run.next + 1) return;
  run.starts.push(index);
  run.next = number + 1;
}

/** The run with the most lines, the first of equals. */
function longest(runs: NumberRun[]): NumberRun | undefined {
  return runs.reduce<NumberRun | undefined>(
    (best, run) => (best && best.starts.length >= run.starts.length ? best : run),
    undefined,
  );
}

/**
 * The lines opening an entry by its number: the longest run of numbers in one marker form,
 * so a number of another form opening a wrapped line (`(2), 45–67.`) starts nothing.
 */
export function numberedStarts(lines: Line[]): Set<Line> {
  const runs = new Map<number, NumberRun>();
  for (const [index, line] of lines.entries()) {
    const found = entryNumber(line.text);
    if (!found) continue;
    const number = Number(found.label);
    const run = runs.get(found.form);
    if (run) extend(run, number, index);
    else if (number >= 1 && number <= 3)
      runs.set(found.form, { next: number + 1, starts: [index] });
  }
  return new Set(longest([...runs.values()])?.starts.map((index) => lines[index] as Line));
}

/**
 * Whether fewer than three numbered starts still split the whole list: it opens on entry
 * 1, the numbers run on without a gap, and those in the first one's column sit at its left
 * edge. A stray number opening a wrapped line (`2 (4), 100–110.`) or a line of prose fails
 * one of these.
 */
export function isShortList(lines: Line[], starts: Set<Line>): boolean {
  const [first] = lines;
  if (!first || !starts.has(first)) return false;
  return [...starts].every((line, index) => {
    const sameColumn = line.page === first.page && line.column === first.column;
    return (
      entryNumber(line.text)?.label === String(index + 1) &&
      !(sameColumn && Math.abs(line.x - first.x) > line.size * 0.4)
    );
  });
}

/** The fewest entries a list under no heading is known by. */
const FEWEST_UNHEADED = 5;

/** The most lines an entry of such a list takes, at the median. */
const LONGEST_ENTRY = 12;

/** Runs in one marker form followed at a time: a list of steps ends where the next one starts. */
const OPEN_RUNS = 4;

/** A year a citation prints. */
const YEAR = /(?<!\d)(?:1[5-9]|20)\d\d(?!\d)/;

/**
 * Where a numbered reference list set under no heading starts, as an index into `lines`,
 * or undefined: Advanced Science sets its list below the article's dates, and a template's
 * heading can be lost on the way here (set in the page's margin, or run into the list's
 * first line). It is the longest run of lines opening with 1, 2, 3, … in one marker form
 * that reads as citations ({@link areCitations}). Lines `skip` holds, a page's footnotes,
 * open no entry.
 */
export function unheadedList(lines: Line[], skip: ReadonlySet<Line>): number | undefined {
  const runs = new Map<number, NumberRun[]>();
  for (const [index, line] of lines.entries()) {
    const found = skip.has(line) ? undefined : entryNumber(line.text);
    if (!found) continue;
    const number = Number(found.label);
    let open = runs.get(found.form) ?? [];
    for (const run of open) extend(run, number, index);
    // Numbers that started over have caught up with an earlier run: they were never its own.
    open = open.filter((run, k) => !open.slice(k + 1).some((later) => later.next === run.next));
    if (number === 1) open.push({ next: 2, starts: [index] });
    if (open.length > OPEN_RUNS) {
      // The one longest without a line of its own: a list of steps that ended.
      const last = ({ starts }: NumberRun) => starts.at(-1) ?? 0;
      const stalest = open.reduce((a, b) => (last(b) < last(a) ? b : a));
      open = open.filter((run) => run !== stalest);
    }
    runs.set(found.form, open);
  }
  return longest([...runs.values()].flat().filter(({ starts }) => areCitations(lines, starts)))
    ?.starts[0];
}

/**
 * Whether the lines at `starts` open citations: five or more, three in four printing a
 * year, each a citation's length, and nearly all the lines among them set no larger than
 * they are. A list of steps prints no years, a paper's numbered sections run on for
 * longer, and a document's footnotes have its body text between them.
 */
function areCitations(lines: Line[], starts: number[]): boolean {
  const [first] = starts;
  const last = starts.at(-1);
  if (first === undefined || last === undefined || starts.length < FEWEST_UNHEADED) return false;
  const lengths = starts.slice(1).map((start, k) => start - (starts[k] as number));
  if ((quantile(lengths, 0.5) ?? 0) > LONGEST_ENTRY) return false;
  const size = (lines[starts[1] as number] as Line).size;
  const larger = lines.slice(first, last).filter((line) => line.size > size + 0.3).length;
  if (larger > (last - first) / 10) return false;
  const dated = starts.filter((start, k) =>
    lines
      .slice(start, Math.min(starts[k + 1] ?? lines.length, start + LONGEST_ENTRY))
      .some((line) => YEAR.test(line.text)),
  );
  return dated.length * 4 >= starts.length * 3;
}
