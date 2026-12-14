export interface SectionQuizQuestionKey {
  id: number;
  answerIndex: number;
}

export interface SectionQuizAnswer {
  questionId: number;
  answerIndex: number;
}

export function gradeSectionAttempt(
  questions: SectionQuizQuestionKey[],
  answers: SectionQuizAnswer[],
  passPercent = 70,
) {
  if (!questions.length || answers.length !== questions.length) return null;
  const answerByQuestion = new Map<number, number>();
  for (const answer of answers) {
    if (answerByQuestion.has(answer.questionId)) return null;
    answerByQuestion.set(answer.questionId, answer.answerIndex);
  }
  if (questions.some(question => !answerByQuestion.has(question.id))) return null;

  const score = questions.reduce(
    (total, question) => total + Number(answerByQuestion.get(question.id) === question.answerIndex),
    0,
  );
  const percent = Math.round(score * 100 / questions.length);
  return { score, total: questions.length, percent, passed: percent >= passPercent };
}

export function isSectionUnlocked(index: number, completed: boolean, previousCompleted: boolean) {
  return index === 0 || completed || previousCompleted;
}

/** Minimum number of correct answers needed to pass, given a percentage threshold and question count. */
export function passMarkCount(total: number, passPercent: number): number {
  if (total <= 0) return 0;
  return Math.ceil((passPercent / 100) * total);
}

/**
 * Returns true when every section that has at least one approved quiz question
 * has a completedAt timestamp in SectionProgress for this user+lesson.
 * Sections with no approved questions are considered automatically passed
 * (they are completed via the explicit "Finish section" action).
 */
export async function allSectionQuizzesPassed(
  prisma: {
    quizQuestion: {
      findMany(args: {
        where: { sectionLessonId: number; status: string; sectionId: { in: number[] } };
        select: { sectionId: boolean };
      }): Promise<{ sectionId: number | null }[]>;
    };
    sectionProgress: {
      findMany(args: {
        where: { userId: number; lessonId: number; sectionId: { in: number[] } };
        select: { sectionId: boolean; completedAt: boolean };
      }): Promise<{ sectionId: number; completedAt: Date | null }[]>;
    };
  },
  userId: number,
  lessonId: number,
  sectionIds: number[],
): Promise<boolean> {
  if (!sectionIds.length) return true;

  const [questionRows, progress] = await Promise.all([
    prisma.quizQuestion.findMany({
      where: { sectionLessonId: lessonId, status: 'approved', sectionId: { in: sectionIds } },
      select: { sectionId: true },
    }),
    prisma.sectionProgress.findMany({
      where: { userId, lessonId, sectionId: { in: sectionIds } },
      select: { sectionId: true, completedAt: true },
    }),
  ]);

  // Only sections with at least one approved question must be quiz-passed.
  const sectionsWithQuiz = new Set(
    questionRows.filter(r => r.sectionId !== null).map(r => r.sectionId as number),
  );
  const completedSections = new Set(
    progress.filter(r => r.completedAt !== null).map(r => r.sectionId),
  );

  return [...sectionsWithQuiz].every(id => completedSections.has(id));
}
