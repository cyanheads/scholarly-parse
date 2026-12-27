/**
 * @fileoverview Text runs built by hand, for layouts a synthetic PDF cannot reproduce.
 * @module tests/formats/pdf/build-run
 */
import type { Run } from '../../../src/formats/pdf/load.js';

/** A run at 6 points a character, so `x` values line up with the text before them. */
export function run(text: string, x: number, y: number, fields: Partial<Run> = {}): Run {
  return {
    bold: false,
    italic: false,
    math: false,
    size: 12,
    text,
    width: 6 * text.length,
    x,
    y,
    ...fields,
  };
}
