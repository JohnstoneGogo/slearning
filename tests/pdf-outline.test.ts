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

test('public PDF preview exposes only the table-of-contents section', () => {
  assert.deepEqual(publicPdfOutline(storedOutline, true), {
    total_minutes: 1,
    flat: [storedOutline.flat[0]],
  });
  assert.equal(JSON.stringify(publicPdfOutline(storedOutline, true)).includes('Chapter One'), false);
  assert.equal(JSON.stringify(publicPdfOutline(storedOutline, true)).includes('private section excerpt'), false);
});

test('non-preview PDF outlines are not exposed publicly', () => {
  assert.equal(publicPdfOutline(storedOutline, false), null);
});

test('invalid stored outline data is treated as unavailable', () => {
  assert.equal(readPdfOutline({ ...storedOutline, flat: [] }), null);
  assert.equal(readPdfOutline({ total_minutes: 10, flat: [{ title: 'Missing category' }] }), null);
  assert.equal(publicPdfOutline({ ...storedOutline, flat: [storedOutline.flat[1]] }, true), null);
});
