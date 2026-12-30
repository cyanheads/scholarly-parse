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
import { isTextImage, readInline } from './read-inline.js';

/** Render a document as plain text. Options are the same as for Markdown. */
export function toText(document: ScholarlyDocument, options: MarkdownOptions = {}): string {
  const lines: string[] = [];
  // A list marker from a dropped opening fence, for the block's first line.
  let marker = '';
  // The last list marker left on a line of its own by a dropped image, and that line.
  let bare: { line: number; marker: string } | undefined;
  // Whether an image's line was just dropped: the blank line after it goes too.
  let dropped = false;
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
    if (dropped) {
      dropped = false;
      if (kind === 'text' && !rest) continue;
    }
    if (kind === 'open') {
      const opened = prefix(kept);
      marker = /\S/.test(opened) ? opened : '';
      continue;
    }
    if (kind === 'text') {
      if (!rest || TABLE_RULE.test(rest)) {
        lines.push(rest ? '' : kept);
      } else if (isFigureImage(rest)) {
        // Plain text has no images, so a figure's goes and its caption stays.
        const opened = prefix(kept);
        if (/\S/.test(opened)) {
          bare = { line: lines.length, marker: opened };
          lines.push(opened.trimEnd());
        } else {
          dropped = true;
        }
      } else {
        // GFM takes the escape off a row's pipes before it reads the cells, in code and TeX too.
        const line = TABLE_ROW.test(rest) ? rest.replaceAll('\\|', '|') : rest.replace(HEADING, '');
        lines.push(prefix(kept) + stripInline(line));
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

/** A table's row: any other text that starts with a pipe has it escaped. */
const TABLE_ROW = /^\| /;

const HEADING = /^#{1,6}\s+/;

/** True for a line holding one image and nothing else, a figure's: one set in the text keeps its marker. */
function isFigureImage(line: string): boolean {
  if (!line.startsWith('![')) return false;
  const [image] = readInline(line).images;
  return (
    image?.start === 1 && image.end === line.length && !isTextImage(line, image.start, image.close)
  );
}

/**
 * Inline Markdown this package emits → plain text, as GFM reads it ({@link readInline}):
 * code span content and inline math as written, a link's text, a picture set in the text as
 * its marker, emphasis markers removed in the pairs GFM forms, and one with no partner left in
 * place.
 */
export function stripInline(markdown: string): string {
  return readInline(markdown).text;
}
