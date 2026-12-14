// CMS / admin API (role "admin"). The /admin web app, and any future mobile admin, use these same endpoints.
import crypto from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { audit, balances, camelKey, cfg, clearCache, fail, lockUser, move } from '../core';
import { admin } from '../router';
import { confirmPayment, dispatchPayout, finishWithdrawal } from '../payments';
import { provider } from '../providers';
import { rate } from '../data';
import { uploadPrivatePdf, uploadPublicFile } from '../storage';
import { supabaseAdmin } from '../supabase-admin';
import { readPdfOutline } from '../../lib/pdf-outline';

const touch = () => { clearCache(); try { revalidatePath('/', 'layout'); } catch { /* outside a request */ } };

// ── helpers ──
const idOf = (value: string | null | undefined): number => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) fail(400, 'Invalid ID.');
  return n;
};
const cleanNote = (value: unknown, max = 500) =>
  String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
const kycReady = (u: { kycTier: number; kycStatus: string }) => u.kycTier >= 2 && u.kycStatus === 'verified';

/** Ends every active session for a user (used on suspension and role changes). */
async function revokeSessions(userId: number) {
  await prisma.$transaction([
    prisma.authSession.deleteMany({ where: { userId } }),
    prisma.user.update({ where: { id: userId }, data: { tokenVersion: { increment: 1 } } }),
  ]);
}

/** Days a reward must age before it can be settled. CMS setting `rewards_hold_days`; 0 if unset. */
async function holdDays(): Promise<number> {
  try {
    const n = Number(await cfg<number>('rewards_hold_days'));
    return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), 90) : 0;
  } catch { return 0; }
}

/** True when a lesson already has learner progress or section quiz content tied to its section ids. */
async function lessonHasLearnerData(lessonId: number) {
  const [progress, sectionProgress, questions] = await Promise.all([
    prisma.lessonProgress.count({ where: { lessonId } }),
    prisma.sectionProgress.count({ where: { lessonId } }),
    prisma.quizQuestion.count({ where: { sectionLessonId: lessonId } }),
  ]);
  return { progress, sectionProgress, questions, any: progress + sectionProgress + questions > 0 };
}

type F = 's' | 's?' | 'i' | 'b' | 'j' | 'n' | 'm?';
const SPEC: Record<string, { model: string; f: Record<string, F> }> = {
  categories: { model: 'category', f: { name: 's', description: 's?', thumb_url: 's?', sort: 'i' } },
  courses: { model: 'course', f: { title: 's', author: 's?', category_id: 'n', level: 's', description: 's?', cover_url: 's?', minutes: 'i', language: 's', learn_points: 'j', skills: 's', reward_eligible: 'b', price_ghs: 'm?', price_ngn: 'm?', published: 'b' } },
  facts: { model: 'fact', f: { title: 's', body: 's', image_url: 's?', link_url: 's?', active: 'b' } },
  lessons: { model: 'lesson', f: { course_id: 'i', title: 's', kind: 's', content: 's?', url: 's?', minutes: 'i', preview: 'b', sort: 'i' } },
  resources: { model: 'lessonResource', f: { lesson_id: 'i', title: 's', url: 's', kind: 's', size: 'n', sort: 'i' } },
  questions: { model: 'quizQuestion', f: { quiz_id: 'i', prompt: 's', options: 'j', answer_index: 'i', explanation: 's?', sort: 'i' } }
};
function shape(table: string, body: Record<string, unknown>) {
  const spec = Object.hasOwn(SPEC, table) ? SPEC[table] : fail(404, 'Unknown content type.');
  const out: Record<string, unknown> = {};
  for (const [k, t] of Object.entries(spec.f)) {
    if (!(k in body)) continue; const v = body[k];
    out[camelKey(k)] = t === 's' ? String(v ?? '') : t === 's?' ? (v == null || v === '' ? null : String(v)) : t === 'i' ? Math.round(Number(v) || 0)
      : t === 'b' ? v === true || v === 1 || v === '1' : t === 'j' ? (Array.isArray(v) ? v : [])
        : t === 'm?' ? (v == null || v === '' ? null : (() => { const amount = Number(v); if (!Number.isFinite(amount) || amount < 0 || amount > 20_000_000) fail(400, `${k} must be between 0 and 20,000,000.`); return Math.round(amount * 100); })())
          : v == null || v === '' || v === 0 ? null : Number(v);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { model: (prisma as any)[spec.model], data: out };
}

// ── Stats ──
admin('GET', '/admin/stats', async ({ query }) => {
  const requestedDays = Number(query.get('days') || 30);
  const days = [7, 30, 90].includes(requestedDays) ? requestedDays : 30;
  const now = new Date();
  const start = new Date(now.getTime() - days * 864e5);
  const previousStart = new Date(now.getTime() - days * 2 * 864e5);
  const previousRange = { gt: previousStart, lte: start };
  const currentRange = { gt: start, lte: now };
  const [users, activated, suspended, courses, publishedCourses, enrollments, completions,
    signups, previousSignups, periodEnrollments, previousEnrollments, revenue, revenuePrev, pending, needsReview, mismatches,
    periodCompletions, topCourses, recentPayments, recentSignups, supportOpen, instructors, certificates, drafts, kycPending] = await Promise.all([
    prisma.user.count({ where: { role: 'member' } }),
    prisma.user.count({ where: { role: 'member', status: 'activated', suspended: false } }),
    prisma.user.count({ where: { role: 'member', suspended: true } }),
    prisma.course.count(),
    prisma.course.count({ where: { published: true } }),
    prisma.enrollment.count(),
    prisma.enrollment.count({ where: { completedAt: { not: null } } }),
    prisma.user.count({ where: { role: 'member', registeredAt: currentRange } }),
    prisma.user.count({ where: { role: 'member', registeredAt: previousRange } }),
    prisma.enrollment.count({ where: { createdAt: currentRange } }),
    prisma.enrollment.count({ where: { createdAt: previousRange } }),
    prisma.payment.groupBy({ by: ['currency'], where: { status: 'success', createdAt: currentRange }, _sum: { amount: true }, _count: true }),
    prisma.payment.groupBy({ by: ['currency'], where: { status: 'success', createdAt: previousRange }, _sum: { amount: true }, _count: true }),
    prisma.withdrawal.groupBy({ by: ['currency'], where: { status: { in: ['processing', 'review'] } }, _sum: { amount: true }, _count: true }),
    prisma.withdrawal.count({ where: { status: 'review' } }),
    prisma.payment.count({ where: { status: 'mismatch' } }),
    prisma.enrollment.count({ where: { completedAt: currentRange } }),
    prisma.course.findMany({ orderBy: [{ enrollments: { _count: 'desc' } }, { createdAt: 'desc' }], take: 5, select: { id: true, title: true, rating: true, published: true, _count: { select: { enrollments: true } } } }),
    prisma.payment.findMany({ where: { status: 'success' }, orderBy: { id: 'desc' }, take: 8, select: { id: true, amount: true, currency: true, kind: true, createdAt: true, user: { select: { username: true } } } }),
    prisma.user.findMany({ where: { role: 'member' }, orderBy: { registeredAt: 'desc' }, take: 8, select: { id: true, username: true, fullName: true, country: true, status: true, registeredAt: true, avatarUrl: true } }),
    prisma.supportRequest.count({ where: { status: { in: ['open', 'in_progress'] } } }),
    prisma.user.count({ where: { role: 'instructor' } }),
    prisma.enrollment.count({ where: { certCode: { not: null } } }),
    prisma.course.count({ where: { published: false } }),
    prisma.user.count({ where: { kycStatus: 'pending' } }),
  ]);

  const signupsByDay: number[] = [];
  const enrollmentsByDay: number[] = [];
  const buckets = await Promise.all(Array.from({ length: 7 }, (_, i) => {
    const from = new Date(start.getTime() + (days * i / 7) * 864e5);
    const to = i === 6 ? now : new Date(start.getTime() + (days * (i + 1) / 7) * 864e5);
    return Promise.all([
      prisma.user.count({ where: { role: 'member', registeredAt: { gt: from, lte: to } } }),
      prisma.enrollment.count({ where: { createdAt: { gt: from, lte: to } } }),
    ]);
  }));
  for (const [signupCount, enrollmentCount] of buckets) {
    signupsByDay.push(signupCount);
    enrollmentsByDay.push(enrollmentCount);
  }
  const prevRevMap = new Map(revenuePrev.map(r => [r.currency, r._sum.amount ?? 0]));
  const completionRate = enrollments > 0 ? Math.round((completions / enrollments) * 100) : 0;
  return {
    users, activated, suspended, courses, publishedCourses, enrollments, completions, completionRate,
    drafts, instructors,
    // `signups` is the selected range. The legacy keys below mirror it so existing CMS screens keep working.
    signups, signups7d: days === 7 ? signups : undefined, signups30d: days === 30 ? signups : undefined, signupsPrev30d: previousSignups, previousSignups,
    periodEnrollments, previousEnrollments, needsReview, mismatches, completions30d: periodCompletions, kycPending,
    supportOpen, certificates, rangeDays: days,
    provider: provider().name, signupsByDay, enrollmentsByDay,
    activationRate: users > 0 ? Math.round((activated / users) * 100) : 0,
    revenue: revenue.map(r => ({ currency: r.currency, total: r._sum.amount ?? 0, n: r._count, prev: prevRevMap.get(r.currency) ?? 0 })),
    pendingWithdrawals: pending.map(r => ({ currency: r.currency, total: r._sum.amount ?? 0, n: r._count })),
    topCourses: topCourses.map(({ _count, ...course }) => ({ ...course, enrolments: _count.enrollments })),
    recentPayments: recentPayments.map(({ user, ...p }) => ({ ...p, username: user.username })), recentSignups,
  };
});

// ── Users ──
function userWhere(query: URLSearchParams): Prisma.UserWhereInput {
  const q = query.get('q')?.trim();
  const status = query.get('status')?.trim();
  const role = query.get('role')?.trim();
  const where: Prisma.UserWhereInput = { role: 'member' };
  if (q) where.OR = ['username', 'email', 'memberId', 'fullName'].map(field => ({ [field]: { contains: q, mode: 'insensitive' } }));
  if (status === 'activated') where.status = 'activated';
  else if (status === 'registered') where.status = 'registered';
  else if (status === 'suspended') where.suspended = true;
  if (role === 'admin' || role === 'instructor') where.role = role;
  return where;
}

admin('GET', '/admin/users', async ({ query }) => {
  const requestedPage = Number(query.get('page') || 1);
  let page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const where = userWhere(query);
  const total = await prisma.user.count({ where });
  const pages = Math.ceil(total / 50);
  page = Math.min(page, Math.max(pages, 1));
  const rows = await prisma.user.findMany({
    where, orderBy: { registeredAt: 'desc' }, take: 50, skip: (page - 1) * 50,
    select: { id: true, memberId: true, username: true, email: true, fullName: true, country: true, status: true, eligible: true, emailVerified: true, suspended: true, role: true, registeredAt: true, avatarUrl: true, kycTier: true, kycStatus: true },
  });
  const enrollCounts = await prisma.enrollment.groupBy({ by: ['userId'], where: { userId: { in: rows.map(r => r.id) } }, _count: true });
  const ec = new Map(enrollCounts.map(e => [e.userId, e._count]));
  return { items: rows.map(r => ({ ...r, enrollments: ec.get(r.id) ?? 0 })), total, page, pageSize: 50, pages };
});
admin('GET', '/admin/users/export', async c => {
  const where = userWhere(c.query);
  const total = await prisma.user.count({ where });
  if (total > 10_000) fail(400, 'Narrow the filters to export no more than 10,000 learners at a time.');
  const users = await prisma.user.findMany({
    where, orderBy: { registeredAt: 'desc' }, take: 10_000,
    select: { memberId: true, username: true, fullName: true, email: true, country: true, status: true, suspended: true, registeredAt: true },
  });
  const csvValue = (value: unknown) => {
    const text = String(value ?? '');
    const safe = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const lines = [
    ['Member ID', 'Username', 'Full name', 'Email', 'Country', 'Status', 'Suspended', 'Registered at'].map(csvValue).join(','),
    ...users.map(user => [user.memberId, user.username, user.fullName, user.email, user.country, user.status, user.suspended, user.registeredAt.toISOString()].map(csvValue).join(',')),
  ];
  await audit(c.user.id, 'users_export', { count: users.length, filters: Object.fromEntries(c.query) });
  return new Response(lines.join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="slearning-learners.csv"',
      'Cache-Control': 'no-store',
    },
  });
});
admin('GET', '/admin/courses', async ({ query }) => {
  const requestedPage = Number(query.get('page') || 1);
  let page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const q = query.get('q')?.trim();
  const status = query.get('status');
  const where: Prisma.CourseWhereInput = {};
  if (q) where.title = { contains: q, mode: 'insensitive' };
  if (status === 'published') where.published = true;
  else if (status === 'draft') where.published = false;
  const total = await prisma.course.count({ where });
  const pages = Math.ceil(total / 25);
  page = Math.min(page, Math.max(pages, 1));
  const rows = await prisma.course.findMany({
    where, orderBy: { createdAt: 'desc' }, take: 25, skip: (page - 1) * 25,
    include: {
      category: { select: { name: true } },
      _count: { select: { enrollments: true, payments: true, progress: true, reviews: true, bookmarks: true, posts: true, quizzes: true } },
    },
  });
  const completionCounts = await prisma.enrollment.groupBy({
    by: ['courseId'], where: { courseId: { in: rows.map(course => course.id) }, completedAt: { not: null } }, _count: true,
  });
  const completedByCourse = new Map(completionCounts.map(row => [row.courseId, row._count]));
  const items = rows.map(({ category, _count, ...course }) => {
    const associatedRecords = Object.values(_count).reduce((sum, count) => sum + count, 0);
    return {
      ...course,
      categoryName: category?.name ?? null,
      enrollmentCount: _count.enrollments,
      completionCount: completedByCourse.get(course.id) ?? 0,
      safeToDelete: associatedRecords === 0,
    };
  });
  return { items, total, page, pageSize: 25, pages };
});
admin('GET', '/admin/users/:id', async c => {
  const id = idOf(c.params.id);
  const u = await prisma.user.findUnique({ where: { id },
    select: { id: true, memberId: true, username: true, email: true, fullName: true, country: true, phone: true, status: true, eligible: true, emailVerified: true, suspended: true, role: true, registeredAt: true, avatarUrl: true, deadlineAt: true, kycTier: true, kycStatus: true } });
  if (!u) fail(404, 'User not found.');
  const [enrollmentCount, enrollments, completions, payments] = await Promise.all([
    prisma.enrollment.count({ where: { userId: u!.id } }),
    prisma.enrollment.findMany({
      where: { userId: u!.id }, orderBy: { createdAt: 'desc' }, take: 30,
      include: { course: { select: { title: true, lessons: { select: { id: true } } } } },
    }),
    prisma.enrollment.count({ where: { userId: u!.id, completedAt: { not: null } } }),
    prisma.payment.findMany({ where: { userId: u!.id, status: 'success' }, orderBy: { id: 'desc' }, take: 10,
      select: { id: true, amount: true, currency: true, kind: true, status: true, createdAt: true } }),
  ]);
  const completedLessons = await prisma.lessonProgress.groupBy({
    by: ['courseId'], where: { userId: u!.id, courseId: { in: enrollments.map(row => row.courseId) } }, _count: true,
  });
  const progressByCourse = new Map(completedLessons.map(row => [row.courseId, row._count]));
  return {
    ...u,
    enrollments: enrollments.map(({ course, ...enrollment }) => ({
      ...enrollment,
      courseTitle: course.title,
      totalLessons: course.lessons.length,
      lessonsDone: progressByCourse.get(enrollment.courseId) ?? 0,
    })),
    enrollmentCount,
    completions,
    payments,
  };
});
admin('PATCH', '/admin/users/:id', async c => {
  const id = idOf(c.params.id);
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u || u.role === 'admin') fail(400, 'Cannot change this user.');
  const b = await c.json() as Record<string, unknown>;
  const data: { suspended?: boolean; eligible?: boolean } = {};
  if (b.suspended !== undefined) {
    if (typeof b.suspended !== 'boolean') fail(400, 'suspended must be a boolean.');
    data.suspended = b.suspended;
  }
  if (b.eligible !== undefined) {
    if (typeof b.eligible !== 'boolean') fail(400, 'eligible must be a boolean.');
    data.eligible = b.eligible;
  }
  if (!Object.keys(data).length) fail(400, 'Provide a supported account setting to update.');
  await prisma.user.update({ where: { id: u!.id }, data });
  if (data.suspended === true) await revokeSessions(u!.id);
  await audit(c.user.id, 'user_update', { id: u!.id, ...data });
  return { ok: true };
});

// ── Payments ──
admin('GET', '/admin/payments', async () => (await prisma.payment.findMany({ orderBy: { id: 'desc' }, take: 200, include: { user: { select: { username: true } }, course: { select: { title: true } } } })).map(({ user, course, ...p }) => ({ ...p, username: user.username, courseTitle: course?.title ?? null })));
admin('POST', '/admin/payments/:ref/verify', async c => {
  const P = provider(); if (!P.live) fail(400, 'No live provider configured.');
  const v = await P.verify(c.params.ref); return confirmPayment(c.params.ref, v.amount, v.currency, v.status);
});

// ── Withdrawals ──
admin('GET', '/admin/withdrawals', async () => (await prisma.withdrawal.findMany({ orderBy: { id: 'desc' }, take: 200, include: { user: { select: { username: true, kycTier: true, kycStatus: true } } } })).map(({ user, ...w }) => ({ ...w, username: user.username, kyc_tier: user.kycTier, kyc_status: user.kycStatus })));
admin('PATCH', '/admin/withdrawals/:id', async c => {
  const id = idOf(c.params.id), b = await c.json() as Record<string, unknown>, a = String(b.action || '');
  if (a === 'approve') {
    const w = await prisma.withdrawal.findUnique({ where: { id }, select: { status: true, user: { select: { suspended: true, kycTier: true, kycStatus: true } } } });
    if (!w) fail(404, 'Withdrawal not found.');
    if (w!.status !== 'review') fail(409, 'Not awaiting review.');
    if (w!.user.suspended) fail(409, 'This account is suspended.');
    if (!kycReady(w!.user)) fail(409, 'The learner has not completed identity verification.');
    if (!(await prisma.withdrawal.updateMany({ where: { id, status: 'review' }, data: { status: 'processing' } })).count) fail(409, 'Not awaiting review.');
    void dispatchPayout(id);
  } else if (a === 'complete' || a === 'fail') {
    if (!(await finishWithdrawal(id, a === 'complete', b.note != null ? cleanNote(b.note, 500) : null))) fail(409, 'Withdrawal is not open.');
  } else fail(400, 'action must be approve, complete or fail');
  await audit(c.user.id, 'withdrawal_' + a, { id }); return { ok: true };
});
// pending -> available once the reward is validated, KYC is verified and the hold period has passed
admin('POST', '/admin/rewards/settle/:userId', async c => {
  const uid = idOf(c.params.userId);
  const u = await prisma.user.findUnique({ where: { id: uid }, select: { suspended: true, kycTier: true, kycStatus: true } });
  if (!u) fail(404, 'User not found.');
  if (u!.suspended) fail(409, 'This account is suspended.');
  if (!kycReady(u!)) fail(409, 'Identity verification must be completed before rewards can be settled.');
  const hold = await holdDays();
  const settled = await prisma.$transaction(async tx => {
    await lockUser(tx, uid);
    if (hold > 0) {
      const newest = await tx.ledgerEntry.findFirst({ where: { userId: uid, account: 'pending', amount: { gt: 0 } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
      if (newest && Date.now() - newest.createdAt.getTime() < hold * 864e5) fail(409, `Rewards can be settled ${hold} days after they are earned.`);
    }
    const p = (await balances(tx, uid)).pending;
    if (p > 0) await move(tx, uid, 'pending', 'available', p, 'reward_settle', `SET-${uid}-${crypto.randomUUID()}`);
    return p;
  });
  await audit(c.user.id, 'settle', { user: uid, amount: settled }); return { settled };
});

// ── Settings ──
admin('GET', '/admin/settings', async () => Object.fromEntries((await prisma.setting.findMany()).map(r => [r.key, r.value])));
admin('PUT', '/admin/settings/:key', async c => {
  const key = c.params.key;
  if (!/^[a-zA-Z0-9_.:-]{1,80}$/.test(key)) fail(400, 'Invalid setting key.');
  const b = await c.json() as Record<string, unknown>;
  if (b.value === undefined) fail(400, 'Provide a value.');
  const value = b.value as Prisma.InputJsonValue;
  if (JSON.stringify(value).length > 50_000) fail(400, 'Setting value is too large.');
  const before = await prisma.setting.findUnique({ where: { key } });
  await prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
  await audit(c.user.id, 'setting', { key, old: before?.value ?? null, new: value });
  touch(); return { ok: true };
});

// ── Content (categories, courses, facts, lessons, resources, quiz questions) ──
admin('GET', '/admin/content/:t', async ({ params, query }) => {
  const { model } = shape(params.t, {}), cid = query.get('course_id');
  return model.findMany({
    where: cid ? { courseId: idOf(cid) } : {},
    orderBy: params.t === 'lessons' ? [{ sort: 'asc' }, { id: 'asc' }] : { id: 'desc' },
    ...(params.t === 'lessons' ? {
      select: {
        id: true, courseId: true, title: true, kind: true, content: true, url: true,
        minutes: true, preview: true, sort: true, outlineStatus: true, outlineRequestedAt: true,
      },
    } : {}),
  });
});
admin('POST', '/admin/content/:t', async c => {
  const { model, data } = shape(c.params.t, await c.json() as Record<string, unknown>);
  if (c.params.t === 'lessons' && data.kind === 'pdf' &&
      typeof data.url === 'string' && data.url.startsWith('private:')) {
    data.pdfOutline = Prisma.DbNull;
    data.outlineStatus = 'pending';
    data.outlineRequestedAt = new Date();
  }
  const row = await model.create({ data });
  await audit(c.user.id, `content_create_${c.params.t}`, { id: row.id });
  touch();
  return { id: row.id };
});
admin('PUT', '/admin/content/:t/:id', async c => {
  const id = idOf(c.params.id);
  const { model, data } = shape(c.params.t, await c.json() as Record<string, unknown>);
  if (c.params.t === 'lessons') {
    const existing = await prisma.lesson.findUnique({ where: { id }, select: { kind: true, url: true } });
    if (!existing) fail(404, 'Lesson not found.');
    const nextKind = data.kind !== undefined ? data.kind : existing!.kind;
    const nextUrl = data.url !== undefined ? data.url : existing!.url;
    if (nextKind === 'pdf' && (existing!.kind !== 'pdf' || nextUrl !== existing!.url)) {
      // New PDF = new section ids. Do not let that silently detach learner progress and quiz questions.
      const used = await lessonHasLearnerData(id);
      if (used.any) fail(409, 'This lesson already has learner progress or section questions. Create a new lesson for the new PDF instead of replacing the file.');
      data.pdfOutline = Prisma.DbNull;
      data.outlineStatus = 'pending';
      data.outlineRequestedAt = new Date();
    }
  }
  if (Object.keys(data).length) await model.update({ where: { id }, data });
  await audit(c.user.id, `content_update_${c.params.t}`, { id });
  touch();
  return { ok: true };
});
admin('POST', '/admin/content/lessons/:id/reanalyze', async c => {
  const id = idOf(c.params.id);
  const lesson = await prisma.lesson.findUnique({ where: { id }, select: { kind: true } });
  if (!lesson || lesson.kind !== 'pdf') fail(404, 'PDF lesson not found.');
  const used = await lessonHasLearnerData(id);
  if (used.any) fail(409, 'Re-analysis could change section numbers that learner progress and quiz questions depend on. It is blocked once either exists.');
  await prisma.lesson.update({
    where: { id },
    data: { pdfOutline: Prisma.DbNull, outlineStatus: 'pending', outlineRequestedAt: new Date() },
  });
  await audit(c.user.id, 'pdf_outline_reanalyze', { lessonId: id });
  touch();
  return { status: 'pending' };
});
admin('DELETE', '/admin/content/:t/:id', async c => {
  const id = idOf(c.params.id);
  if (c.params.t === 'courses') {
    const course = await prisma.course.findUnique({
      where: { id },
      select: { _count: { select: { enrollments: true, payments: true, progress: true, reviews: true, bookmarks: true, posts: true, quizzes: true } } },
    });
    if (!course) fail(404, 'Course not found.');
    if (Object.values(course!._count).some(count => count > 0)) {
      fail(409, 'This course has learner activity or associated records and cannot be deleted. Unpublish it instead.');
    }
  }
  if (c.params.t === 'lessons') {
    const used = await lessonHasLearnerData(id);
    if (used.any) fail(409, 'This lesson has learner progress or section questions and cannot be deleted. Unpublish its course or hide the lesson instead.');
  }
  const { model } = shape(c.params.t, {});
  await model.delete({ where: { id } });
  await audit(c.user.id, `content_delete_${c.params.t}`, { id });
  touch();
  return { ok: true };
});

// ── Pages ──
admin('GET', '/admin/pages', async () => prisma.page.findMany({ orderBy: { slug: 'asc' } }));
admin('PUT', '/admin/pages/:slug', async c => {
  if (!/^[a-z0-9-]{2,40}$/.test(c.params.slug)) fail(400, 'Slug: lowercase letters, numbers, dashes.');
  const b = await c.json() as Record<string, unknown>;
  await prisma.page.upsert({ where: { slug: c.params.slug }, update: { title: String(b.title || ''), body: String(b.body || '') }, create: { slug: c.params.slug, title: String(b.title || ''), body: String(b.body || '') } });
  await audit(c.user.id, 'page_update', { slug: c.params.slug });
  touch(); return { ok: true };
});
admin('DELETE', '/admin/pages/:slug', async c => {
  if (!/^[a-z0-9-]{2,40}$/.test(c.params.slug)) fail(400, 'Invalid slug.');
  if (!(await prisma.page.findUnique({ where: { slug: c.params.slug } }))) fail(404, 'Page not found.');
  await prisma.page.delete({ where: { slug: c.params.slug } });
  await audit(c.user.id, 'page_delete', { slug: c.params.slug });
  touch(); return { ok: true };
});

// ── Reviews ──
admin('GET', '/admin/reviews', async () => (await prisma.review.findMany({ orderBy: { id: 'desc' }, take: 200, include: { user: { select: { username: true } }, course: { select: { title: true } } } })).map(({ user, course, ...r }) => ({ ...r, username: user.username, course: course.title })));
admin('PATCH', '/admin/reviews/:id', async c => {
  const r = await prisma.review.findUnique({ where: { id: idOf(c.params.id) } });
  if (!r) fail(404, 'Not found.');
  const b = await c.json() as Record<string, unknown>;
  await prisma.review.update({ where: { id: r!.id }, data: { status: b.status === 'hidden' ? 'hidden' : 'published' } });
  await rate(r!.courseId); touch(); return { ok: true };
});
admin('GET', '/admin/audit', async () => prisma.auditLog.findMany({ orderBy: { id: 'desc' }, take: 200 }));

// ── Uploads ──
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_PDF_BYTES = 50 * 1024 * 1024; // matches the README (private PDFs up to 50 MiB)
admin('POST', '/admin/upload', async c => {
  const type = (c.req.headers.get('content-type') || '').split(';')[0].trim();
  const isPdf = type === 'application/pdf';
  const limit = isPdf ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
  const declared = Number(c.req.headers.get('content-length') || 0);
  if (declared > limit) fail(400, `File is too large (max ${isPdf ? '50' : '12'} MB).`);
  const buf = Buffer.from(await c.req.arrayBuffer());
  if (!buf.length || buf.length > limit) fail(400, `No file received (max ${isPdf ? '50' : '12'} MB).`);
  const id = crypto.randomBytes(12).toString('hex');
  if (isPdf) {
    // H-05: verify PDF magic bytes (%PDF)
    if (buf[0] !== 0x25 || buf[1] !== 0x50 || buf[2] !== 0x44 || buf[3] !== 0x46)
      fail(400, 'File content does not appear to be a valid PDF.');
    await uploadPrivatePdf(id + '.pdf', buf);
    return { url: 'private:' + id + '.pdf' };
  }
  // H-05: verify image magic bytes
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(type))
    fail(400, 'Use a PNG, JPG, WebP or GIF image. SVG is not allowed.');
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isWebp = buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50;
  const isGif = buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38;
  if (!isPng && !isJpeg && !isWebp && !isGif) fail(400, 'File content does not match an allowed image type.');
  const sharp = (await import('sharp')).default;
  const [full, thumbnail] = await Promise.all([
    sharp(buf).rotate().resize({ width: 1200, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer(),
    sharp(buf).rotate().resize({ width: 480, withoutEnlargement: true }).webp({ quality: 75 }).toBuffer(),
  ]);
  const url = await uploadPublicFile(id + '.webp', full);
  await uploadPublicFile(id + '-480.webp', thumbnail);
  return { url };
});

// ── Support requests ──
admin('GET', '/admin/support', async ({ query }) => {
  const status = query.get('status')?.trim();
  const rows = await prisma.supportRequest.findMany({
    where: status && status !== 'all' ? { status } : {}, orderBy: { id: 'desc' }, take: 200,
    include: { user: { select: { username: true, memberId: true } } },
  });
  const counts = await prisma.supportRequest.groupBy({ by: ['status'], _count: true });
  return { items: rows.map(({ user, ...r }) => ({ ...r, username: user?.username ?? null, member_id: user?.memberId ?? null })), counts: Object.fromEntries(counts.map(c => [c.status, c._count])) };
});
admin('PATCH', '/admin/support/:id', async c => {
  const id = idOf(c.params.id);
  if (!(await prisma.supportRequest.findUnique({ where: { id }, select: { id: true } }))) fail(404, 'Support request not found.');
  const b = await c.json() as Record<string, unknown>;
  const allowed = ['open', 'in_progress', 'resolved', 'closed'];
  const status = allowed.includes(String(b.status)) ? String(b.status) : 'open';
  const r = await prisma.supportRequest.update({ where: { id }, data: { status, note: b.note != null ? cleanNote(b.note, 2000) : null } });
  await audit(c.user.id, 'support_update', { id: r.id, status });
  return { ok: true };
});

// ── Quiz settings per lesson ──
admin('GET', '/admin/quizzes', async ({ query }) => {
  const cid = query.get('course_id');
  const rows = await prisma.quiz.findMany({
    where: cid ? { courseId: idOf(cid) } : {}, orderBy: { id: 'desc' },
    include: { _count: { select: { questions: true, attempts: true } }, lesson: { select: { title: true } } },
  });
  return rows.map(({ lesson, _count, ...q }) => ({ ...q, lesson_title: lesson.title, questions: _count.questions, attempts: _count.attempts }));
});
admin('PUT', '/admin/quizzes/lesson/:lessonId', async c => {
  const lessonId = idOf(c.params.lessonId);
  const lesson = await prisma.lesson.findUnique({ where: { id: lessonId } });
  if (!lesson) fail(404, 'Lesson not found.');
  const b = await c.json() as Record<string, unknown>;
  const pass = Math.min(Math.max(Math.round(Number(b.pass_percent) || 70), 1), 100);
  const title = String(b.title || 'Lesson quiz').slice(0, 140);
  const quiz = await prisma.quiz.upsert({
    where: { lessonId },
    update: { title, passPercent: pass },
    create: { lessonId, courseId: lesson!.courseId, title, passPercent: pass },
  });
  await audit(c.user.id, 'quiz_settings', { lessonId, pass });
  touch(); return { id: quiz.id };
});
admin('DELETE', '/admin/quizzes/:id', async c => {
  const id = idOf(c.params.id);
  if (!(await prisma.quiz.findUnique({ where: { id }, select: { id: true } }))) fail(404, 'Quiz not found.');
  await prisma.quiz.delete({ where: { id } });
  await audit(c.user.id, 'quiz_delete', { id });
  touch(); return { ok: true };
});
admin('GET', '/admin/quizzes/:id/questions', async c => {
  const quiz = await prisma.quiz.findUnique({ where: { id: idOf(c.params.id) }, include: { questions: { orderBy: [{ sort: 'asc' }, { id: 'asc' }] } } });
  if (!quiz) fail(404, 'Quiz not found.');
  return quiz!.questions;
});

function sectionQuestionFields(body: Record<string, unknown>) {
  const prompt = String(body.prompt ?? '').trim();
  const options = Array.isArray(body.options)
    ? body.options.map(option => String(option ?? '').trim())
    : [];
  const answerIndex = Number(body.answer_index);
  const explanation = String(body.explanation ?? '').trim();
  const sort = Number(body.sort ?? 0);
  if (prompt.length < 5 || prompt.length > 2000) fail(400, 'Question text must be 5–2000 characters.');
  if (options.length < 2 || options.length > 6 ||
      options.some(option => !option || option.length > 300)) {
    fail(400, 'Provide 2–6 answer options, each no longer than 300 characters.');
  }
  if (!Number.isSafeInteger(answerIndex) || answerIndex < 0 || answerIndex >= options.length) {
    fail(400, 'Select a valid correct answer.');
  }
  if (explanation.length > 2000) fail(400, 'Explanation must be no longer than 2000 characters.');
  if (!Number.isSafeInteger(sort) || sort < 0) fail(400, 'Sort order must be a non-negative integer.');
  return { prompt, options, answerIndex, explanation: explanation || null, sort };
}

async function validateSectionQuestionTarget(lessonId: number, sectionId: number) {
  const lesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
    select: { kind: true, pdfOutline: true, outlineStatus: true },
  });
  const pdfLesson = lesson ?? fail(404, 'PDF lesson not found.');
  if (pdfLesson.kind !== 'pdf') fail(404, 'PDF lesson not found.');
  const outline = pdfLesson.outlineStatus === 'ready' ? readPdfOutline(pdfLesson.pdfOutline) : null;
  if (!outline?.flat.some(section => section.id === sectionId)) fail(404, 'PDF section not found.');
}

admin('GET', '/admin/section-questions', async ({ query }) => {
  const lessonId = Number(query.get('lesson_id'));
  const sectionId = Number(query.get('section_id'));
  if (![lessonId, sectionId].every(Number.isSafeInteger) || lessonId < 1 || sectionId < 1) {
    fail(400, 'Provide a valid lesson_id and section_id.');
  }
  await validateSectionQuestionTarget(lessonId, sectionId);
  return prisma.quizQuestion.findMany({
    where: { sectionLessonId: lessonId, sectionId },
    orderBy: [{ sort: 'asc' }, { id: 'asc' }],
  });
});

admin('POST', '/admin/section-questions', async c => {
  const body = await c.json() as Record<string, unknown>;
  const lessonId = Number(body.lesson_id);
  const sectionId = Number(body.section_id);
  if (![lessonId, sectionId].every(Number.isSafeInteger) || lessonId < 1 || sectionId < 1) {
    fail(400, 'Provide a valid lesson_id and section_id.');
  }
  await validateSectionQuestionTarget(lessonId, sectionId);
  const fields = sectionQuestionFields(body);
  const question = await prisma.quizQuestion.create({
    data: { ...fields, sectionLessonId: lessonId, sectionId, status: 'draft' },
  });
  await audit(c.user.id, 'section_question_create', { lessonId, sectionId, questionId: question.id });
  touch();
  return { id: question.id, status: question.status };
});

admin('PUT', '/admin/section-questions/:id', async c => {
  const id = idOf(c.params.id);
  const question = await prisma.quizQuestion.findUnique({ where: { id } });
  const sectionQuestion = question ?? fail(404, 'Section question not found.');
  if (sectionQuestion.quizId !== null || !sectionQuestion.sectionLessonId || !sectionQuestion.sectionId) {
    fail(404, 'Section question not found.');
  }
  const body = await c.json() as Record<string, unknown>;
  const fields = sectionQuestionFields({
    prompt: body.prompt ?? sectionQuestion.prompt,
    options: body.options ?? sectionQuestion.options,
    answer_index: body.answer_index ?? sectionQuestion.answerIndex,
    explanation: body.explanation ?? sectionQuestion.explanation,
    sort: body.sort ?? sectionQuestion.sort,
  });
  const status = body.status === undefined ? sectionQuestion.status : String(body.status);
  if (status !== 'draft' && status !== 'approved') fail(400, 'Status must be draft or approved.');
  const updated = await prisma.quizQuestion.update({ where: { id }, data: { ...fields, status } });
  await audit(c.user.id, 'section_question_update', { questionId: id, status });
  touch();
  return { id: updated.id, status: updated.status };
});

admin('DELETE', '/admin/section-questions/:id', async c => {
  const id = idOf(c.params.id);
  const question = await prisma.quizQuestion.findUnique({ where: { id }, select: { quizId: true, sectionLessonId: true } });
  if (!question || question.quizId !== null || !question.sectionLessonId) fail(404, 'Section question not found.');
  await prisma.quizQuestion.delete({ where: { id } });
  await audit(c.user.id, 'section_question_delete', { questionId: id });
  touch();
  return { ok: true };
});

// ── Course progress monitoring ──
admin('GET', '/admin/progress', async ({ query }) => {
  const cid = query.get('course_id');
  if (cid) {
    const courseId = idOf(cid);
    const enrollments = await prisma.enrollment.findMany({
      where: { courseId }, orderBy: { createdAt: 'desc' }, take: 300,
      include: { user: { select: { username: true, fullName: true, country: true } } },
    });
    const total = await prisma.lesson.count({ where: { courseId } });
    const done = await prisma.lessonProgress.groupBy({ by: ['userId'], where: { courseId }, _count: true });
    const byUser = new Map(done.map(d => [d.userId, d._count]));
    return { total_lessons: total, items: enrollments.map(({ user, ...e }) => ({ user_id: e.userId, username: user.username, full_name: user.fullName, country: user.country, lessons_done: byUser.get(e.userId) ?? 0, completed_at: e.completedAt, cert_code: e.certCode })) };
  }
  const courses = await prisma.course.findMany({
    orderBy: { id: 'desc' }, take: 100,
    select: { id: true, title: true, published: true, enrolments: true, _count: { select: { lessons: true, enrollments: true } } },
  });
  const completions = await prisma.enrollment.groupBy({ by: ['courseId'], where: { completedAt: { not: null } }, _count: true });
  const byCourse = new Map(completions.map(c => [c.courseId, c._count]));
  return courses.map(({ _count, ...c }) => ({ ...c, lessons: _count.lessons, enrolled: _count.enrollments, completed: byCourse.get(c.id) ?? 0 }));
});

// ── Enrollments ──
admin('GET', '/admin/enrollments', async ({ query }) => {
  const cid = query.get('course_id');
  const uid = query.get('user_id');
  const where: Prisma.EnrollmentWhereInput = {};
  if (cid) where.courseId = idOf(cid);
  if (uid) where.userId = idOf(uid);
  const rows = await prisma.enrollment.findMany({
    where, orderBy: { createdAt: 'desc' }, take: 300,
    include: { user: { select: { username: true, fullName: true, country: true } }, course: { select: { title: true, lessons: { select: { id: true } } } } },
  });
  const courseIds = [...new Set(rows.map(r => r.courseId))];
  const userIds = [...new Set(rows.map(r => r.userId))];
  const progress = await prisma.lessonProgress.groupBy({ by: ['userId', 'courseId'], where: { userId: { in: userIds }, courseId: { in: courseIds } }, _count: true });
  const progMap = new Map(progress.map(p => [`${p.userId}:${p.courseId}`, p._count]));
  return rows.map(({ user, course, ...e }) => ({
    ...e, username: user.username, full_name: user.fullName, country: user.country,
    course_title: course.title, total_lessons: course.lessons.length,
    lessons_done: progMap.get(`${e.userId}:${e.courseId}`) ?? 0,
  }));
});

admin('GET', '/admin/certificates', async () => prisma.enrollment.findMany({
  where: { certCode: { not: null } },
  orderBy: { completedAt: 'desc' },
  take: 200,
  select: {
    certCode: true, completedAt: true, createdAt: true,
    user: { select: { fullName: true, username: true, memberId: true } },
    course: { select: { title: true } },
  },
}));

// ── KYC (one definition of each route) ──
admin('GET', '/admin/kyc', async ({ query }) => {
  const status = query.get('status')?.trim();
  const rows = await prisma.kycCheck.findMany({
    where: status && status !== 'all' ? { user: { kycStatus: status } } : {},
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { user: { select: { id: true, username: true, memberId: true, fullName: true, country: true, kycTier: true, kycStatus: true } } },
  });
  return rows.map(({ user, ...r }) => ({
    ...r,
    username: user.username,
    member_id: user.memberId,
    country: user.country,
    kyc_tier: user.kycTier,
    kyc_status: user.kycStatus,
    user_id: user.id,
  }));
});

admin('POST', '/admin/kyc/:userId/approve', async c => {
  const userId = idOf(c.params.userId);
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, suspended: true } });
  if (!u) fail(404, 'User not found.');
  if (u!.suspended) fail(409, 'A suspended account cannot be verified.');
  const b = await c.json().catch(() => ({})) as Record<string, unknown>;
  const note = cleanNote(b.note);
  await prisma.$transaction(async tx => {
    await tx.user.update({ where: { id: userId }, data: { kycTier: 2, kycStatus: 'verified' } });
    // Evidence row: who approved this manually. Adjust field names to match your KycCheck model.
    await tx.kycCheck.create({ data: { userId, kind: 'manual_review', provider: 'admin', providerRef: `admin-${c.user.id}-${Date.now()}`, result: 'approved' } });
    await tx.auditLog.create({ data: { actor: c.user.id, action: 'kyc_approved', detail: { userId, note } } });
  });
  return { ok: true };
});

admin('POST', '/admin/kyc/:userId/reject', async c => {
  const userId = idOf(c.params.userId);
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!u) fail(404, 'User not found.');
  const b = await c.json().catch(() => ({})) as Record<string, unknown>;
  const note = cleanNote(b.note);
  await prisma.$transaction(async tx => {
    // Rejection also removes withdrawal access, even for previously verified accounts.
    await tx.user.update({ where: { id: userId }, data: { kycStatus: 'rejected', kycTier: 1 } });
    await tx.auditLog.create({ data: { actor: c.user.id, action: 'kyc_rejected', detail: { userId, note } } });
  });
  await prisma.notification.create({ data: { userId, title: 'Identity check failed', body: 'Your payout account could not be verified. Please contact support.', link: '/withdraw' } });
  return { ok: true };
});

admin('POST', '/admin/kyc/:userId/request-info', async c => {
  const userId = idOf(c.params.userId);
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!u) fail(404, 'User not found.');
  const b = await c.json().catch(() => ({})) as Record<string, unknown>;
  const note = cleanNote(b.note);
  await prisma.$transaction(async tx => {
    await tx.user.update({ where: { id: userId }, data: { kycStatus: 'pending', kycTier: 1 } });
    await tx.auditLog.create({ data: { actor: c.user.id, action: 'kyc_info_requested', detail: { userId, note } } });
  });
  await prisma.notification.create({ data: { userId, title: 'More information needed', body: note || 'Please contact support to complete your identity check.', link: '/withdraw' } });
  return { ok: true };
});

// ── Analytics (counts computed in the database) ──
admin('GET', '/admin/analytics', async () => {
  const now = new Date();
  const weeks = 8;
  const weekly = await Promise.all(Array.from({ length: weeks }, (_, i) => {
    const to = new Date(now.getTime() - (weeks - 1 - i) * 7 * 864e5);
    const from = new Date(to.getTime() - 7 * 864e5);
    return prisma.event.groupBy({ by: ['kind'], where: { createdAt: { gt: from, lte: i === weeks - 1 ? now : to } }, _count: true });
  }));
  const buckets: Record<string, number[]> = {};
  weekly.forEach((rows, i) => {
    for (const row of rows) { buckets[row.kind] ??= Array(weeks).fill(0); buckets[row.kind][i] = row._count; }
  });

  // Cohort funnel: of the learners who started signup, how many reached each later stage.
  // Raw SQL assumes the default table/column names for the Event model; adjust if you used @@map.
  const [f] = await prisma.$queryRaw<{ signup: number; activated: number; section: number; certificate: number }[]>(Prisma.sql`
    SELECT COUNT(DISTINCT s."userId")::int AS signup,
           COUNT(DISTINCT a."userId")::int AS activated,
           COUNT(DISTINCT sec."userId")::int AS section,
           COUNT(DISTINCT cert."userId")::int AS certificate
    FROM "Event" s
    LEFT JOIN "Event" a ON a."userId" = s."userId" AND a.kind = 'activation_paid'
    LEFT JOIN "Event" sec ON sec."userId" = s."userId" AND sec.kind = 'section_started'
    LEFT JOIN "Event" cert ON cert."userId" = s."userId" AND cert.kind = 'first_certificate'
    WHERE s.kind = 'signup_started' AND s."userId" IS NOT NULL`);
  const funnel = [
    { kind: 'signup_started', users: f?.signup ?? 0 },
    { kind: 'activation_paid', users: f?.activated ?? 0 },
    { kind: 'section_started', users: f?.section ?? 0 },
    { kind: 'first_certificate', users: f?.certificate ?? 0 },
  ];

  // Real NPS: % promoters (9-10) minus % detractors (0-6).
  const dist = await prisma.npsResponse.groupBy({ by: ['score'], _count: true });
  const count = dist.reduce((s, r) => s + r._count, 0);
  const promoters = dist.filter(r => r.score >= 9).reduce((s, r) => s + r._count, 0);
  const detractors = dist.filter(r => r.score <= 6).reduce((s, r) => s + r._count, 0);
  const average = count ? Math.round((dist.reduce((s, r) => s + r.score * r._count, 0) / count) * 10) / 10 : null;
  const nps = count ? Math.round(((promoters - detractors) / count) * 100) : null;
  const distribution = Array.from({ length: 11 }, (_, score) => ({ score, count: dist.find(r => r.score === score)?._count ?? 0 }));

  return { weeks, buckets, funnel, nps: { count, nps, avg: average, distribution } };
});

// ── Instructors (admin-role users) ──
admin('GET', '/admin/instructors', async () => {
  const rows = await prisma.user.findMany({
    where: { role: { in: ['admin', 'instructor'] } }, orderBy: { id: 'asc' },
    select: { id: true, memberId: true, username: true, email: true, fullName: true, country: true, role: true, suspended: true, registeredAt: true },
  });
  const counts = await prisma.course.groupBy({
    by: ['author'], where: { author: { in: rows.map(row => row.fullName) } }, _count: true,
  });
  const coursesByAuthor = new Map(counts.map(row => [row.author, row._count]));
  return rows.map(row => ({ ...row, courses: coursesByAuthor.get(row.fullName) ?? 0 }));
});
admin('POST', '/admin/instructors', async c => {
  const b = await c.json() as Record<string, unknown>;
  const username = String(b.username || '').trim().toLowerCase();
  const email = String(b.email || '').trim().toLowerCase();
  const fullName = String(b.full_name || '').trim();
  const password = String(b.password || '');
  const country = b.country === 'NG' ? 'NG' : 'GH';
  if (!/^[a-z0-9_]{3,20}$/.test(username)) fail(400, 'Username must be 3-20 letters, numbers or underscores.');
  if (!/^\S+@\S+\.\S+$/.test(email)) fail(400, 'Enter a valid email address.');
  if (fullName.length < 3) fail(400, 'Enter the instructor name.');
  if (!/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(password)) fail(400, 'Password needs 8+ characters with a letter and a number.');
  if (await prisma.user.findFirst({ where: { OR: [{ username }, { email }] } })) fail(400, 'That username or email is already registered.');
  let memberId: string;
  do { memberId = 'SL' + crypto.randomInt(1e6, 1e7); } while (await prisma.user.findUnique({ where: { memberId } }));
  const { data: authUser, error: authError } = await supabaseAdmin().auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { full_name: fullName },
  });
  if (authError || !authUser.user) {
    if (authError?.status === 422) fail(400, 'That email is already registered.');
    throw authError ?? new Error('Supabase did not create an instructor authentication user.');
  }
  let u: Awaited<ReturnType<typeof prisma.user.create>>;
  try {
    u = await prisma.user.create({
      data: {
        memberId, username, email, supabaseUserId: authUser.user.id, fullName,
        country, phone: String(b.phone || '+233000000000'), passwordHash: null,
        role: 'instructor', status: 'activated', eligible: false, emailVerified: true, deadlineAt: new Date(),
      },
    });
  } catch (error) {
    const { error: deleteError } = await supabaseAdmin().auth.admin.deleteUser(authUser.user.id);
    if (deleteError) console.error(JSON.stringify({ level: 'error', event: 'orphan_supabase_auth_user' }));
    throw error;
  }
  await audit(c.user.id, 'instructor_create', { id: u.id, username });
  return { id: u.id };
});
admin('PATCH', '/admin/instructors/:id', async c => {
  const id = idOf(c.params.id);
  const b = await c.json() as Record<string, unknown>;
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u) fail(404, 'Not found.');
  if (u!.id === c.user.id) fail(400, 'You cannot change your own role or suspension.');
  const role = b.role === 'admin' || b.role === 'instructor' || b.role === 'member' ? String(b.role) : u!.role;
  // M-06: promoting someone to admin is not done through the API. Do it directly in the database.
  if (role === 'admin' && u!.role !== 'admin') fail(403, 'Administrator promotion is not allowed through the API.');
  if (u!.role === 'admin' && role !== 'admin' && (await prisma.user.count({ where: { role: 'admin' } })) <= 1)
    fail(400, 'You cannot remove the last administrator.');
  const suspended = b.suspended !== undefined ? !!b.suspended : u!.suspended;
  await prisma.user.update({ where: { id: u!.id }, data: { role, suspended } });
  if (role !== u!.role || suspended !== u!.suspended) await revokeSessions(u!.id);
  await audit(c.user.id, 'instructor_update', { id: u!.id, from: u!.role, role, suspended });
  return { ok: true };
});