/**
 * @fileoverview The limits a PDF is read within. Kept apart from `load.ts`, whose types come
 * from the optional `unpdf` peer: `parse.ts` names these in its public types, and a caller's
 * type check must not need the peer.
 * @module src/formats/pdf/read-budgets
 */

/** Document-wide limits on what is read. */
export interface ReadBudgets {
  /** Read no further page once the operator lists read pass this many entries in all. */
  maxOperators: number;
  maxPages: number;
  /** Characters across the text items read; the item that reaches it is cut. */
  maxTextChars: number;
  /** Text items read, blank and skipped ones included. */
  maxTextItems: number;
}
