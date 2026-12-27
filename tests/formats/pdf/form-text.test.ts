/**
 * @fileoverview Text drawn outside its clip is hidden: past its form's box, wherever other
 * forms' boxes lie, or past a clip path. Text that reaches into the clip, and text in a font
 * the page also sets unclipped, is kept.
 * @module tests/formats/pdf/form-text.test
 */
import { describe, expect, it } from 'vitest';
import { type FormOps, hiddenFormText } from '../../../src/formats/pdf/form-text.js';
import { expectLinear } from '../../linear.js';

/** pdf.js's codes, with `endGroup`, which the module ignores. */
const OPS: FormOps & { endGroup: number } = {
  beginGroup: 76,
  clip: 29,
  constructPath: 91,
  endGroup: 77,
  eoClip: 30,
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

/** The page's test, taking the bottom left corner of a run 40 pt wide and 10 pt tall. */
function test(ops: Op[]) {
  const hidden = hiddenFormText(
    ops.map(([fn]) => fn),
    ops.map(([, args]) => args),
    OPS,
  );
  return (
    hidden &&
    ((font: string, x: number, y: number) =>
      hidden(font, { bottom: y, left: x, right: x + 40, top: y + 10 }))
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

  it('keeps text that starts outside the box and reaches into it', () => {
    expect(hidden?.('F2', 70, 450)).toBe(false);
    expect(hidden?.('F2', 150, 395)).toBe(false);
    expect(hidden?.('F2', 55, 450)).toBe(true);
    expect(hidden?.('F2', 150, 385)).toBe(true);
  });

  it('hides text outside its own form’s box though another form’s box holds the place', () => {
    const two = test([
      ...PAGE,
      [OPS.paintFormXObjectBegin, [null, [100, 200, 300, 300]]],
      [OPS.setFont, ['F3', 10]],
      [OPS.paintFormXObjectEnd, []],
    ]);
    expect(two?.('F3', 150, 450)).toBe(true);
    expect(two?.('F2', 150, 250)).toBe(true);
    expect(two?.('F3', 150, 250)).toBe(false);
    expect(two?.('F2', 150, 450)).toBe(false);
  });

  it('keeps a font two forms set wherever either form’s box shows it', () => {
    const shared = test([
      ...PAGE,
      [OPS.paintFormXObjectBegin, [null, [100, 200, 300, 300]]],
      [OPS.setFont, ['F2', 10]],
      [OPS.paintFormXObjectEnd, []],
    ]);
    expect(shared?.('F2', 150, 250)).toBe(false);
    expect(shared?.('F2', 150, 450)).toBe(false);
    expect(shared?.('F2', 150, 600)).toBe(true);
  });

  it('hides text a form inside another draws past the outer form’s box', () => {
    const nested = test([
      [OPS.paintFormXObjectBegin, [null, [0, 0, 200, 100]]],
      [OPS.paintFormXObjectBegin, [null, [0, 0, 200, 300]]],
      [OPS.setFont, ['F2', 10]],
      [OPS.paintFormXObjectEnd, []],
      [OPS.paintFormXObjectEnd, []],
    ]);
    expect(nested?.('F2', 50, 50)).toBe(false);
    expect(nested?.('F2', 50, 200)).toBe(true);
  });

  it('hides all of a form whose box lies outside the form around it', () => {
    const apart = test([
      [OPS.paintFormXObjectBegin, [null, [0, 0, 60, 100]]],
      [OPS.paintFormXObjectBegin, [null, [70, 0, 200, 100]]],
      [OPS.setFont, ['F2', 10]],
      [OPS.paintFormXObjectEnd, []],
      [OPS.paintFormXObjectEnd, []],
    ]);
    expect(apart?.('F2', 45, 50)).toBe(true);
    expect(apart?.('F2', 100, 50)).toBe(true);
  });

  it('hides text outside a clip path, and none in a font set before the clip', () => {
    const clipped = test([
      [OPS.setFont, ['F1', 10]],
      [OPS.save, []],
      [OPS.clip, []],
      [OPS.constructPath, [0, [null], [100, 100, 200, 200]]],
      [OPS.setFont, ['F2', 10]],
      [OPS.restore, []],
    ]);
    expect(clipped?.('F2', 120, 150)).toBe(false);
    expect(clipped?.('F2', 120, 300)).toBe(true);
    expect(clipped?.('F1', 120, 300)).toBe(false);
  });

  it('keeps text under a clip path pdf.js gives no usable bounds', () => {
    const unbounded = test([
      [OPS.clip, []],
      [OPS.constructPath, [0, [null], [Number.NaN, Number.NaN, Number.NaN, Number.NaN]]],
      [OPS.setFont, ['F2', 10]],
    ]);
    expect(unbounded?.('F2', 120, 300)).toBe(false);
  });

  it('keeps a font set under more clips than it is judged by', () => {
    const boxes = (count: number): Op[] =>
      Array.from({ length: count }, (_, i): Op[] => [
        [OPS.paintFormXObjectBegin, [null, [i, 0, i + 1, 1]]],
        [OPS.setFont, ['F2', 10]],
        [OPS.paintFormXObjectEnd, []],
      ]).flat();
    expect(test(boxes(500))?.('F2', 120, 300)).toBe(true);
    expect(test(boxes(501))).toBeUndefined();
  });

  it('judges a page of hidden runs under as many clips in linear time', async () => {
    // Each font is set under as many clips as it is judged by, and none of them shows its runs.
    const font = (i: number) => `F${Math.floor(i / 500)}`;
    await expectLinear(
      (n) =>
        Array.from({ length: n }, (_, i): Op[] => [
          [OPS.paintFormXObjectBegin, [null, [i, 0, i + 1, 1]]],
          [OPS.setFont, [font(i), 10]],
          [OPS.paintFormXObjectEnd, []],
        ]).flat(),
      (ops) => {
        const clipped = test(ops);
        for (let i = 0; i < ops.length / 3; i++)
          if (!clipped?.(font(i), 0, 300)) throw new Error(`Run ${i} is not hidden`);
      },
      { from: 2_000, to: 128_000 },
    );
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
