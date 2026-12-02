import assert from 'node:assert/strict';
import test from 'node:test';
import { canReadSectionPage, isTableOfContentsSection } from '../src/lib/section-access';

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
