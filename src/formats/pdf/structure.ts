/**
 * @fileoverview Lines in reading order → the document's parts. A PDF carries no markup,
 * so the parts are read from presentation: the title from size, the front matter and
 * abstract from where the first section heading falls, the section tree from heading
 * size, weight, case, and numbering, and footnotes from small type below a page's text.
 * @module src/formats/pdf/structure
 */
import type { Footnote, Reference, Section, SectionKind } from '../../model/document.js';
import { issueId } from '../../model/section-ids.js';
import { kindFromTitle, splitSectionNumber } from '../../model/section-kinds.js';
import { escapeInline } from '../../render/escape.js';
import { flow } from './blocks.js';
import { linesSize } from './body-type.js';
import { collect } from './collect.js';
import type { PdfContext } from './context.js';
import { footnotesOf, noteLines } from './footnotes.js';
import { titleOf } from './front-matter.js';
import type { Layout, Line } from './layout.js';
import { words } from './lines.js';
import { unheadedList } from './reference-numbers.js';
import { references } from './references.js';
import { bareTitle } from './section-names.js';
import type { RawSection } from './section-tree.js';

interface PdfStructure {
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

/**
 * Split the document into its parts. Everything before the abstract or the first
 * section heading is the byline and publisher front matter, and is not kept.
 */
export function structure(layout: Layout, ctx: PdfContext): PdfStructure {
  const title = titleOf(layout.lines, layout.bodySize);
  const notes = noteLines(layout);
  let parts = collect(layout, title.lines, notes);
  // No heading opened a reference list: look for one set under none.
  const listStart = parts.references
    ? undefined
    : unheadedList(layout.lines, new Set([...notes.front, ...notes.notes]));
  if (listStart !== undefined) parts = collect(layout, title.lines, notes, listStart);
  if (!parts.references) ctx.diag.warn('structure-inferred', 'No reference list heading was found');

  const result: PdfStructure = {
    abstract: [],
    back: [],
    body: [],
    footnotes: footnotesOf(parts.notes, layout.printed),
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
 * A section's lines as the parts to read apart, each with the size its running text is set
 * in. Where a section holds prose at the body's size, that size is the body's up to its last
 * such line, so a short section that is mostly a table in small type is not read at the
 * table's size. Prose set smaller after it (back matter, methods) is read at its own, up to
 * the first caption: a float and what follows it are read at the body's.
 */
function partsBySize(lines: Line[], bodySize: number): { lines: Line[]; size: number }[] {
  const isProse = (some: Line[]) =>
    some.reduce((sum, line) => sum + words(line.text), 0) >= 5 * some.length;
  const atBodySize = (line: Line) =>
    line.cells.length === 1 && !line.caption && line.size >= bodySize - 0.3;
  const ownSize = (some: Line[]) => Math.min(bodySize, linesSize(some) || bodySize);
  if (!lines.some((line) => atBodySize(line) && isProse([line])))
    return [{ lines, size: ownSize(lines) }];
  const end = lines.findLastIndex(atBodySize) + 1;
  const caption = lines.findIndex((line, at) => at >= end && line.caption);
  const floats = caption < 0 ? lines.length : caption;
  const rest = lines.slice(end, floats);
  // A table whose header is set at the body's size goes on after it: its rows are no prose. An
  // interview's line numbers and speakers stand apart too, but on fewer than half its lines.
  const inTable = 2 * rest.filter((line) => line.cells.length > 1).length > rest.length;
  if (rest.length < 2 || inTable || !isProse(rest)) return [{ lines, size: bodySize }];
  return [
    { lines: lines.slice(0, end), size: bodySize },
    { lines: rest, size: ownSize(rest) },
    { lines: lines.slice(floats), size: bodySize },
  ];
}

/** A raw section and those under it as the model's, or undefined for one that holds nothing. */
function convert(
  raw: RawSection,
  kind: SectionKind,
  layout: Layout,
  ctx: PdfContext,
): Section | undefined {
  const printed = splitSectionNumber(raw.heading.replace(/[.:]$/, ''), undefined);
  const id = issueId(ctx.sectionIds, undefined, `s${ctx.sectionIds.size + 1}`);
  const blocks = partsBySize(raw.lines, layout.bodySize).flatMap((part) =>
    flow(part.lines, layout, ctx, part.size),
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
