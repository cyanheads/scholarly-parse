/**
 * @fileoverview Text a form XObject draws outside its box is hidden; text inside it, and
 * text in fonts the page also draws outside forms or in forms no box clips, is kept.
 * @module tests/formats/pdf/form-text.test
 */
import { describe, expect, it } from 'vitest';
import { type FormOps, hiddenFormText } from '../../../src/formats/pdf/form-text.js';

/** pdf.js's codes, with `endGroup`, which the module ignores. */
const OPS: FormOps & { endGroup: number } = {
  beginGroup: 76,
  endGroup: 77,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  restore: 11,
  save: 10,
  setFont: 37,
  setGState: 9,
  transform: 12,
};

type Op = [number, unknown[]];

/** A page that sets `F1` itself, then a form translated by (100, 400) with a 200 × 100 box that sets `F2`. */
const PAGE: Op[] = [
  [OPS.setFont, ['F1', 10]],
  [OPS.save, []],
  [OPS.transform, [1, 0, 0, 1, 100, 400]],
  [OPS.paintFormXObjectBegin, [null, [0, 0, 200, 100]]],
  [OPS.setFont, ['F2', 10]],
  [OPS.paintFormXObjectEnd, []],
  [OPS.restore, []],
];

function test(ops: Op[]) {
  return hiddenFormText(
    ops.map(([fn]) => fn),
    ops.map(([, args]) => args),
    OPS,
  );
}

describe('hiddenFormText', () => {
  const hidden = test(PAGE);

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

  it('reads a transparency group’s box from the beginGroup pdf.js sets before its form', () => {
    const group = test([
      ...PAGE,
      [OPS.beginGroup, [{ bbox: [0, 0, 300, 300], matrix: null }]],
      [OPS.paintFormXObjectBegin, [null, null]],
      [OPS.setFont, ['F3', 10]],
      [OPS.paintFormXObjectEnd, []],
      [OPS.endGroup, []],
    ]);
    expect(group?.('F3', 72, 200)).toBe(false);
    expect(group?.('F3', 72, 600)).toBe(true);
  });

  it('keeps a font drawn in a form without a box', () => {
    const unboxed = test([
      ...PAGE,
      [OPS.paintFormXObjectBegin, [null, null]],
      [OPS.setFont, ['F3', 10]],
      [OPS.paintFormXObjectEnd, []],
    ]);
    expect(unboxed?.('F3', 72, 600)).toBe(false);
  });

  it('has nothing to hide when the page sets the form’s font through an ExtGState', () => {
    const gs = test([
      [
        OPS.setGState,
        [
          [
            ['LW', 1],
            ['Font', ['F2', 10]],
          ],
        ],
      ],
      ...PAGE,
    ]);
    expect(gs).toBeUndefined();
  });

  it('places later boxes right after a form restores more than it saved', () => {
    const unbalanced = test([
      [OPS.transform, [1, 0, 0, 1, 300, 300]],
      [OPS.save, []],
      [
        OPS.paintFormXObjectBegin,
        [
          [1, 0, 0, 1, 100, 100],
          [0, 0, 10, 10],
        ],
      ],
      [OPS.restore, []],
      [OPS.paintFormXObjectEnd, []],
      [OPS.restore, []],
      [OPS.paintFormXObjectBegin, [null, [0, 0, 50, 50]]],
      [OPS.setFont, ['F2', 10]],
      [OPS.paintFormXObjectEnd, []],
    ]);
    expect(unbalanced?.('F2', 310, 310)).toBe(false);
    expect(unbalanced?.('F2', 10, 10)).toBe(true);
  });
});
