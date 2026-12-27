/**
 * @fileoverview What a paper opens with that no heading names: the title, read from its
 * size on the first page, and an abstract set under no heading.
 * @module src/formats/pdf/front-matter
 */
import { append, largest } from '../../model/extremes.js';
import { abuts } from './cells.js';
import { cellMarkdown } from './inline.js';
import type { Line } from './layout.js';
import { endsSentence, headingOf, words } from './lines.js';
import type { Run } from './load.js';

/**
 * The title, as inline Markdown: the largest text of several words on the first page, in
 * the runs set at that size and the superscripts and subscripts between them.
 */
export function titleOf(lines: Line[], bodySize: number): { lines: Set<Line>; text?: string } {
  const groups: Line[][] = [];
  for (const line of lines.filter((l) => l.page === lines[0]?.page)) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    if (group && last && Math.abs(last.size - line.size) <= 0.5) group.push(line);
    else groups.push([line]);
  }
  const [group] = groups
    .filter(
      (g) =>
        (g[0]?.size ?? 0) >= bodySize * 1.25 && words(g.map((line) => line.text).join(' ')) >= 3,
    )
    .sort((a, b) => (b[0]?.size ?? 0) - (a[0]?.size ?? 0));
  if (!group) return { lines: new Set() };
  const size = group[0]?.size ?? 0;
  const atTitleSize = (run: Run | undefined): run is Run =>
    run !== undefined && Math.abs(run.size - size) <= 0.6;
  // A label set beside the title ("OPEN") or a footnote mark on it is another size, opening
  // or closing its line; a run of another size abutting title-size runs on both sides is a
  // superscript or subscript in the title (`N⁶-Methyladenosine`).
  const inTitle = (cell: Run[]) =>
    cell.filter((run, i) => {
      const [before, after] = [cell[i - 1], cell[i + 1]];
      return (
        atTitleSize(run) ||
        (atTitleSize(before) && atTitleSize(after) && abuts(before, run) && abuts(run, after))
      );
    });
  // A title is set ragged, so a hyphen closing one of its lines belongs to a compound ("sixth-order").
  const text = group
    .map((line) =>
      line.cells
        .map((cell) => cellMarkdown(inTitle(cell), line))
        .filter(Boolean)
        .join(' '),
    )
    .reduce((joined, part) => (/[-‐]$/.test(joined) ? joined + part : `${joined} ${part}`))
    .replace(/\s+/g, ' ')
    .trim();
  return { lines: new Set(group), ...(text && { text }) };
}

/** Where a paper that names neither its abstract nor its introduction opens. */
export interface Opening {
  /** The abstract's lines; empty when none was found. */
  abstract: Line[];
  /** The first line of the body, when text of the body follows the abstract. */
  body?: Line;
}

/** Lines read one under another in one size and weight. */
interface Block {
  /** Where its longest line ends. */
  edge: number;
  first: Line;
  lines: Line[];
  /** Running text, rather than names, addresses, a notice, or a caption. */
  prose: boolean;
  words: number;
}

/** What a licence or a citation line set as prose holds, and an abstract or a body does not. */
const NOTICE = /©|\bcopyright\b|creative commons|^cite this article/i;

/**
 * Whether text reads as prose. In 573 opening blocks of 147 papers, prose had a capital on
 * at most 0.46 of its words, and names and affiliations on 0.55 or more.
 */
function isProse(text: string): boolean {
  const capitals = text.match(/(?<!\S)[^\p{L}\s]*\p{Lu}/gu)?.length ?? 0;
  return !NOTICE.test(text) && capitals < 0.5 * words(text);
}

function blocksOf(lines: Line[]): Block[] {
  const groups: Line[][] = [];
  for (const line of lines) {
    const last = groups.at(-1)?.at(-1);
    const gap = last ? last.y - line.y : 0;
    const continues =
      last &&
      last.page === line.page &&
      last.column === line.column &&
      Math.abs(last.size - line.size) <= 0.3 &&
      last.bold === line.bold &&
      !last.caption === !line.caption &&
      gap > 0 &&
      gap <= line.size * 1.8;
    if (continues) groups.at(-1)?.push(line);
    else groups.push([line]);
  }
  return groups.map((group) => {
    const first = group[0] as Line;
    const text = group.map((line) => line.text).join(' ');
    return {
      edge: largest(group.map((line) => line.right)),
      first,
      lines: group,
      prose: !first.caption && isProse(text),
      words: words(text),
    };
  });
}

/** Whether `next` can be more of the text `block` holds: its type and, unless it is a line or two, its measure. */
function alike(block: Block, next: Block): boolean {
  const { size } = block.first;
  const past = next.edge - block.edge;
  return (
    Math.abs(size - next.first.size) <= 0.3 &&
    block.first.bold === next.first.bold &&
    past <= 1.5 * size &&
    (past >= -1.5 * size || next.lines.length < 3)
  );
}

/** The sizes text is read against. */
export interface TextSizes {
  /** The size the text around a line is set in, larger than the body's on some pages. */
  at: (line: Line) => number;
  body: number;
}

/** Whether a block is text in the body's type: at its size or its page's, and in regular weight. */
function inBodyType({ first, prose, words: count }: Block, sizes: TextSizes): boolean {
  const near = (size: number) => Math.abs(first.size - size) <= 0.3;
  return prose && !first.bold && count >= 5 && (near(sizes.body) || near(sizes.at(first)));
}

/**
 * How a paper opens under no heading, from the lines read as its front matter. The body
 * begins at the first text in its type that stands after a block of 50 words or more set
 * otherwise: in another size or weight (JBC, Scientific Reports), or to another measure
 * (an abstract across the page over a body in columns, as Nature Communications sets it).
 * The abstract is the longest block of prose before it, with those around it set alike.
 */
export function openingOf(front: Line[], sizes: TextSizes): Opening {
  const blocks = blocksOf(front);
  let at = -1;
  let end = blocks.length;
  for (const [i, block] of blocks.entries()) {
    const longest = blocks[at];
    const isText = inBodyType(block, sizes) && block.words >= 5 * block.lines.length;
    if (longest && isText && block.lines.length >= 2 && !alike(longest, block)) {
      end = i;
      break;
    }
    if (
      block.prose &&
      block.first.size >= sizes.body * 0.85 &&
      block.words >= 50 &&
      block.words > (longest?.words ?? 0)
    )
      at = i;
  }
  const longest = blocks[at];
  if (!longest) return { abstract: [] };
  const joins = (block: Block | undefined) => block?.prose && alike(longest, block);
  let [from, to] = [at, at + 1];
  while (joins(blocks[from - 1])) from--;
  while (to < end && joins(blocks[to])) to++;
  const body = blocks[end]?.first;
  const abstract = blocks.slice(from, to).flatMap((block) => block.lines);
  // A page can end inside the abstract, with the licence at its foot ahead of the rest.
  const last = abstract.at(-1) as Line;
  const next = blocks.slice(to, end).find((block) => block.first.page !== last.page);
  if (next && joins(next) && !endsSentence(last.text)) append(abstract, next.lines);
  return {
    abstract,
    ...(body && { body }),
  };
}

/**
 * The opening of a paper that names no section of its body, read from its front matter: its
 * first text in the body's type, or the heading right above it. Text set alike from there to
 * the reference list (a letter, a conference report) is all body, since nothing says that
 * its longest paragraph is an abstract.
 */
export function unheadedText(front: Line[], sizes: TextSizes): Opening | undefined {
  const body = blocksOf(front).find((block) => inBodyType(block, sizes))?.first;
  if (!body) return;
  const above = front[front.indexOf(body) - 1];
  const headed =
    above &&
    above.page === body.page &&
    above.y - body.y <= 2 * above.size &&
    headingOf(above, sizes.at(above));
  return { abstract: [], body: headed ? above : body };
}
