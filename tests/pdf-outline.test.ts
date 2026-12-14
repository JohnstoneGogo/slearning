import test from 'node:test';
import assert from 'node:assert/strict';
import { publicPdfOutline, readPdfOutline } from '../src/lib/pdf-outline';

const storedOutline = {
  total_pages: 12,
  total_minutes: 42,
  outline_source: 'bookmarks',
  flat: [
    {
      id: 1,
      title: 'Contents',
      level: 1,
      start_page: 1,
      end_page: 2,
      words: 300,
      minutes: 1,
      category: { key: 'short', label: 'Quick read', hint: 'Under 5 min' },
      excerpt: 'Public table of contents.',
    },
    {
      id: 2,
      title: 'Chapter One',
      level: 1,
      start_page: 3,
      end_page: 7,
      words: 7000,
      minutes: 39,
      category: { key: 'medium', label: 'About an hour', hint: '30-59 min' },
      excerpt: 'A private section excerpt.',
    },
  ],
};

test('public PDF preview exposes the table-of-contents section and the first content section', () => {
  const result = publicPdfOutline(storedOutline, true);
  assert.equal(result?.flat.length, 2);
  assert.equal(result?.flat[0].title, 'Contents');
  assert.equal(result?.flat[1].title, 'Chapter One');
  assert.equal(result?.total_minutes, 40); // 1 + 39
  // excerpt of the first content section is intentionally included (it is a teaser)
  assert.equal(JSON.stringify(result).includes('Chapter One'), true);
});

test('public PDF preview does not expose sections beyond the first content section', () => {
  const threeSection = {
    ...storedOutline,
    flat: [
      ...storedOutline.flat,
      { id: 3, title: 'Chapter Two', level: 1, start_page: 8, end_page: 12, words: 5000, minutes: 28,
        category: { key: 'medium', label: 'About an hour', hint: '30-59 min' }, excerpt: 'Secret chapter.' },
    ],
  };
  const result = publicPdfOutline(threeSection, true);
  assert.equal(result?.flat.length, 2);
  assert.equal(JSON.stringify(result).includes('Secret chapter'), false);
});

test('non-preview PDF outlines are not exposed publicly', () => {
  assert.equal(publicPdfOutline(storedOutline, false), null);
});

test('invalid stored outline data is treated as unavailable', () => {
  assert.equal(readPdfOutline({ ...storedOutline, flat: [] }), null);
  assert.equal(readPdfOutline({ total_minutes: 10, flat: [{ title: 'Missing category' }] }), null);
  // A section with no valid page range cannot be the first content section;
  // but if it is the only non-ToC section it still appears in the public outline
  // because publicPdfOutline only requires at least one previewable section.
  // A completely empty flat array returns null from readPdfOutline before we get there.
  assert.equal(publicPdfOutline({ ...storedOutline, flat: [] }, true), null);
});
