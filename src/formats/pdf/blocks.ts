/**
 * @fileoverview A section's lines as typed blocks: paragraphs split at spacing and
 * indentation, captioned figures and tables, and display equations.
 * @module src/formats/pdf/blocks
 */
import type { Block, FigureBlock, ParagraphBlock, TableBlock } from '../../model/document.js';
import { truncatedGridMessage } from '../../model/table-grid.js';
import { captionLines } from './captions.js';
import type { PdfContext } from './context.js';
import { CAPTION_START, TABLE_LABEL } from './float-labels.js';
import { joinLines, lineMarkdown, trimCells } from './inline.js';
import type { Layout, Line } from './layout.js';
import type { PrintedWords } from './line-breaks.js';
import { endsSentence, formulaOf, isCaptionStart } from './lines.js';
import { SMALL, tableGrid, tableRows } from './tables.js';

/**
 * A section's lines as blocks: paragraphs, captioned figures and tables, and formulas.
 * `textSize` is the size its running text is set in: the body's, or an abstract's own.
 */
export function flow(
  lines: Line[],
  layout: Layout,
  ctx: PdfContext,
  textSize = layout.bodySize,
): Block[] {
  const { lineGap, printed } = layout;
  const captions = captionsOf(lines);
  const tables = tableRows(lines, captions, lineGap, textSize);
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let previous: Line | undefined;
  const flush = () => {
    const text = joinLines(paragraph, printed);
    if (text) blocks.push({ text, type: 'paragraph' });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as Line;
    if (tables.claimed.has(line)) {
      previous = undefined;
      continue;
    }
    const caption = captions.get(line);
    if (caption) {
      flush();
      i += caption.length - 1;
      const block = captionBlock(line, caption.slice(1), printed);
      const [href, ...more] = ctx.figureImages.get(line) ?? [];
      if (block.type === 'figure' && href)
        Object.assign(block, { href, ...(more.length > 0 && { hrefs: [href, ...more] }) });
      const rows = tables.rows.get(line) ?? [];
      if (block.type === 'table' && rows.length > 0) {
        const grid = tableGrid(rows, ctx.gridBudget, printed);
        if (grid.truncated) {
          const message = truncatedGridMessage(block.label ?? 'Table');
          ctx.diag.warn('truncated-input', message, `page ${line.page}`);
        }
        if (grid.rows.length > 0) {
          block.rows = grid.rows;
          // A bold first row is the header.
          block.headerRows = rows[0]?.cells.flat().every((run) => run.bold || !run.text.trim())
            ? 1
            : 0;
          delete block.unextractable;
          const note = joinLines((tables.notes.get(line) ?? []).map(lineMarkdown), printed);
          if (note) block.footnotes = [note];
        }
      }
      blocks.push(block);
      previous = undefined;
      continue;
    }
    const formula = formulaOf(line);
    if (formula) {
      flush();
      blocks.push({ type: 'formula', ...formula });
      previous = undefined;
      continue;
    }
    // Text smaller than the running text, outside a caption, is figure lettering or a footnote;
    // a line without a letter or digit (a stray degree sign) is not prose either.
    if (line.size < textSize * SMALL || line.cells.length > 2 || !/[\p{L}\p{N}]/u.test(line.text)) {
      previous = undefined;
      continue;
    }
    if (previous && startsParagraph(line, previous, lineGap)) flush();
    paragraph.push(lineMarkdown(line));
    previous = line;
  }
  flush();

  return joinInterrupted(blocks, printed);
}

/**
 * The blocks with each sentence that figures or tables interrupt written as one paragraph,
 * ahead of them: a paragraph that ends no sentence goes on in the next one opening in lower
 * case, when only figures and tables stand between.
 */
function joinInterrupted(blocks: Block[], printed: PrintedWords): Block[] {
  const out: Block[] = [];
  let open: { block: ParagraphBlock; texts: string[] } | undefined;
  let interrupted = false;
  const close = () => {
    if (open && open.texts.length > 1) open.block.text = joinLines(open.texts, printed);
    open = undefined;
  };
  for (const block of blocks) {
    if (block.type === 'figure' || block.type === 'table') {
      interrupted = true;
    } else if (block.type !== 'paragraph') {
      close();
    } else if (
      open &&
      interrupted &&
      /^\p{Ll}/u.test(block.text) &&
      !endsSentence(open.texts.at(-1) ?? '')
    ) {
      open.texts.push(block.text);
      continue;
    } else {
      close();
      open = { block, texts: [block.text] };
      interrupted = false;
    }
    out.push(block);
  }
  close();
  return out;
}

/** Each caption's lines, by its first. */
function captionsOf(lines: Line[]): Map<Line, Line[]> {
  const captions = new Map<Line, Line[]>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as Line;
    if (!isCaptionStart(line)) continue;
    const caption = captionLines(lines, i);
    captions.set(line, caption);
    i += caption.length - 1;
  }
  return captions;
}

/**
 * The block of a caption that opens on `first` and runs on over `rest`. Its label is read off
 * the plain text, since a journal can set it in italics.
 */
function captionBlock(first: Line, rest: Line[], printed: PrintedWords): FigureBlock | TableBlock {
  const [opening = '', printedLabel] = CAPTION_START.exec(first.text) ?? [];
  const label = printedLabel?.replace(/\s+/g, ' ');
  const own = { ...first, cells: trimCells(first, opening) };
  const caption = joinLines([own, ...rest].map(lineMarkdown), printed);
  if (label && TABLE_LABEL.test(label)) {
    return {
      type: 'table',
      label,
      ...(caption && { caption }),
      headerRows: 0,
      rows: [],
      unextractable: 'no-rows',
    };
  }
  return { type: 'figure', ...(label && { label }), ...(caption && { caption }) };
}

/**
 * A line that ends a sentence, a superscript citation number after the stop included
 * (`…in Sweden.19`). The citation needs a stop after a non-digit, so a line ending in a
 * decimal (`p < 0.05`, `Table 1.2`) does not end one.
 */
const SENTENCE_END = /(?:(?<!\d)[.!?:]["”’)]?\d{1,3}(?:[,–-]\d{1,3})*|[.!?:]["”’)]?)$/u;

/** A list item's bullet at the start of a line. */
const BULLET = /^[•◦▪▸►‣∙●○■□]\s/u;

/**
 * A new paragraph starts after vertical space, at a bulleted line, or after a line that
 * ends a sentence when the next is indented half an em or more, or opens with a capital
 * and runs on four ems or more past it.
 */
function startsParagraph(line: Line, previous: Line, lineGap: number): boolean {
  if (BULLET.test(line.text)) return true;
  if (line.page !== previous.page || line.column !== previous.column) {
    return SENTENCE_END.test(previous.text) && /^\p{Lu}/u.test(line.text);
  }
  const gap = previous.y - line.y;
  if (gap > lineGap * 1.45 || gap < 0) return true;
  if (!SENTENCE_END.test(previous.text)) return false;
  if (line.x > previous.x + line.size * 0.5) return true;
  // A line that ends a sentence well short of the next, which opens with a capital: the
  // last line of a paragraph set without indents.
  return /^\p{Lu}/u.test(line.text) && line.right - previous.right > line.size * 4;
}
