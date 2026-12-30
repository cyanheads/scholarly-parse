/**
 * @fileoverview One walk over a document's lines in reading order, sorting each into the
 * front matter, the abstract, the keywords, a footnote, the reference list, or a section of
 * the body, by the headings and labels it meets.
 * @module src/formats/pdf/collect
 */
import { kindFromTitle } from '../../model/section-kinds.js';
import type { NoteLines } from './footnotes.js';
import { type Opening, openingOf, type TextSizes, unheadedText } from './front-matter.js';
import { joinLines, trimCells } from './inline.js';
import { type Layout, type Line, MARGIN_COLUMN, pageTextSizes } from './layout.js';
import type { PrintedWords } from './line-breaks.js';
import { headingOf, isPanelLabel, styleOf, words } from './lines.js';
import { runningLines } from './reference-list.js';
import { abstractLabel, backMatterLabel, headingMarkdown, runInHeading } from './run-in-labels.js';
import {
  ABSTRACT_HEADING,
  ABSTRACT_PART,
  ABSTRACT_RUN_IN,
  bareTitle,
  keywordsLabel,
  REFERENCES_HEADING,
} from './section-names.js';
import {
  isBackMatter,
  nestParts,
  outranks,
  placeSection,
  type RawSection,
  rejoinParts,
  untitled,
} from './section-tree.js';
import {
  type ColumnEdges,
  columnEdges,
  printedHeading,
  proseInHeadingType,
} from './wrapped-headings.js';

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
  /** Whether no heading or label named the abstract. */
  unlabeled: boolean;
}

/** What is known of a document's lines before they are walked. */
interface Reading {
  edges: ColumnEdges;
  /** The index of the line opening a reference list set under no heading. */
  listStart?: number;
  /** The size of each page's text where it is larger than the body's. */
  pageSizes: Map<number, number>;
  /** Lines of text set in a heading's type. */
  prose: Set<Line>;
  sizes: TextSizes;
}

/**
 * Sort the lines into the front matter (dropped), the abstract, the keywords, and sections.
 * A paper that names no abstract can leave its introduction unnamed too, and the front
 * matter then runs on to the first heading of the body, so what was read as front matter
 * is searched for the introduction, and the lines are walked again with its place known.
 */
export function collect(
  layout: Layout,
  title: Set<Line>,
  notes: NoteLines,
  listStart?: number,
): Collected {
  const { bodySize, lines } = layout;
  const pageSizes = pageTextSizes(lines, bodySize);
  const sizeAt = (line: Line) => pageSizes.get(line.page) ?? bodySize;
  const edges = columnEdges(lines, sizeAt);
  const sizes = { at: sizeAt, body: bodySize };
  const prose = proseInHeadingType(lines, sizeAt, edges);
  const reading = { edges, pageSizes, prose, sizes, ...(listStart !== undefined && { listStart }) };
  const found = walk(layout, title, notes, reading);
  if (!found.unlabeled) return found;
  let opening: Opening | undefined = openingOf(found.front, sizes);
  // Only back matter and the reference list were read as sections: the body is under no heading.
  if (!opening.body)
    opening = found.roots.every((raw) => raw === found.references || isBackMatter(raw))
      ? unheadedText(found.front, sizes)
      : undefined;
  return opening ? walk(layout, title, notes, reading, opening) : found;
}

/** One walk over the lines, whose body opens at `opening` where the paper names no part before it. */
function walk(
  layout: Layout,
  title: Set<Line>,
  notes: NoteLines,
  { edges, listStart, pageSizes, prose, sizes }: Reading,
  opening?: Opening,
): Collected {
  const { bodySize, lines } = layout;
  const sizeAt = sizes.at;
  const front: Line[] = [];
  const out: Collected = {
    abstract: [],
    front,
    keywords: [],
    notes: [],
    roots: [],
    unlabeled: false,
  };
  const stack: RawSection[] = [];
  const partTitles = new Set<string>();
  // Widened so the checks below see the moves `startBody` makes.
  let state = 'front' as 'front' | 'abstract' | 'body';
  let inReferences = false;
  // The document's running heads, found once the reference list begins.
  let running: Set<Line> | undefined;

  const bodySized = (line: Line) => Math.abs(line.size - bodySize) <= 0.3;
  // A line in the type of the abstract's text, or the first under its heading, is more of it.
  const inAbstractType = (line: Line) => {
    const text = out.abstract.at(-1)?.lines[0];
    return !line.bold && (!text || (!text.bold && Math.abs(text.size - line.size) <= 0.3));
  };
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
      !line.caption &&
      !out.abstract.at(-1)?.lines.at(-1)?.bold &&
      words(line.text) <= 5 &&
      !/[.,;]$/.test(line.text) &&
      out.abstract.at(-1)?.lines.length !== 0
    ) {
      addPart(line.text.replace(/:$/, '').trim());
      return;
    }
    const label = line.caption ? undefined : abstractLabel(line);
    if (label) addPart(label.title);
    else if (out.abstract.length === 0) addPart();
    out.abstract.at(-1)?.lines.push(label?.rest ?? line);
    out.abstractSize ??= line.size;
  };
  // Leaving the front matter with no abstract found: look back for one set without a heading.
  const adoptUnlabeled = () => {
    if (state !== 'front' || out.abstract.length > 0) return;
    out.unlabeled = true;
    for (const line of (opening ?? openingOf(front, sizes)).abstract) addAbstract(line);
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
    if (stack.length === 0) placeSection(untitled([]), out.roots, stack);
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
          j + 1 !== listStart &&
          !(words(name) <= 8 && (REFERENCES_HEADING.test(name) || kindFromTitle(name))) &&
          ((bodySized(next) && words(next.text) >= 5) || (bodyAfter[j + 1] ?? false));
      }
    }
    return bodyAfter[index] ?? false;
  };
  // The reference list stands at the top level whatever its heading style.
  const openReferences = (section: RawSection) => {
    out.references = section;
    out.roots.push(section);
    stack.length = 0;
    inReferences = true;
  };
  const open = (section: RawSection) => {
    if (!out.references && REFERENCES_HEADING.test(bareTitle(section.title))) {
      openReferences(section);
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

  // Read the keyword list the line `at` opens, and return how many lines it holds: 0 where it
  // opens none, or one was read before.
  const readKeywords = (at: number): number => {
    const line = lines[at] as Line;
    const label = keywordsLabel(line.text, { inProse: state === 'body' });
    if (label === undefined || out.keywords.length > 0) return 0;
    const list = keywordLines(lines, at, sizeAt(line));
    out.keywords = keywordsOf(list, label, layout.printed);
    return list.length;
  };

  // Lines set above the title (a journal banner, the article type) are never the article's own.
  // A margin column is read there too, and only its keywords are.
  let beforeTitle = title.size > 0;
  for (let i = 0; i < lines.length; i++) {
    current = i;
    const line = lines[i] as Line;
    if (title.has(line)) beforeTitle = false;
    if (beforeTitle || title.has(line)) {
      if (line.column === MARGIN_COLUMN) i += Math.max(0, readKeywords(i) - 1);
      continue;
    }
    if (line === opening?.body) startBody();
    if (i === listStart) {
      startBody();
      // As prominent as a bold line of the list's own size, so only such a line ends it.
      openReferences(untitled([], { bold: true, italic: false, size: line.size, upper: false }));
    }
    // Below the reference list's heading, small lines closing a column are its entries, and
    // after it they are end matter (`backMatterLabel`).
    if (!out.references && notes.front.has(line)) continue;
    if (!out.references && notes.notes.has(line)) {
      out.notes.push(line);
      continue;
    }

    const keywordCount = !out.references && line.page <= 2 ? readKeywords(i) : 0;
    if (keywordCount > 0) {
      i += keywordCount - 1;
      adoptUnlabeled();
      if (state === 'abstract') state = 'front';
      continue;
    }

    // A running head is no entry's text, and would end the list where it reads as a heading.
    if (inReferences) {
      running ??= runningLines(lines);
      if (running.has(line)) continue;
      // A page of larger text after the list (a supplement set as a manuscript) is no part of it.
      const listSize = out.references?.lines[0]?.size ?? Number.POSITIVE_INFINITY;
      if (pageSizes.has(line.page) && Math.min(line.size, sizeAt(line)) >= listSize + 0.9)
        inReferences = false;
    }

    // A figure's panel labels set above its panels (`A) Pathway`, then `B)`) are its lettering.
    const heading =
      prose.has(line) || isPanelLabel(line, lines[i + 1])
        ? undefined
        : headingOf(line, sizeAt(line));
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
      // Inside the reference list only a heading as prominent as its own, or a named one, ends
      // it: a number and capitals alone are an entry's (`63. UCHIDA E, OGUCHI K.`) or the tail
      // of a wrapped DOI (`07 PMID: 18426888`).
      const named = heading.strong && (!heading.depth || kindFromTitle(bare) !== undefined);
      if (inReferences && out.references && !named && outranks(out.references.style, style)) {
        bodyLine(line);
        continue;
      }
      if (state === 'front') {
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
      if (state === 'abstract' && !heading.strong && inAbstractType(line)) {
        addAbstract(line);
        continue;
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

      const heads = printedHeading(lines, i, sizeAt(line), edges);
      i += heads.lines.length - 1;
      open({
        heading: headingMarkdown(heads.lines, layout.printed),
        lines: heads.rest ? [heads.rest] : [],
        sections: [],
        style: { ...style, ...(heads.rest && { runIn: true }) },
        title: joinLines(
          heads.lines.map((part) => part.text.trim()),
          layout.printed,
        ),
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
      open({
        heading: runIn.heading,
        lines: [runIn.rest],
        sections: [],
        // The line's slope is its text's as much as the label's.
        style: { ...styleOf(line, runIn.title), bold: true, italic: false, runIn: true },
        title: runIn.title,
        ...(number && { depth: number.split('.').length }),
      });
      continue;
    }
    bodyLine(line);
  }
  // A paper with no section at all never left its front matter.
  out.unlabeled ||= out.abstract.length === 0;
  out.roots = nestParts(rejoinParts(out.roots, out.references), out.references);
  return out;
}

/**
 * The keywords in a list's lines, the first of which opens with `label`: parted by the marks
 * between them, or by lines in a margin column that sets one under another below the label
 * with no mark (Elsevier).
 */
function keywordsOf(list: Line[], label: string, printed: PrintedWords): string[] {
  const [first = '', ...rest] = list.map((line) => line.text);
  const opening = first.slice(label.length);
  const isStacked =
    list[0]?.column === MARGIN_COLUMN && !opening && !rest.some((text) => /[;·•]|,$/.test(text));
  const keywords = isStacked ? rest : joinLines([opening, ...rest], printed).split(/\s*[;,·•]\s*/);
  return keywords.map((keyword) => keyword.replace(/\.$/, '').trim()).filter(Boolean);
}

/** The lines of the keyword list opening at `lines[at]`: it runs on until it ends with a full stop or a gap. */
function keywordLines(lines: Line[], at: number, bodySize: number): Line[] {
  const list = [lines[at] as Line];
  for (let next = lines[at + 1]; next; next = lines[at + list.length]) {
    const last = list.at(-1) as Line;
    const gap = last.y - next.y;
    if (
      /\.$/.test(last.text) ||
      next.page !== last.page ||
      next.column !== last.column ||
      Math.abs(next.size - last.size) > 0.3 ||
      gap <= 0 ||
      gap > next.size * 1.7 ||
      headingOf(next, bodySize)
    )
      break;
    list.push(next);
  }
  return list;
}
