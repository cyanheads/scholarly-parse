/**
 * @fileoverview `inlineImages`: where each picture lands in the text, which bytes count as
 * a picture, what stays a link, and how a window of a long document is read.
 * @module tests/render/images.test
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Block, ScholarlyDocument } from '../../src/model/document.js';
import {
  type ContentPart,
  inlineImages,
  type MarkdownImage,
  toMarkdown,
} from '../../src/render/index.js';
import { listFixtures } from '../corpus/fixtures.js';
import { gfmMarkup } from '../gfm.js';
import { expectLinear } from '../linear.js';

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const PNG_BASE64 = 'iVBORw0KGgo=';

function markdownOf(blocks: Block[]): string {
  const document: ScholarlyDocument = {
    abstracts: [],
    back: [],
    body: [{ blocks, id: 's1', kind: 'body', sections: [] }],
    diagnostics: { quality: 'structured', unhandled: [], warnings: [] },
    floats: [],
    footnotes: [],
    format: 'html',
    metadata: {},
    references: [],
  };
  return toMarkdown(document);
}

/** The text of the parts, joined. */
function textOf(parts: ContentPart[]): string {
  return parts.map((part) => (part.type === 'text' ? part.text : '')).join('');
}

/** Each part as its text, or as `<label>` for a picture. */
function outline(parts: ContentPart[]): string[] {
  return parts.map((part) => (part.type === 'text' ? part.text : `<${part.alt}>`));
}

describe('inlineImages', () => {
  it('puts each picture right after its link, and changes no text', async () => {
    const markdown = markdownOf([
      { text: 'Cells grew.', type: 'paragraph' },
      { caption: 'Growth.', href: 'https://a.co/F1.jpg', label: 'Figure 1.', type: 'figure' },
      { text: 'Then they stopped.', type: 'paragraph' },
    ]);
    const parts = await inlineImages(markdown, async () => PNG);
    expect(parts).toEqual([
      { text: 'Cells grew.\n\n![Figure 1](https://a.co/F1.jpg)', type: 'text' },
      {
        alt: 'Figure 1',
        data: PNG_BASE64,
        mimeType: 'image/png',
        type: 'image',
        url: 'https://a.co/F1.jpg',
      },
      { text: '\n\n**Figure 1.** Growth.\n\nThen they stopped.\n', type: 'text' },
    ]);
    expect(textOf(parts)).toBe(markdown);
  });

  it('puts the picture of a formula inside its sentence', async () => {
    const markdown = 'where ![formula](https://a.co/e1.gif) is the rate.\n';
    expect(outline(await inlineImages(markdown, () => PNG))).toEqual([
      'where ![formula](https://a.co/e1.gif)',
      '<formula>',
      ' is the rate.\n',
    ]);
  });

  it('leaves the image of a formula inside a link a link', async () => {
    const markdown = 'By [Eq. ![formula](https://a.co/e1.gif)](https://a.co/eq1), it holds.\n';
    expect(outline(await inlineImages(markdown, () => PNG))).toEqual([markdown]);
  });

  it('finds images in quotes and lists, and in no code, math, or escaped text', async () => {
    const figure = (n: number): Block => ({
      href: `https://a.co/${n}.png`,
      label: `Figure ${n}`,
      type: 'figure',
    });
    const markdown = markdownOf([
      { blocks: [figure(1)], type: 'quote' },
      { items: [[{ text: 'One.', type: 'paragraph' }, figure(2)]], ordered: true, type: 'list' },
      { text: '![Figure 3](https://a.co/3.png)', type: 'code' },
      { tex: '![Figure 4](https://a.co/4.png)', type: 'formula' },
      { text: 'Run `![formula](https://a.co/5.png)` now.', type: 'paragraph' },
      { text: 'Stop\\![Figure 6](https://a.co/6.png)', type: 'paragraph' },
      figure(7),
    ]);
    const asked: string[] = [];
    const parts = await inlineImages(markdown, ({ alt }) => {
      asked.push(alt);
      return PNG;
    });
    expect(asked).toEqual(['Figure 1', 'Figure 2', 'Figure 7']);
    expect(textOf(parts)).toBe(markdown);
  });

  it('asks for the address and label as the document has them', async () => {
    const url = 'https://a.co/f?a=1&copy;=2&p=$x(1)';
    const markdown = markdownOf([{ href: url, label: 'Fig. [S1]*', type: 'figure' }]);
    const asked: MarkdownImage[] = [];
    await inlineImages(markdown, (image) => {
      asked.push(image);
      return;
    });
    expect(asked).toEqual([{ alt: 'Fig. [S1]*', url: 'https://a.co/f?a=1&copy;=2&p=$x%281%29' }]);
  });

  it.each([
    ['image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]],
    ['image/jpeg', [0xff, 0xd8, 0xff, 0xe0]],
    ['image/gif', [...'GIF89a'].map((c) => c.charCodeAt(0))],
    ['image/gif', [...'GIF87a'].map((c) => c.charCodeAt(0))],
    ['image/webp', [...'RIFF\0\0\0\0WEBPVP8 '].map((c) => c.charCodeAt(0))],
  ])('names a picture %s by its bytes', async (mimeType, bytes) => {
    const parts = await inlineImages('![Figure 1](https://a.co/1)', () => Uint8Array.from(bytes));
    expect(parts[1]).toMatchObject({ mimeType, type: 'image' });
  });

  it.each([
    ['nothing', undefined],
    ['no bytes', new Uint8Array()],
    ['a challenge page', new TextEncoder().encode('<!DOCTYPE html><title>Just a moment…')],
    ['an SVG', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a TIFF', Uint8Array.of(0x49, 0x49, 0x2a, 0x00)],
    ['another RIFF file', new TextEncoder().encode('RIFF\0\0\0\0WAVEfmt ')],
  ])('leaves the link alone when the loader gives %s', async (_, bytes) => {
    const markdown = 'A.\n\n![Figure 1](https://a.co/1.png)\n\nB.\n';
    expect(await inlineImages(markdown, () => bytes)).toEqual([{ text: markdown, type: 'text' }]);
  });

  it('encodes a picture of any size', async () => {
    for (const size of [8, 9, 10, 24_576, 24_577, 100_000]) {
      const bytes = Uint8Array.from({ length: size }, (_, i) => PNG[i] ?? i % 256);
      const [, picture] = await inlineImages('![Figure 1](https://a.co/1.png)', () => bytes);
      if (picture?.type !== 'image') throw new Error(`no picture for ${size} bytes`);
      expect(picture.data).toBe(Buffer.from(bytes).toString('base64'));
    }
  });

  it('loads an address once and shows its picture once, where it first appears', async () => {
    const link = '![Figure 1](https://a.co/1.png)';
    let loads = 0;
    const parts = await inlineImages(`${link}\n\nA.\n\n${link}\n`, () => {
      loads++;
      return PNG;
    });
    expect(loads).toBe(1);
    expect(outline(parts)).toEqual([link, '<Figure 1>', `\n\nA.\n\n${link}\n`]);
  });

  it('loads in reading order, at most four at a time', async () => {
    const markdown = Array.from(
      { length: 10 },
      (_, i) => `![Figure ${i}](https://a.co/${i}.png)`,
    ).join('\n\n');
    const started: string[] = [];
    let active = 0;
    let most = 0;
    const parts = await inlineImages(markdown, async ({ alt }) => {
      started.push(alt);
      most = Math.max(most, ++active);
      await Promise.resolve();
      active--;
      return PNG;
    });
    expect(started).toEqual(Array.from({ length: 10 }, (_, i) => `Figure ${i}`));
    expect(most).toBe(4);
    expect(parts.filter((part) => part.type === 'image')).toHaveLength(10);
  });

  it('rejects with what the loader throws, and starts no more loads', async () => {
    const markdown = Array.from(
      { length: 20 },
      (_, i) => `![Figure ${i}](https://a.co/${i}.png)`,
    ).join('\n\n');
    const aborted = new Error('aborted');
    let loads = 0;
    const load = async () => {
      loads++;
      throw aborted;
    };
    await expect(inlineImages(markdown, load)).rejects.toBe(aborted);
    expect(loads).toBe(4);
  });

  it('returns no parts for no text', async () => {
    expect(await inlineImages('', () => PNG)).toEqual([]);
  });

  describe('in a window of the document', () => {
    const markdown = [
      '![Figure 1](https://a.co/1.png)',
      '$$\nx\n$$',
      '![Figure 2](https://a.co/2.png)',
      '```\n![Figure 3](https://a.co/3.png)\n```',
      '![Figure 4](https://a.co/4.png)\n',
    ].join('\n\n');

    it('gives every picture to exactly one window, wherever the cuts fall', async () => {
      for (let limit = 1; limit <= markdown.length; limit++) {
        const pages: ContentPart[] = [];
        for (let offset = 0; offset < markdown.length; offset += limit) {
          const page = await inlineImages(markdown, () => PNG, { limit, offset });
          expect(textOf(page)).toBe(markdown.slice(offset, offset + limit));
          pages.push(...page);
        }
        const pictures = pages.flatMap((part) => (part.type === 'image' ? [part.alt] : []));
        expect(pictures, `limit ${limit}`).toEqual(['Figure 1', 'Figure 2', 'Figure 4']);
      }
    });

    it('loads only the pictures the window holds', async () => {
      const asked: string[] = [];
      const offset = markdown.indexOf('$$');
      await inlineImages(markdown, ({ alt }) => void asked.push(alt), { limit: 45, offset });
      expect(asked).toEqual(['Figure 2']);
    });

    it('reads to the end without a limit, and nothing past it', async () => {
      const offset = markdown.lastIndexOf('![');
      expect(outline(await inlineImages(markdown, () => PNG, { offset }))).toEqual([
        '![Figure 4](https://a.co/4.png)',
        '<Figure 4>',
        '\n',
      ]);
      expect(await inlineImages(markdown, () => PNG, { offset: markdown.length })).toEqual([]);
    });
  });

  describe('in the corpus', () => {
    const documents = listFixtures()
      .map(({ dir, name }) => ({ name, path: join(dir, 'expected.md') }))
      .filter(({ path }) => existsSync(path))
      .map(({ name, path }) => ({ markdown: readFileSync(path, 'utf8'), name }));

    it('changes no document’s text, and finds images in many', async () => {
      let images = 0;
      for (const { markdown, name } of documents) {
        const parts = await inlineImages(markdown, () => PNG);
        expect(textOf(parts) === markdown, name).toBe(true);
        images += parts.filter(({ type }) => type === 'image').length;
      }
      expect(images).toBeGreaterThan(100);
    });

    // A test per document: reading them all with a GFM parser outlasts one test's time limit on a busy machine.
    it.each(documents.filter(({ markdown }) => markdown.includes('![')))(
      'finds the images a GFM parser finds in $name',
      async ({ markdown }) => {
        const asked: string[] = [];
        await inlineImages(markdown, ({ url }) => {
          asked.push(`image:${url}`);
          return PNG;
        });
        const rendered = gfmMarkup(markdown).filter((markup) => markup.startsWith('image:'));
        expect(asked).toEqual([...new Set(rendered)]);
      },
    );
  });

  it('takes time in proportion to hostile input', async () => {
    const shapes: ((n: number) => string)[] = [
      (n) => '!['.repeat(n),
      (n) => '![a](https://a.co/1)'.repeat(n),
      (n) => `${'!['.repeat(n)}${'](https://a.co)'.repeat(n)}`,
      (n) => '![a](https://a.co/1)\n\n$$\n'.repeat(n),
    ];
    for (const shape of shapes)
      await expectLinear(shape, (markdown) => inlineImages(markdown, () => PNG), {
        from: 500,
        to: 32_000,
      });
  });
});
