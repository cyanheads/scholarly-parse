/**
 * @fileoverview State one PDF parse carries through its passes: diagnostics, the section
 * IDs already issued, the figures' pictures, and the table budget.
 * @module src/formats/pdf/context
 */
import type { DiagnosticsCollector } from '../../model/diagnostics.js';
import type { GridBudget } from '../../model/table-grid.js';
import type { Line } from './layout.js';

export interface PdfContext {
  diag: DiagnosticsCollector;
  /** The addresses of each figure's pictures, by its caption's first line. */
  figureImages: ReadonlyMap<Line, string[]>;
  /** What the document's tables may still hold. */
  gridBudget: GridBudget;
  /** Section IDs issued so far (`issueId`). */
  sectionIds: Set<string>;
}
