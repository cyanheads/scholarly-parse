/**
 * @fileoverview `ScholarlyDocument` → plain text: the Markdown rendering with its markup
 * removed. The Markdown this package emits comes from a small, known set of constructs,
 * so removing them is exact rather than a general Markdown parse. Code and TeX come out
 * as written: a code span loses its backticks, inline math keeps its dollars, and a code
 * or display-math block loses its fence lines. Every construct is read in one pass, so a
 * run of openers that nothing closes costs time in proportion to its length.
 * @module src/render/text
 */
import type { ScholarlyDocument } from '../model/document.js';
import { markdownLines } from './lines.js';
import { type MarkdownOptions, toMarkdown } from './markdown.js';
import { readInline } from './read-inline.js';

/** Render a document as plain text. Options are the same as for Markdown. */
export function toText(document: ScholarlyDocument, options: MarkdownOptions = {}): string {
  const lines: string[] = [];
  // A list marker from a dropped opening fence, for the block's first line.
  let marker = '';
  // The last list marker left on a line of its own by a dropped image, and that line.
  let bare: { line: number; marker: string } | undefined;
  /** A line's prefix, with the bare marker moved to it when the line goes on in that item. */
  const prefix = (kept: string): string => {
    if (!bare) return kept;
    const { line, marker: opened } = bare;
    bare = undefined;
    if (kept.length < opened.length || /\S/.test(kept.slice(0, opened.length))) return kept;
    lines.length = line;
    return opened + kept.slice(opened.length);
  };
  for (const { kept, kind, rest } of markdownLines(toMarkdown(document, options))) {
    if (kind === 'open') {
      const opened = prefix(kept);
      marker = /\S/.test(opened) ? opened : '';
      continue;
    }
    if (kind === 'text') {
      if (!rest || TABLE_RULE.test(rest)) {
        lines.push(rest ? '' : kept);
      } else if (FIGURE_IMAGE.test(rest)) {
        // Plain text has no images, so a figure's goes and its caption stays.
        const opened = prefix(kept);
        if (/\S/.test(opened)) bare = { line: lines.length, marker: opened };
        lines.push(opened.trimEnd());
      } else {
        lines.push(prefix(kept) + stripInline(rest.replace(HEADING, '')));
      }
      continue;
    }
    if (kind === 'verbatim') lines.push((marker || kept) + rest);
    else if (marker) lines.push(marker.trimEnd());
    marker = '';
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** A table's rule row. */
const TABLE_RULE = /^\|\s*-{3}/;

const HEADING = /^#{1,6}\s+/;

/** A line holding one image and nothing else: a figure's. */
const FIGURE_IMAGE = /^!\[(?!formula\]).*\]\(https?:[^\s()]*\)$/i;

/**
 * Inline Markdown this package emits → plain text, as GFM reads it ({@link readInline}):
 * code span content and inline math as written, a link's text, a formula's image as its
 * marker, emphasis markers removed in the pairs GFM forms, and one with no partner left in
 * place.
 */
export function stripInline(markdown: string): string {
  return readInline(markdown).text;
}
