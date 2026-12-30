/**
 * @fileoverview State one LaTeXML parse carries: diagnostics, footnotes, issued section
 * IDs, the table budget, the base URL relative image paths resolve against, and what the
 * block walk has learned about each element.
 * @module src/formats/latexml/context
 */
import type { DiagnosticsCollector } from '../../model/diagnostics.js';
import type { FigureBlock, Footnote, TableBlock } from '../../model/document.js';
import type { GridBudget } from '../../model/table-grid.js';

export interface LatexmlContext {
  baseUrl: string | undefined;
  /** Whether a block sits below each element the walk has asked about, read once per element. */
  blockHolders: WeakMap<Element, boolean>;
  /** Tables made of a caption alone, waiting for the rows set beside it. */
  captionTables: Set<TableBlock>;
  diag: DiagnosticsCollector;
  footnotes: Footnote[];
  /** What the document's tables may still repeat and hold. */
  gridBudget: GridBudget;
  /** Figures made of pictures set in the text, which a caption right after them can claim. */
  looseFigures: WeakSet<FigureBlock>;
  /** Drawings already warned of. */
  reportedDrawings: WeakSet<Element>;
  sectionIds: Set<string>;
}

/**
 * Elements that are page furniture, not paper content. arXiv injects a hidden "Report
 * issue" button after most paragraphs, inside the article element.
 */
export const SKIP_TAGS: ReadonlySet<string> = new Set([
  'button',
  'dialog',
  'form',
  'input',
  'label',
  'nav',
  'noscript',
  'script',
  'style',
  'template',
]);
