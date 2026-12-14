import assert from 'node:assert/strict';
import test from 'node:test';
import { gradeSectionAttempt, isSectionUnlocked, passMarkCount, allSectionQuizzesPassed } from '../src/lib/section-quiz';

// Minimal prisma stub for allSectionQuizzesPassed
function makePrisma(
  questionRows: { sectionId: number | null }[],
  progressRows: { sectionId: number; completedAt: Date | null }[],
) {
  return {
    quizQuestion: {
      findMany: async () => questionRows,
    },
    sectionProgress: {
      findMany: async () => progressRows,
    },
  };
}

const questions = [
  { id: 11, answerIndex: 1 },
  { id: 12, answerIndex: 0 },
  { id: 13, answerIndex: 2 },
];

test('section quiz grades answers by question id and applies the 70 percent pass mark', () => {
  assert.deepEqual(gradeSectionAttempt(questions, [
    { questionId: 13, answerIndex: 2 },
    { questionId: 11, answerIndex: 1 },
    { questionId: 12, answerIndex: 1 },
  ]), { score: 2, total: 3, percent: 67, passed: false });
  assert.deepEqual(gradeSectionAttempt(questions, [
    { questionId: 11, answerIndex: 1 },
    { questionId: 12, answerIndex: 0 },
    { questionId: 13, answerIndex: 2 },
  ]), { score: 3, total: 3, percent: 100, passed: true });
});

test('section quiz rejects missing, duplicate, or unrelated answers', () => {
  assert.equal(gradeSectionAttempt(questions, [{ questionId: 11, answerIndex: 1 }]), null);
  assert.equal(gradeSectionAttempt(questions, [
    { questionId: 11, answerIndex: 1 },
    { questionId: 11, answerIndex: 1 },
    { questionId: 13, answerIndex: 2 },
  ]), null);
  assert.equal(gradeSectionAttempt(questions, [
    { questionId: 11, answerIndex: 1 },
    { questionId: 12, answerIndex: 0 },
    { questionId: 999, answerIndex: 2 },
  ]), null);
});

test('the first section is open and later sections unlock after passing the prior quiz', () => {
  assert.equal(isSectionUnlocked(0, false, false), true);
  assert.equal(isSectionUnlocked(1, false, false), false);
  assert.equal(isSectionUnlocked(1, false, true), true);
  assert.equal(isSectionUnlocked(1, true, false), true);
});

test('passMarkCount rounds up to the nearest whole question', () => {
  assert.equal(passMarkCount(4, 70), 3);  // 70% of 4 = 2.8 → ceil = 3
  assert.equal(passMarkCount(3, 70), 3);  // 70% of 3 = 2.1 → ceil = 3
  assert.equal(passMarkCount(10, 70), 7); // 70% of 10 = 7 → ceil = 7
  assert.equal(passMarkCount(5, 60), 3);  // 60% of 5 = 3 → ceil = 3
  assert.equal(passMarkCount(0, 70), 0);  // no questions
  assert.equal(passMarkCount(1, 100), 1); // must get the only question right
});

test('gradeSectionAttempt respects a custom pass percent', () => {
  const qs = [{ id: 1, answerIndex: 0 }, { id: 2, answerIndex: 1 }];
  // 50% correct, pass threshold 50% → passed
  assert.deepEqual(
    gradeSectionAttempt(qs, [{ questionId: 1, answerIndex: 0 }, { questionId: 2, answerIndex: 0 }], 50),
    { score: 1, total: 2, percent: 50, passed: true },
  );
  // same score, threshold 51% → not passed
  assert.deepEqual(
    gradeSectionAttempt(qs, [{ questionId: 1, answerIndex: 0 }, { questionId: 2, answerIndex: 0 }], 51),
    { score: 1, total: 2, percent: 50, passed: false },
  );
});

test('gradeSectionAttempt returns null for empty question list', () => {
  assert.equal(gradeSectionAttempt([], []), null);
});

// ── allSectionQuizzesPassed regression tests ──

test('allSectionQuizzesPassed returns true when all quiz sections are completed', async () => {
  const db = makePrisma(
    [{ sectionId: 1 }, { sectionId: 1 }, { sectionId: 2 }], // 2 questions for s1, 1 for s2
    [{ sectionId: 1, completedAt: new Date() }, { sectionId: 2, completedAt: new Date() }],
  );
  assert.equal(await allSectionQuizzesPassed(db, 7, 99, [1, 2]), true);
});

test('allSectionQuizzesPassed returns false when a quiz section is not completed', async () => {
  const db = makePrisma(
    [{ sectionId: 1 }, { sectionId: 2 }],
    [{ sectionId: 1, completedAt: new Date() }, { sectionId: 2, completedAt: null }],
  );
  assert.equal(await allSectionQuizzesPassed(db, 7, 99, [1, 2]), false);
});

test('allSectionQuizzesPassed returns false when a quiz section has no progress row at all', async () => {
  const db = makePrisma(
    [{ sectionId: 1 }],
    [], // no progress rows
  );
  assert.equal(await allSectionQuizzesPassed(db, 7, 99, [1]), false);
});

test('allSectionQuizzesPassed ignores sections with no approved questions', async () => {
  // Section 2 has no questions — it is a no-quiz section, should not block completion.
  const db = makePrisma(
    [{ sectionId: 1 }], // only section 1 has a question
    [{ sectionId: 1, completedAt: new Date() }], // section 2 has no progress row
  );
  assert.equal(await allSectionQuizzesPassed(db, 7, 99, [1, 2]), true);
});

test('allSectionQuizzesPassed returns true for a lesson with no sections', async () => {
  const db = makePrisma([], []);
  assert.equal(await allSectionQuizzesPassed(db, 7, 99, []), true);
});
