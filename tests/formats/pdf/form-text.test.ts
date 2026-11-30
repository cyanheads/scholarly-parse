/**
 * @fileoverview Text a form XObject draws outside its box is hidden; text inside it, and
 * text in fonts the page also draws outside forms, is kept.
 * @module tests/formats/pdf/form-text.test
 */
import { describe, expect, it } from 'vitest';
import { type FormOps, hiddenFormText } from '../../../src/formats/pdf/form-text.js';

const OPS: FormOps = {
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  restore: 11,
  save: 10,
  setFont: 37,
  transform: 12,
};

/** A page that sets `F1` itself, then a form translated by (100, 400) with a 200 × 100 box that sets `F2`. */
const PAGE: [number, unknown[]][] = [
  [OPS.setFont, ['F1', 10]],
  [OPS.save, []],
  [OPS.transform, [1, 0, 0, 1, 100, 400]],
  [OPS.paintFormXObjectBegin, [null, [0, 0, 200, 100]]],
  [OPS.setFont, ['F2', 10]],
  [OPS.paintFormXObjectEnd, []],
  [OPS.restore, []],
];

describe('hiddenFormText', () => {
  const hidden = hiddenFormText(
    PAGE.map(([fn]) => fn),
    PAGE.map(([, args]) => args),
    OPS,
  );

  it('hides a form-only font outside the form’s box, mapped to the page', () => {
    expect(hidden?.('F2', 120, 200)).toBe(true);
    expect(hidden?.('F2', 350, 450)).toBe(true);
  });

  it('keeps text inside the box, and fonts the page draws outside forms', () => {
    expect(hidden?.('F2', 150, 450)).toBe(false);
    expect(hidden?.('F1', 120, 200)).toBe(false);
  });

  it('has nothing to hide on a page without forms', () => {
    expect(hiddenFormText([OPS.setFont], [['F1', 10]], OPS)).toBeUndefined();
  });
});
