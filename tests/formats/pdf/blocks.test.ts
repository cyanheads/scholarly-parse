/**
 * @fileoverview A section's lines as blocks where figures stand inside its text: a sentence
 * a figure interrupts is one paragraph, put together in time linear in the lines.
 * @module tests/formats/pdf/blocks.test
 */
import { describe, expect, it } from 'vitest';
import { flow } from '../../../src/formats/pdf/blocks.js';
import type { PdfContext } from '../../../src/formats/pdf/context.js';
import type { Line } from '../../../src/formats/pdf/layout.js';
import { expectLinear } from '../../linear.js';

/** Lines 40 pt apart, so each is a block of its own; one opening with a label is a caption. */
function linesOf(texts: string[]): Line[] {
  return texts.map((text, i): Line => {
    const y = -40 * i;
    const run = { bold: false, italic: false, math: false, size: 10, text, width: 400, x: 72, y };
    const line = { bold: false, cells: [[run]], column: 0, math: 0, page: 1, right: 472, size: 10 };
    return { ...line, text, x: 72, y, ...(text.startsWith('Figure') && { caption: 'start' }) };
  });
}

function blocksOf(lines: Line[]): string[] {
  const ctx = { figureImages: new Map() } as unknown as PdfContext;
  return flow(lines, { bodySize: 10, lineGap: 12, lines, printed: new Set() }, ctx).map((block) =>
    block.type === 'paragraph' ? block.text : `[${'label' in block ? block.label : block.type}]`,
  );
}

describe('a section’s blocks', () => {
  it('joins a sentence that figures interrupt, ahead of the figures', () => {
    const texts = [
      'It grew',
      'Figure 1. A',
      'Figure 2. B',
      'each week',
      'Figure 3. C',
      'until May.',
    ];
    expect(blocksOf(linesOf(texts))).toEqual([
      'It grew each week until May.',
      '[Figure 1]',
      '[Figure 2]',
      '[Figure 3]',
    ]);
  });

  it('keeps apart what no figure interrupts, a sentence that ended, and one that starts', () => {
    const texts = [
      'It grew',
      'each week',
      'Figure 1. A',
      'Later it shrank.',
      'Figure 2. B',
      'in May',
    ];
    expect(blocksOf(linesOf(texts))).toEqual([
      'It grew',
      'each week',
      '[Figure 1]',
      'Later it shrank.',
      '[Figure 2]',
      'in May',
    ]);
  });

  it('joins a sentence in time linear in the figures that interrupt it', async () => {
    const interrupted = (n: number) =>
      linesOf(Array.from({ length: n }, (_, i) => (i % 2 ? `Figure ${i}. A` : 'and it grew')));
    await expectLinear(interrupted, blocksOf, { from: 1_000, to: 64_000 });
  });
});
