/**
 * @fileoverview A letter-spaced line that spells a known heading reads as that heading, in
 * the case it was printed in and with its number; any other line is left alone.
 * @module tests/formats/pdf/letter-spacing.test
 */
import { describe, expect, it } from 'vitest';
import { respaced } from '../../../src/formats/pdf/letter-spacing.js';

describe('respaced', () => {
  it.each([
    ['R E F E R E N C E S', 'REFERENCES'],
    ['AU T H O R CO N T R I B U T I O N S', 'AUTHOR CONTRIBUTIONS'],
    ['A u t h o r C o n t r i b u t i o n s', 'Author Contributions'],
    ['2 | M A T E R I A L S A N D M E T H O D S', '2 MATERIALS AND METHODS'],
    ['A P P E N D I X 1', 'APPENDIX 1'],
  ])('reads %s as %s', (text, heading) => {
    expect(respaced(text)).toBe(heading);
  });

  it.each([
    ['plain words', 'The results are shown below'],
    ['fewer than four pieces', 'R E F'],
    ['spaced letters that spell no heading', 'A B C D E F'],
  ])('leaves %s alone', (_, text) => {
    expect(respaced(text)).toBeUndefined();
  });
});
