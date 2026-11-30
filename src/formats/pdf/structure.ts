/**
 * @fileoverview Lines in reading order → the document's parts. A PDF carries no markup,
 * so the parts are read from presentation: the title from size, the front matter and
 * abstract from where the first section heading falls, the section tree from heading
 * size, weight, case, and numbering, and footnotes from small type below a page's text.
 * @module src/formats/pdf/structure
 */
import type { Footnote, Reference, Section, SectionKind } from '../../model/document.js';
import { smallest } from '../../model/extremes.js';
import { issueId } from '../../model/section-ids.js';
import { kindFromTitle, splitSectionNumber } from '../../model/section-kinds.js';
import { escapeInline } from '../../render/escape.js';
import { flow } from './blocks.js';
import type { PdfContext } from './context.js';
import { CAPTION_START } from './float-labels.js';
import { cellMarkdown, joinLines, lineMarkdown, noteLabel, trimCells } from './inline.js';
import {
  abuts,
  byColumn,
  cellText,
  insideBoldWord,
  type Layout,
  type Line,
  linesSize,
} from './layout.js';
import {
  ABSTRACT_HEADING,
  ABSTRACT_RUN_IN,
  bareTitle,
  type HeadingStyle,
  headingOf,
  isCaptionStart,
  isPanelLabel,
  KEYWORDS_LINE,
  REFERENCES_HEADING,
  styleOf,
  words,
} from './lines.js';
import type { Run } from './load.js';
import { references } from './references.js';

export interface PdfStructure {
  /** The abstract's parts: one untitled section, or a structured abstract's titled ones. */
  abstract: Section[];
  back: Section[];
  body: Section[];
  /** Notes set below a page's text before the reference list, by their printed labels. */
  footnotes: Footnote[];
  keywords: string[];
  references: Reference[];
  /** The title set on the first page, as inline Markdown. */
  title?: string;
}

/** Headings of a structured abstract's parts, set as small headings or bold run-in labels. */
const ABSTRACT_PART =
  /^(?:background|context|importance|introduction|aims?|objectives?|purpose|hypothes[ie]s|design|setting|participants|patients|interventions?|methods?|methodology|materials and methods|measurements|main outcome measures?|results?|findings|conclusions?|interpretation|implications|significance|case (?:presentation|report|description)|trial registration|registration|funding|evidence before this study|added value of this study|implications of all the available evidence)$/i;

interface RawSection {
  depth?: number;
  /** The heading as inline Markdown, its superscripts and subscripts kept. */
  heading: string;
  lines: Line[];
  sections: RawSection[];
  style: HeadingStyle;
  /** The heading's plain text, which its name is matched on. */
  title: string;
}

interface AbstractPart {
  lines: Line[];
  title?: string;
}

/** The document's parts as lines, before they become blocks. */
interface Collected {
  abstract: AbstractPart[];
  /** The size the abstract text is set in. */
  abstractSize?: number;
  /** Lines read as front matter, in reading order. */
  front: Line[];
  keywords: string[];
  /** Footnote lines, in reading order. */
  notes: Line[];
  references?: RawSection;
  roots: RawSection[];
}

/** The lines of the zones {@link footnoteZones} finds, sorted by what they hold. */
interface NoteLines {
  /** First-page front matter set like a note (affiliations, correspondence, a licence): dropped. */
  front: Set<Line>;
  /** Footnotes: zones opening with a label. */
  notes: Set<Line>;
}

/** Text a first-page note zone holds when it is front matter: an affiliation, an address, a licence. */
const FRONT_NOTE =
  /\b(?:universit|institut|department|faculty|school of|hospital|cent(?:re|er)\b|college|laborator|e-?mail|correspondence)|@|©|creative commons|licen[cs]e|open access/i;

/**
 * Split the document into its parts. Everything before the abstract or the first
 * section heading is the byline and publisher front matter, and is not kept.
 */
export function structure(layout: Layout, ctx: PdfContext): PdfStructure {
  const title = titleOf(layout.lines, layout.bodySize);
  const notes = noteLines(layout);
  let parts = collect(layout, title.lines, notes, false);
  const hasNoBody = () => parts.roots.every((raw) => raw === parts.references || isBackMatter(raw));
  // No body section heading was recognized as one, only back matter: fall back to taking
  // any heading as the first.
  if (hasNoBody()) parts = collect(layout, title.lines, notes, true);
  // Prose with no section heading before the reference list (a conference report, an
  // editorial) was all read as front matter: from its first prose line on, it is an
  // untitled opening section, the lines taken as an unlabeled abstract left out.
  if (hasNoBody()) {
    const adopted = new Set(parts.abstract.flatMap((part) => part.lines));
    const rest = parts.front.filter((line) => !adopted.has(line));
    const start = rest.findIndex(
      (line) => Math.abs(line.size - layout.bodySize) <= 0.3 && !line.bold && words(line.text) >= 5,
    );
    if (start !== -1)
      parts.roots.unshift({
        heading: '',
        lines: rest.slice(start),
        sections: [],
        style: { bold: false, size: 0, upper: false },
        title: '',
      });
  }
  if (!parts.references) ctx.diag.warn('structure-inferred', 'No reference list heading was found');

  const result: PdfStructure = {
    abstract: [],
    back: [],
    body: [],
    footnotes: footnotesOf(parts.notes),
    keywords: parts.keywords,
    references: [],
    ...(title.text && { title: title.text }),
  };
  for (const part of parts.abstract) {
    const blocks = flow(part.lines, layout, ctx, parts.abstractSize);
    if (blocks.length === 0 && !part.title) continue;
    // Parts of the one abstract a PDF has: `abstract-1-<m>`, outside the IDs `toSections` reserves.
    const id = issueId(ctx.sectionIds, undefined, `abstract-1-${result.abstract.length + 1}`);
    result.abstract.push({
      blocks,
      id,
      kind: 'body',
      sections: [],
      ...(part.title && { title: escapeInline(part.title) }),
    });
  }
  let afterReferences = false;
  for (const raw of parts.roots) {
    if (raw === parts.references) {
      result.references = references(raw.lines, layout);
      afterReferences = true;
      continue;
    }
    const kind: SectionKind | undefined =
      kindFromTitle(bareTitle(raw.title)) ?? (afterReferences ? 'appendix' : undefined);
    const section = convert(raw, kind ?? 'body', layout, ctx);
    if (section) (kind ? result.back : result.body).push(section);
  }
  return result;
}

/**
 * The title, as inline Markdown: the largest text of several words on the first page, in
 * the runs set at that size and the superscripts and subscripts between them.
 */
function titleOf(lines: Line[], bodySize: number): { lines: Set<Line>; text?: string } {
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
  const sized = (run: Run | undefined): run is Run =>
    run !== undefined && Math.abs(run.size - size) <= 0.6;
  // A label set beside the title ("OPEN") or a footnote mark on it is another size, opening
  // or closing its line; a run of another size abutting title-size runs on both sides is a
  // superscript or subscript in the title (`N⁶-Methyladenosine`).
  const inTitle = (cell: Run[]) =>
    cell.filter((run, i) => {
      const [before, after] = [cell[i - 1], cell[i + 1]];
      return (
        sized(run) || (sized(before) && sized(after) && abuts(before, run) && abuts(run, after))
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

/**
 * Note zones sorted by their first line. A zone opening with a label holds footnotes,
 * unless on the first page it names an institution, an address, or a licence: that, and
 * any unlabelled zone on the first page, is front matter. An unlabelled zone on a later
 * page (back matter set small, a table's cells) stays where it is read.
 */
function noteLines(layout: Layout): NoteLines {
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
 * zone per column: footnotes, affiliations, a correspondence address, a licence statement.
 */
function footnoteZones(lines: Line[], bodySize: number): Line[][] {
  const small = (line: Line) => line.size < bodySize - 0.3;
  const found: Line[][] = [];
  for (const column of byColumn(lines).values()) {
    let start = column.length;
    while (
      start > 0 &&
      small(column[start - 1] as Line) &&
      !headingOf(column[start - 1] as Line, bodySize)
    )
      start--;
    // A column set entirely in small type (IEEE's abstract beside the opening section) has
    // footnotes only below its last gap; a figure caption's column has none.
    if (start === 0 && !column.some(isCaptionStart)) start = belowLastGap(column);
    const zone = column.slice(start);
    const [first] = column;
    const [top] = zone;
    if (!first || !top || zone.some(isCaptionStart)) continue;
    const previous = column[start - 1];
    if (previous && previous.y - top.y <= 1.6 * Math.max(previous.size, top.size)) continue;
    const above = lines.filter(
      (line) =>
        line.page === first.page &&
        !small(line) &&
        (first.column === -1 || line.column === first.column || line.column === -1),
    );
    const floor = smallest(above.map((line) => line.y));
    if (zone.every((line) => line.y < floor)) found.push(zone);
  }
  return found;
}

/** Footnote lines as notes: each label opens one, which runs on over the lines after it. */
function footnotesOf(lines: Line[]): Footnote[] {
  const notes: { label: string; texts: string[] }[] = [];
  for (const line of lines) {
    const found = noteLabel(line);
    if (found) notes.push({ label: found.label, texts: [found.text] });
    else notes.at(-1)?.texts.push(lineMarkdown(line));
  }
  return notes.flatMap(({ label, texts }) => {
    const text = joinLines(texts.filter(Boolean));
    return text ? [{ label, text }] : [];
  });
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

/** An abstract set without a heading: the longest run of same-style lines in the front matter. */
function unlabeledAbstract(front: Line[], bodySize: number): Line[] {
  const blocks: Line[][] = [];
  for (const line of front) {
    const block = blocks.at(-1);
    const last = block?.at(-1);
    const gap = last ? last.y - line.y : 0;
    const continues =
      last &&
      last.page === line.page &&
      last.column === line.column &&
      Math.abs(last.size - line.size) <= 0.3 &&
      last.bold === line.bold &&
      gap > 0 &&
      gap <= line.size * 1.8;
    if (block && continues) block.push(line);
    else blocks.push([line]);
  }
  const count = (block: Line[]) => words(block.map((line) => line.text).join(' '));
  const [best] = blocks
    .filter((block) => (block[0]?.size ?? 0) >= bodySize * 0.85)
    .sort((a, b) => count(b) - count(a));
  return best && count(best) >= 50 ? best : [];
}

/**
 * A heading's lines as inline Markdown, read as the body is, but with no emphasis when every
 * run is italic: then the italics are the heading's style, not a word's.
 */
function headingMarkdown(lines: Line[]): string {
  const italic = lines.every((line) =>
    line.cells.flat().every((run) => run.italic || !run.text.trim()),
  );
  const upright = (line: Line): Line => ({
    ...line,
    cells: line.cells.map((cell) => cell.map((run) => ({ ...run, italic: false }))),
  });
  return lines.map((line) => lineMarkdown(italic ? upright(line) : line)).join(' ');
}

/**
 * The bold runs opening a line that goes on in regular type, as plain text and as inline
 * Markdown, and the rest of the line. A regular run inside a bold word (a ligature or
 * apostrophe in another font) does not end it.
 */
function leadingLabel(line: Line): { heading: string; label: string; rest: Line } | undefined {
  const [first = [], ...others] = line.cells;
  const count = first.findIndex(
    (run, index) => !run.bold && run.text.trim() !== '' && !insideBoldWord(first, index),
  );
  if (count <= 0) return;
  const head = first.slice(0, count);
  const cells = [first.slice(count), ...others];
  return {
    heading: headingMarkdown([{ ...line, cells: [head] }]),
    label: cellText(head),
    rest: { ...line, cells, text: cells.map(cellText).join(' ') },
  };
}

/** A structured abstract's run-in label (`Background`, `Case presentation:`), and the rest of the line. */
function abstractLabel(line: Line): { rest: Line; title: string } | undefined {
  const found = leadingLabel(line);
  const title = found?.label.replace(/[.:]$/, '').trim();
  if (
    !found ||
    !title ||
    words(title) > 5 ||
    !(ABSTRACT_PART.test(title) || /[.:]$/.test(found.label))
  )
    return;
  return { rest: found.rest, title };
}

/** A run-in subsection heading: a bold label ending in a full stop that opens a paragraph (`Sampling locations.`). */
function runInHeading(
  line: Line,
  previous: Line | undefined,
): { heading: string; rest: Line; title: string } | undefined {
  if ((previous && !/[.!?:]["”’)]?$/.test(previous.text)) || isCaptionStart(line)) return;
  const found = leadingLabel(line);
  if (
    !found ||
    !/[.:]$/.test(found.label) ||
    words(found.label) > 10 ||
    !/^(?:(?:\d{1,2}\.)*\d{1,2}\.?\s+)?\p{Lu}/u.test(found.label)
  )
    return;
  return {
    heading: found.heading,
    rest: found.rest,
    title: found.label.replace(/[.:]$/, '').trim(),
  };
}

/**
 * A bold label naming back matter that opens a line inside the reference list
 * (`Conflict of Interest:`): end matter set after the last entry with no heading of its
 * own. The label ends in a colon and holds no comma or initials, so a bold author name
 * opening an entry (`Funder DC:`, `Funder, D. C.:`) stays in the list.
 */
function backMatterLabel(line: Line): { heading: string; rest: Line; title: string } | undefined {
  const found = leadingLabel(line);
  if (
    !found ||
    !/:$/.test(found.label) ||
    words(found.label) > 6 ||
    /,|\b\p{Lu}{1,3}\.?:?$|\b\p{Lu}\./u.test(found.label)
  )
    return;
  const title = found.label.replace(/:$/, '').trim();
  return kindFromTitle(title) ? { heading: found.heading, rest: found.rest, title } : undefined;
}

/**
 * Walk the lines once, sorting each into the front matter (dropped), the abstract, the
 * keywords, or a section. `lenient` lets any heading end the front matter, for papers
 * whose section headings are neither numbered nor named the usual way.
 */
function collect(layout: Layout, title: Set<Line>, notes: NoteLines, lenient: boolean): Collected {
  const { bodySize, lines } = layout;
  const edges = columnEdges(lines, bodySize);
  const front: Line[] = [];
  const out: Collected = { abstract: [], front, keywords: [], notes: [], roots: [] };
  const stack: RawSection[] = [];
  const partTitles = new Set<string>();
  // Widened so the checks below see the moves `startBody` makes.
  let state = 'front' as 'front' | 'abstract' | 'body';
  let inReferences = false;

  const bodySized = (line: Line) => Math.abs(line.size - bodySize) <= 0.3;
  // An abstract set in its own size ends where body-size text begins.
  const distinctAbstract = () =>
    out.abstractSize !== undefined && Math.abs(out.abstractSize - bodySize) >= 0.5;
  const addPart = (partTitle?: string) => {
    out.abstract.push({ lines: [], ...(partTitle && { title: partTitle }) });
    if (partTitle) partTitles.add(partTitle.toLowerCase());
  };
  const addAbstract = (line: Line) => {
    // A short bold line of its own inside the abstract titles its next part, unless the
    // abstract itself is set in bold.
    if (
      line.bold &&
      !out.abstract.at(-1)?.lines.at(-1)?.bold &&
      words(line.text) <= 5 &&
      !/[.,;]$/.test(line.text) &&
      out.abstract.at(-1)?.lines.length !== 0
    ) {
      addPart(line.text.replace(/:$/, '').trim());
      return;
    }
    const label = abstractLabel(line);
    if (label) addPart(label.title);
    else if (out.abstract.length === 0) addPart();
    out.abstract.at(-1)?.lines.push(label?.rest ?? line);
    out.abstractSize ??= line.size;
  };
  // Leaving the front matter with no abstract found: look back for one set without a heading.
  const adoptUnlabeled = () => {
    if (state !== 'front' || out.abstract.length > 0) return;
    const found = unlabeledAbstract(front, bodySize);
    if (found.length > 0) {
      out.abstract.push({ lines: found });
      out.abstractSize = (found[0] as Line).size;
    }
  };
  const startBody = () => {
    adoptUnlabeled();
    state = 'body';
  };
  const bodyLine = (line: Line) => {
    if (inReferences) {
      out.references?.lines.push(line);
      return;
    }
    if (stack.length === 0)
      placeSection(
        {
          heading: '',
          lines: [],
          sections: [],
          style: { bold: false, size: 0, upper: false },
          title: '',
        },
        out.roots,
        stack,
      );
    stack.at(-1)?.lines.push(line);
  };
  // The line being read.
  let current = 0;
  // Whether body text follows each line before the reference list or a back-matter heading,
  // filled from the last line back on first use, so many run-in labels stay one pass.
  let bodyAfter: boolean[] | undefined;
  const bodyFollows = (index: number) => {
    if (!bodyAfter) {
      bodyAfter = new Array<boolean>(lines.length).fill(false);
      for (let j = lines.length - 2; j >= 0; j--) {
        const next = lines[j + 1] as Line;
        const name = bareTitle(next.text.trim());
        bodyAfter[j] =
          !(words(name) <= 8 && (REFERENCES_HEADING.test(name) || kindFromTitle(name))) &&
          ((bodySized(next) && words(next.text) >= 5) || (bodyAfter[j + 1] ?? false));
      }
    }
    return bodyAfter[index] ?? false;
  };
  const open = (section: RawSection) => {
    if (!out.references && REFERENCES_HEADING.test(bareTitle(section.title))) {
      // The reference list stands at the top level whatever its heading style.
      out.references = section;
      out.roots.push(section);
      stack.length = 0;
      inReferences = true;
      return;
    }
    // Back matter (acknowledgements, data availability) never sits inside a body section. A
    // run-in label (`Funding:`) can open a paragraph of the body, so it leaves the body only
    // when set smaller than the body with no body text after it, as MDPI sets its back
    // matter: a sidebar beside the body (`Publisher’s Note:`, PLOS's `Funding:`) stays.
    if (
      inReferences ||
      (isBackMatter(section) &&
        stack.some((ancestor) => !isBackMatter(ancestor)) &&
        (!section.style.runIn ||
          ((section.lines[0]?.size ?? bodySize) < bodySize - 0.3 && !bodyFollows(current))))
    ) {
      inReferences = false;
      stack.length = 0;
    }
    placeSection(section, out.roots, stack);
  };

  // Lines set above the title (a journal banner, the article type) are never the article's own.
  let beforeTitle = title.size > 0;
  for (let i = 0; i < lines.length; i++) {
    current = i;
    const line = lines[i] as Line;
    if (title.has(line)) beforeTitle = false;
    if (beforeTitle || title.has(line)) continue;
    // Below the reference list's heading, small lines closing a column are its entries, and
    // after it they are end matter (`backMatterLabel`).
    if (!out.references && notes.front.has(line)) continue;
    if (!out.references && notes.notes.has(line)) {
      out.notes.push(line);
      continue;
    }

    const keywords = KEYWORDS_LINE.exec(line.text);
    if (keywords && out.keywords.length === 0 && !out.references && line.page <= 2) {
      // A keyword list runs on over the following lines until it ends with a full stop or a gap.
      const texts = [line.text.slice(keywords[0].length)];
      for (let last = line; i + 1 < lines.length && !/\.$/.test(joinLines(texts)); ) {
        const next = lines[i + 1] as Line;
        const gap = last.y - next.y;
        if (
          next.page !== last.page ||
          next.column !== last.column ||
          Math.abs(next.size - last.size) > 0.3 ||
          gap <= 0 ||
          gap > next.size * 1.7 ||
          headingOf(next, bodySize)
        )
          break;
        texts.push(next.text);
        last = next;
        i++;
      }
      out.keywords = joinLines(texts)
        .split(/\s*[;,·•]\s*/)
        .map((keyword) => keyword.replace(/\.$/, '').trim())
        .filter(Boolean);
      adoptUnlabeled();
      if (state === 'abstract') state = 'front';
      continue;
    }

    // A figure's panel labels set above its panels (`A) Pathway`, then `B)`) are its lettering.
    const heading = isPanelLabel(line, lines[i + 1]) ? undefined : headingOf(line, bodySize);
    if (heading) {
      const bare = bareTitle(line.text.trim());
      const style = styleOf(line, line.text.trim());
      const atBodySize = line.size >= bodySize - 0.3;
      if (
        ABSTRACT_HEADING.test(bare) &&
        out.abstract.length === 0 &&
        !out.references &&
        line.page <= 3
      ) {
        state = 'abstract';
        continue;
      }
      // Inside the reference list only a heading as prominent as its own, or a numbered or named one, ends it.
      if (
        inReferences &&
        out.references &&
        !heading.strong &&
        outranks(out.references.style, style)
      ) {
        bodyLine(line);
        continue;
      }
      if (state === 'front' && !lenient) {
        if (out.abstract.length === 0 && !atBodySize && ABSTRACT_PART.test(bare)) {
          state = 'abstract';
          addPart(bare);
          continue;
        }
        if (!(heading.strong && atBodySize)) {
          front.push(line);
          continue;
        }
      }
      if (state === 'abstract') {
        const lower = bare.toLowerCase();
        const structured = partTitles.size > 0;
        const empty = out.abstract.every((part) => part.lines.length === 0);
        const isPart =
          !atBodySize ||
          (!heading.depth &&
            ABSTRACT_PART.test(bare) &&
            !partTitles.has(lower) &&
            (empty || (structured && lower !== 'introduction'))) ||
          (structured && !heading.strong && line.bold && words(bare) <= 5);
        if (isPart) {
          addPart(bare);
          continue;
        }
      }
      if (state !== 'body') startBody();

      // A heading wrapped over several lines: each further line has the same style, and the
      // line before it stopped only because the next word would not fit.
      const headingLines = [line];
      for (
        let last = line, next = lines[i + 1];
        next && (line.bold || line.size > bodySize + 0.9);
        last = next, next = lines[i + 1]
      ) {
        const joins =
          next.page === last.page &&
          next.size === last.size &&
          next.bold === last.bold &&
          !headingOf(next, bodySize)?.strong &&
          words(next.text) <= 12 &&
          !/[.:]$/.test(last.text.trim()) &&
          last.y - next.y < last.size * 1.6 &&
          !CAPTION_START.test(next.text) &&
          wrapped(last, next, edges);
        if (!joins) break;
        headingLines.push(next);
        i++;
      }
      open({
        heading: headingMarkdown(headingLines),
        lines: [],
        sections: [],
        style,
        title: headingLines.map((part) => part.text.trim()).join(' '),
        ...(heading.depth && { depth: heading.depth }),
      });
      continue;
    }

    if (state === 'front') {
      const runIn = ABSTRACT_RUN_IN.exec(line.text);
      if (runIn && out.abstract.length === 0) {
        state = 'abstract';
        // The rest of the line runs on from its label, so it never titles a part of its own.
        addPart();
        addAbstract({
          ...line,
          cells: trimCells(line, runIn[0]),
          text: line.text.slice(runIn[0].length),
        });
      } else if (
        out.abstract.length > 0 &&
        bodySized(line) &&
        !line.bold &&
        words(line.text) >= 5
      ) {
        // Body text after the abstract with no heading of its own: an untitled opening section.
        startBody();
        bodyLine(line);
      } else {
        front.push(line);
      }
      continue;
    }
    if (state === 'abstract') {
      if (distinctAbstract() && bodySized(line) && words(line.text) >= 5) {
        startBody();
        bodyLine(line);
      } else {
        addAbstract(line);
      }
      continue;
    }
    // Back matter's bold labels (`Conceptualization:`, `Funding:`) are its text, not subsections.
    // Inside the reference list only a back-matter label opens a section, ending the list:
    // the line before it usually ends in a DOI, so its punctuation is not checked.
    const inBackMatter = stack.some((ancestor) => !ancestor.style.runIn && isBackMatter(ancestor));
    const runIn = inReferences
      ? backMatterLabel(line)
      : inBackMatter
        ? undefined
        : runInHeading(line, stack.at(-1)?.lines.at(-1));
    if (runIn) {
      const number = /^((?:\d{1,2}\.)*\d{1,2})\.?\s/.exec(runIn.title)?.[1];
      const style = { ...styleOf(line, runIn.title), bold: true, runIn: true };
      open({
        heading: runIn.heading,
        lines: [runIn.rest],
        sections: [],
        style,
        title: runIn.title,
        ...(number && { depth: number.split('.').length }),
      });
      continue;
    }
    bodyLine(line);
  }
  return out;
}

/** Where each page column's text ends on the right: the furthest reach of most of its body lines. */
function columnEdges(lines: Line[], bodySize: number): Map<string, number> {
  const rights = new Map<string, number[]>();
  for (const line of lines) {
    if (Math.abs(line.size - bodySize) > 0.6) continue;
    for (const key of [`${line.page}:${line.column}`, `${line.page}:*`]) {
      const values = rights.get(key);
      if (values) values.push(line.right);
      else rights.set(key, [line.right]);
    }
  }
  return new Map(
    [...rights].map(([key, values]) => [
      key,
      values.sort((a, b) => a - b)[Math.floor(values.length * 0.9)] ?? 0,
    ]),
  );
}

/** Whether `line` ended only because the first word of `next` would not fit before its column's edge. */
function wrapped(line: Line, next: Line, edges: Map<string, number>): boolean {
  const edge =
    edges.get(`${line.page}:${line.column}`) ?? edges.get(`${line.page}:*`) ?? line.right;
  const firstWord = next.text.split(/\s+/)[0] ?? '';
  const wordWidth = ((next.right - next.x) * firstWord.length) / Math.max(1, next.text.length);
  return line.right + wordWidth + line.size * 0.25 >= edge - line.size * 0.5;
}

/**
 * Whether a heading in style `a` ranks above one in style `b`: larger; or as large and
 * bold where the other is not; or in capitals where the other is not; or on its own line
 * where the other runs in.
 */
function outranks(a: HeadingStyle, b: HeadingStyle): boolean {
  if (Math.abs(a.size - b.size) > 0.4) return a.size > b.size;
  if (a.bold !== b.bold) return a.bold;
  if (a.upper !== b.upper) return a.upper;
  return !a.runIn && !!b.runIn;
}

/** Whether a section is back matter by its heading (acknowledgements, funding, data availability). */
function isBackMatter(raw: RawSection): boolean {
  return kindFromTitle(bareTitle(raw.title)) !== undefined;
}

/** Nest a section by its depth (from numbering) or, unnumbered, by its heading style. */
function placeSection(section: RawSection, roots: RawSection[], stack: RawSection[]): void {
  const above = (a: RawSection, b: RawSection) =>
    a.depth !== undefined && b.depth !== undefined ? a.depth < b.depth : outranks(a.style, b.style);
  while (stack.length > 0 && !above(stack.at(-1) as RawSection, section)) stack.pop();
  const parent = stack.at(-1);
  (parent ? parent.sections : roots).push(section);
  stack.push(section);
}

function convert(
  raw: RawSection,
  kind: SectionKind,
  layout: Layout,
  ctx: PdfContext,
): Section | undefined {
  const printed = splitSectionNumber(raw.heading.replace(/[.:]$/, ''), undefined);
  const id = issueId(ctx.sectionIds, undefined, `s${ctx.sectionIds.size + 1}`);
  // Back matter set smaller than the body keeps its text: small means small for this section.
  const blocks = flow(
    raw.lines,
    layout,
    ctx,
    Math.min(layout.bodySize, linesSize(raw.lines) || layout.bodySize),
  );
  const sections = raw.sections
    .map((sub) => convert(sub, kind, layout, ctx))
    .filter((s) => s !== undefined);
  if (blocks.length === 0 && sections.length === 0 && !printed.title) {
    ctx.sectionIds.delete(id);
    return;
  }
  return {
    blocks,
    id,
    kind,
    ...(printed.label && { label: printed.label }),
    sections,
    ...(printed.title && { title: printed.title }),
  };
}
