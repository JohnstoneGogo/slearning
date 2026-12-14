import assert from 'node:assert/strict';
import test from 'node:test';
import { canReadSectionPage, isTableOfContentsSection, firstContentSectionIndex, publicPreviewSectionIndices } from '../src/lib/section-access';
import { nextPdfPageToPreload, parsePdfPageScale } from '../src/lib/pdf-render-options';

const makeSection = (id: number, title: string, start_page?: number, end_page?: number) => ({
  id, title, level: 1, minutes: 5,
  category: { key: 'reading', label: 'Reading', hint: '' },
  ...(start_page !== undefined ? { start_page } : {}),
  ...(end_page !== undefined ? { end_page } : {}),
});

test('only table-of-contents pages are readable in a public preview', () => {
  assert.equal(isTableOfContentsSection('Contents'), true);
  assert.equal(isTableOfContentsSection(' Table  Of Contents '), true);
  assert.equal(isTableOfContentsSection('Chapter 1: Introduction'), false);
  assert.equal(canReadSectionPage(false, true, 3, 3, 4), true);
  assert.equal(canReadSectionPage(false, false, 7, 7, 24), false);
});

test('account activation grants access to pages in any section', () => {
  assert.equal(canReadSectionPage(false, false, 12, 12, 18), false);
  assert.equal(canReadSectionPage(true, false, 12, 12, 18), true);
});

test('section page requests outside the stored range are rejected', () => {
  assert.equal(canReadSectionPage(false, true, 2, 3, 4), false);
  assert.equal(canReadSectionPage(false, true, 5, 3, 4), false);
  assert.equal(canReadSectionPage(false, true, 3.5, 3, 4), false);
});

// ── firstContentSectionIndex ──

test('firstContentSectionIndex skips the ToC and returns the first real section', () => {
  const flat = [
    makeSection(1, 'Contents', 1, 2),
    makeSection(2, 'Introduction', 3, 10),
    makeSection(3, 'Chapter 1', 11, 20),
  ];
  assert.equal(firstContentSectionIndex(flat), 1);
});

test('firstContentSectionIndex returns 0 when there is no ToC', () => {
  const flat = [
    makeSection(1, 'Introduction', 1, 8),
    makeSection(2, 'Chapter 1', 9, 20),
  ];
  assert.equal(firstContentSectionIndex(flat), 0);
});

test('firstContentSectionIndex skips sections without a valid page range', () => {
  const flat = [
    makeSection(1, 'Contents', 1, 2),
    makeSection(2, 'No pages'),          // no start_page / end_page
    makeSection(3, 'Chapter 1', 5, 15),
  ];
  assert.equal(firstContentSectionIndex(flat), 2);
});

test('firstContentSectionIndex returns -1 when all sections are ToC or have no page range', () => {
  const flat = [
    makeSection(1, 'Table of Contents', 1, 2),
    makeSection(2, 'No pages'),
  ];
  assert.equal(firstContentSectionIndex(flat), -1);
});

// ── publicPreviewSectionIndices ──

test('publicPreviewSectionIndices includes both the ToC index and the first content index', () => {
  const flat = [
    makeSection(1, 'Contents', 1, 2),
    makeSection(2, 'Introduction', 3, 10),
    makeSection(3, 'Chapter 1', 11, 20),
  ];
  const indices = publicPreviewSectionIndices(flat);
  assert.deepEqual([...indices].sort(), [0, 1]);
});

test('publicPreviewSectionIndices includes only the first content section when there is no ToC', () => {
  const flat = [
    makeSection(1, 'Introduction', 1, 8),
    makeSection(2, 'Chapter 1', 9, 20),
  ];
  const indices = publicPreviewSectionIndices(flat);
  assert.deepEqual([...indices].sort(), [0]);
});

test('publicPreviewSectionIndices does not include sections beyond the first content section', () => {
  const flat = [
    makeSection(1, 'Contents', 1, 2),
    makeSection(2, 'Introduction', 3, 10),
    makeSection(3, 'Chapter 1', 11, 20),
    makeSection(4, 'Chapter 2', 21, 30),
  ];
  const indices = publicPreviewSectionIndices(flat);
  assert.equal(indices.has(2), false);
  assert.equal(indices.has(3), false);
});

test('canReadSectionPage allows the first content section for a preview visitor', () => {
  // index 1 is in the public preview set — isPublicPreviewSection = true
  assert.equal(canReadSectionPage(false, true, 5, 3, 10), true);
  // index 2 is not in the public preview set
  assert.equal(canReadSectionPage(false, false, 11, 11, 20), false);
});

test('page rendering scale accepts only standard and data-saver values', () => {
  assert.equal(parsePdfPageScale(null), 1);
  assert.equal(parsePdfPageScale('1'), 1);
  assert.equal(parsePdfPageScale('0.5'), 0.5);
  assert.equal(parsePdfPageScale('0.25'), null);
  assert.equal(parsePdfPageScale('2'), null);
});

test('preloading stops before the final section page', () => {
  assert.equal(nextPdfPageToPreload(3, 8), 4);
  assert.equal(nextPdfPageToPreload(7, 8), null);
  assert.equal(nextPdfPageToPreload(8, 8), null);
});
