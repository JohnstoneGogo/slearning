import crypto from 'node:crypto';
import type { Session } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Prisma, User } from '@prisma/client';
import { prisma } from '../db';
import { CUR, APP_URL, audit, balances, cfg, clearCache, creditReferralReward, entry, fail, limit, lockUser, makeToken, notify, secret, signedPath, useToken } from '../core';
import { authSessionIdFromRequest, registerAuthSession, userFrom } from '../auth';
import { decryptPendingSession, encryptPendingSession, hashLoginCode, verifyLoginCode } from '../auth-challenge';
import { mail } from '../mail';
import { member, pub, Res } from '../router';
import { isLessonInPublishedCourse } from '../lesson-access';
import { canAccessCourse } from '../course-access';
import { createPrivateFileUrl, uploadPublicFile } from '../storage';
import { createSupabaseAuthClient } from '../supabase-auth';
import { supabaseAdmin } from '../supabase-admin';
import * as data from '../data';
import { readPdfOutline } from '../../lib/pdf-outline';
import { parsePdfPageScale } from '../../lib/pdf-render-options';
import { canReadSectionPage, isTableOfContentsSection, publicPreviewSectionIndices } from '../../lib/section-access';
import { gradeSectionAttempt, isSectionUnlocked, passMarkCount, allSectionQuizzesPassed } from '../../lib/section-quiz';
import '../payments';
import { trackEvent } from '../analytics';

const sendVerify = async (u: User) =>
  mail(u.email, 'Verify your email',
    `Hi ${u.fullName.split(' ')[0]},\n\nConfirm your email address:\n${APP_URL}/verify?token=${await makeToken(u.id, 'verify', 60 * 24)}\n\nThis link expires in 24 hours.`);

export const present = async (u: User) => {
  const { passwordHash, supabaseUserId, ...r } = u;
  return { ...r, currency: CUR[u.country], balances: await balances(prisma, u.id) };
};

const sessionPayload = (session: Session) => ({
  access_token: session.access_token,
  refresh_token: session.refresh_token,
  expires_at: session.expires_at ?? Math.floor(Date.now() / 1000 + session.expires_in),
  token_type: session.token_type,
});

const authenticatedSession = async (user: User, session: Session, status = 200) => {
  await registerAuthSession(user.id, session.access_token);
  return new Res({ session: sessionPayload(session), user: await present(user) }, status);
};

/** Check magic bytes to verify actual file type, not just the declared Content-Type. */
function checkImageMagic(buf: Buffer): void {
  // PNG: 89 50 4E 47 | JPEG: FF D8 FF | WebP: 52 49 46 46 ... 57 45 42 50 | GIF: 47 49 46 38
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isWebp = buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50;
  const isGif = buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38;
  if (!isPng && !isJpeg && !isWebp && !isGif) fail(400, 'File content does not match an allowed image type (PNG, JPG, WebP, GIF).');
}

function checkPdfMagic(buf: Buffer): void {
  // PDF: 25 50 44 46 (%PDF)
  if (buf[0] !== 0x25 || buf[1] !== 0x50 || buf[2] !== 0x44 || buf[3] !== 0x46)
    fail(400, 'File content does not appear to be a valid PDF.');
}

// ---------- public content ----------
pub('GET', '/public/config', async () => data.getConfig(), 60);
pub('GET', '/public/facts', async () => data.getFacts(), 60);
pub('GET', '/pages/:slug', async c => data.getPage(c.params.slug), 300);
pub('GET', '/categories', async () => data.getCategories(), 60);
const intParam = (value: string | null, fallback: number, min: number, max?: number) => {
  const n = Number(value ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  const i = Math.trunc(n);
  if (i < min) return min;
  if (max !== undefined && i > max) return max;
  return i;
};

pub('GET', '/courses', async ({ query: q }) => data.listCourses({
  category: q.get('category') && /^\d+$/.test(q.get('category')!) ? q.get('category')! : undefined,
  q: q.get('q') || undefined,
  level: q.get('level') || undefined,
  sort: q.get('sort') || undefined,
  access: q.get('access') === 'free' || q.get('access') === 'paid' ? q.get('access')! : undefined,
  certificate: q.get('certificate') || undefined,
  duration: ['short', 'medium', 'long'].includes(q.get('duration') || '') ? q.get('duration')! : undefined,
  language: q.get('language')?.trim().slice(0, 64) || undefined,
  limit: intParam(q.get('limit'), 24, 1, 60),
  offset: intParam(q.get('offset'), 0, 0),
}), 60);
pub('GET', '/search', async ({ query }) => {
  const t = (query.get('q') || '').trim();
  return t.length < 2 ? [] : prisma.course.findMany({
    where: { published: true, title: { contains: t, mode: 'insensitive' } },
    orderBy: { enrolments: 'desc' }, take: 6, select: { id: true, title: true },
  });
});
pub('GET', '/courses/:id', async c => data.getCourse(+c.params.id), 60);
pub('GET', '/courses/:id/reviews', async c => data.getReviews(+c.params.id), 30);
pub('GET', '/certificates/:code', async c => {
  await limit('cert:' + c.ip, 20, 60e3); // L-08: rate limit certificate lookups
  return data.getCertificate(c.params.code);
});

// ---------- auth ----------
const RegisterSchema = z.object({
  username: z.string().regex(/^[a-z0-9_]{3,20}$/i, 'Username must be 3-20 letters, numbers or underscores.').transform(s => s.toLowerCase()),
  full_name: z.string().min(3, 'Enter your full name.').max(100),
  email: z.string().email('Enter a valid email address.').toLowerCase(),
  country: z.enum(['GH', 'NG'], { message: 'Choose Ghana or Nigeria.' }),
  phone: z.string().regex(/^\+?\d{8,15}$/, 'Enter a valid WhatsApp number with country code.'),
  password: z.string().regex(/^(?=.*[A-Za-z])(?=.*\d).{8,}$/, 'Password needs 8+ characters with a letter and a number.'),
  confirm_password: z.string(),
  referrer_id: z.string().optional(),
}).refine(d => d.password === d.confirm_password, { message: 'Passwords do not match.', path: ['confirm_password'] });

const GoogleAuthSchema = z.object({
  access_token: z.string().min(20).max(4096),
  country: z.enum(['GH', 'NG']).optional(),
  phone: z.string().regex(/^\+?\d{8,15}$/, 'Enter a valid WhatsApp number with country code.').optional(),
  full_name: z.string().trim().min(3).max(100).optional(),
  referrer_id: z.string().trim().max(64).optional(),
});

function googleAvatar(userMetadata: Record<string, unknown>) {
  const raw = userMetadata.avatar_url ?? userMetadata.picture;
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

async function newGoogleUsername(email: string): Promise<string> {
  const prefix = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 14);
  const base = prefix.length >= 3 ? prefix : 'student';
  for (let attempt = 0; attempt < 10; attempt++) {
    const username = `${base}_${crypto.randomInt(1000, 100000)}`;
    if (!await prisma.user.findUnique({ where: { username } })) return username;
  }
  return fail(503, 'Could not create a username. Please try again.');
}

pub('POST', '/auth/google', async c => {
  await limit('google-auth:' + c.ip, 12, 15 * 60e3);
  const parsed = GoogleAuthSchema.safeParse(await c.json());
  if (!parsed.success) fail(400, parsed.error.issues[0].message);
  const body = parsed.data!;
  const supabase = createSupabaseAuthClient();
  const { data: authData, error: authError } = await supabase.auth.getUser(body.access_token);
  if (authError || !authData.user)
    fail(401, 'Google sign-in could not be verified. Please try again.');
  const googleUser = authData.user!;
  if (!googleUser.email || !googleUser.email_confirmed_at)
    fail(401, 'Google sign-in could not be verified. Please try again.');
  if (googleUser.app_metadata.provider !== 'google' && !googleUser.identities?.some(identity => identity.provider === 'google'))
    fail(403, 'Please sign in with Google.');

  const email = googleUser.email!.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.suspended) fail(403, 'This account is suspended. Contact support.');
    if (existing.role !== 'member') fail(403, 'Google sign-in is only available for student accounts.');
    if (existing.supabaseUserId && existing.supabaseUserId !== googleUser.id)
      fail(409, 'This email is already linked to a different sign-in account. Contact support.');
    const user = await prisma.user.update({
      where: { id: existing.id },
      data: {
        supabaseUserId: googleUser.id,
        emailVerified: true,
        ...(existing.avatarUrl ? {} : { avatarUrl: googleAvatar(googleUser.user_metadata) }),
      },
    });
    await registerAuthSession(user.id, body.access_token);
    return present(user);
  }

  if (!body.country && !body.phone && !body.full_name) {
    const metadata = googleUser.user_metadata;
    const name = [metadata.full_name, metadata.name].find(value => typeof value === 'string' && value.trim().length >= 3);
    return new Res({
      needs_profile: true,
      email,
      full_name: typeof name === 'string' ? name.trim().slice(0, 100) : '',
      avatar_url: googleAvatar(metadata),
    });
  }
  if (!body.country || !body.phone || !body.full_name)
    fail(400, 'Enter your name, country, and WhatsApp number to finish signup.');
  const country = body.country!;
  const phone = body.phone!;
  const fullName = body.full_name!;

  let referrerId: number | null = null;
  if (body.referrer_id) {
    const referrer = await prisma.user.findFirst({
      where: { memberId: { equals: body.referrer_id!, mode: 'insensitive' }, role: 'member', suspended: false },
    });
    if (!referrer) fail(400, 'That referrer ID was not found.');
    referrerId = referrer!.id;
  }

  let memberId: string;
  do { memberId = 'SL' + crypto.randomInt(1e6, 1e7); } while (await prisma.user.findUnique({ where: { memberId } }));
  const metadata = googleUser.user_metadata;
  let user: User;
  try {
    user = await prisma.user.create({
      data: {
        memberId,
        username: await newGoogleUsername(email),
        email,
        supabaseUserId: googleUser.id,
        fullName,
        country,
        phone: phone.replace(/[\s-]/g, ''),
        referrerId,
        emailVerified: true,
        avatarUrl: googleAvatar(metadata),
        deadlineAt: new Date(Date.now() + (await cfg<number>('task_deadline_hours')) * 3600e3),
      },
    });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
      const raced = await prisma.user.findUnique({ where: { email } });
      if (raced) {
        if (raced.suspended) fail(403, 'This account is suspended. Contact support.');
        if (raced.role !== 'member') fail(403, 'Google sign-in is only available for student accounts.');
        if (raced.supabaseUserId && raced.supabaseUserId !== googleUser.id)
          fail(409, 'This email is already linked to a different sign-in account. Contact support.');
        const user = await prisma.user.update({
          where: { id: raced.id },
          data: { supabaseUserId: googleUser.id, emailVerified: true },
        });
        await registerAuthSession(user.id, body.access_token);
        return present(user);
      }
    }
    throw error;
  }
  await notify(prisma, user.id, 'Welcome', 'Your student account is ready. Complete activation to access your learning account.', '/activate');
  trackEvent('signup_started', { userId: user.id, country: user.country });
  await registerAuthSession(user.id, body.access_token);
  return present(user);
});

pub('POST', '/auth/register', async c => {
  await limit('reg:' + c.ip, 10, 3600e3);
  const parsed = RegisterSchema.safeParse(await c.json());
  if (!parsed.success) fail(400, parsed.error.issues[0].message);
  const b = parsed.data!;
  let referrerId: number | null = null;
  if (b.referrer_id) {
    const r = await prisma.user.findFirst({ where: { memberId: { equals: b.referrer_id.trim(), mode: 'insensitive' } } });
    if (!r) fail(400, 'That referrer ID was not found.');
    referrerId = r!.id;
  }
  if (await prisma.user.findFirst({ where: { OR: [{ username: b.username }, { email: b.email }] } }))
    fail(400, 'That username or email is already registered.');
  let memberId: string;
  do { memberId = 'SL' + crypto.randomInt(1e6, 1e7); } while (await prisma.user.findUnique({ where: { memberId } }));
  const { data: created, error: createError } = await supabaseAdmin().auth.admin.createUser({
    email: b.email,
    password: b.password,
    email_confirm: true,
    user_metadata: { full_name: b.full_name.trim() },
  });
  if (createError || !created.user) {
    if (createError?.code === 'user_already_exists' || createError?.status === 422)
      fail(400, 'That email is already registered. Log in or use Google sign-in.');
    throw createError ?? new Error('Supabase did not create an authentication user.');
  }

  let u: User;
  try {
    u = await prisma.user.create({
      data: {
        memberId, username: b.username, email: b.email, supabaseUserId: created.user.id, fullName: b.full_name.trim(),
        country: b.country, phone: b.phone, referrerId, passwordHash: null,
        deadlineAt: new Date(Date.now() + (await cfg<number>('task_deadline_hours')) * 3600e3),
      },
    });
  } catch (error) {
    const { error: deleteError } = await supabaseAdmin().auth.admin.deleteUser(created.user.id);
    if (deleteError) console.error(JSON.stringify({ level: 'error', event: 'orphan_supabase_auth_user', id: String(created.user.id).replace(/[\r\n]/g, ' ').slice(0, 100) }));
    throw error;
  }

  const { data: signedIn, error: signInError } = await createSupabaseAuthClient().auth.signInWithPassword({
    email: b.email,
    password: b.password,
  });
  if (signInError || !signedIn.session)
    throw signInError ?? new Error('Supabase did not create a session after registration.');

  await notify(prisma, u.id, 'Welcome', 'Your account is created. Verify your email, then activate your account.', '/activate');
  void sendVerify(u).catch(e => console.error(JSON.stringify({ level: 'error', msg: 'sendVerify failed', ts: new Date().toISOString() })));
  trackEvent('signup_started', { userId: u.id, country: u.country });
  return authenticatedSession(u, signedIn.session, 201);
});

pub('POST', '/auth/login', async c => {
  const raw = await c.json() as Record<string, unknown>;
  const id = String(raw.identifier || '').trim().toLowerCase();
  await limit('login:' + c.ip + ':' + id, 8, 15 * 60e3);
  const u = await prisma.user.findFirst({ where: { OR: [{ username: id }, { email: id }] } });
  if (!u || u.suspended || !u.supabaseUserId)
    return fail(401, 'The username/email or password is incorrect.');

  const { data: signedIn, error: signInError } = await createSupabaseAuthClient().auth.signInWithPassword({
    email: u.email,
    password: String(raw.password || ''),
  });
  if (signInError || !signedIn.session)
    return fail(401, 'The username/email or password is incorrect.');
  const session = signedIn.session;

  const { data: claimData, error: claimsError } = await createSupabaseAuthClient().auth.getClaims(session.access_token);
  const claims = claimData?.claims;
  const sessionId = claims?.session_id;
  if (claimsError || !claims || typeof sessionId !== 'string' || claims.sub !== u.supabaseUserId)
    return fail(401, 'The username/email or password is incorrect.');

  const code = String(crypto.randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + 10 * 60e3);
  const pendingSession = encryptPendingSession(sessionPayload(session));
  await prisma.authSession.create({
    data: {
      id: sessionId,
      userId: u.id,
      otpHash: hashLoginCode(sessionId, code),
      otpExpiresAt: expiresAt,
      pendingSession,
    },
  });
  try {
    await mail(u.email, 'Your login code', `Hi ${u.fullName.split(' ')[0]},\n\nYour S Learning login code is: ${code}\n\nThis code expires in 10 minutes. Do not share it with anyone.`);
  } catch (error) {
    await prisma.authSession.delete({ where: { id: sessionId } });
    throw error;
  }
  return new Res({ needs_otp: true, challenge_id: sessionId }, 200);
});

pub('POST', '/auth/otp/verify', async c => {
  await limit('otp:' + c.ip, 10, 15 * 60e3);
  const raw = await c.json() as Record<string, unknown>;
  const challengeId = String(raw.challenge_id || '');
  const code = String(raw.code || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(challengeId) || !/^\d{6}$/.test(code)) fail(400, 'Invalid login code.');
  await limit(`otp:${c.ip}:${challengeId}`, 5, 15 * 60e3);
  const challenge = await prisma.authSession.findUnique({
    where: { id: challengeId },
    include: { user: true },
  });
  if (!challenge || challenge.verifiedAt || !challenge.otpHash || !challenge.pendingSession)
    return fail(401, 'Code expired. Please log in again.');
  if (challenge.user.suspended) return fail(403, 'This account is suspended. Contact support.');
  if (!challenge.otpExpiresAt || challenge.otpExpiresAt <= new Date() || challenge.otpAttempts >= 5) {
    await prisma.authSession.deleteMany({ where: { id: challenge.id, verifiedAt: null } });
    return fail(401, 'Code expired. Please log in again.');
  }
  if (!verifyLoginCode(challenge.id, code, challenge.otpHash)) {
    await prisma.authSession.update({
      where: { id: challenge.id },
      data: { otpAttempts: { increment: 1 } },
    });
    return fail(401, 'Incorrect code. Check your email and try again.');
  }

  const pendingSession = decryptPendingSession(challenge.pendingSession);
  const auth = createSupabaseAuthClient();
  const [{ data: verifiedUser, error: userError }, { data: verifiedClaims, error: claimsError }] = await Promise.all([
    auth.auth.getUser(pendingSession.access_token),
    auth.auth.getClaims(pendingSession.access_token),
  ]);
  if (
    userError || claimsError || !verifiedUser.user || verifiedUser.user.id !== challenge.user.supabaseUserId
    || verifiedClaims?.claims?.session_id !== challenge.id
  ) {
    await prisma.authSession.deleteMany({ where: { id: challenge.id, verifiedAt: null } });
    return fail(401, 'Code expired. Please log in again.');
  }

  const approved = await prisma.authSession.updateMany({
    where: {
      id: challenge.id,
      userId: challenge.userId,
      verifiedAt: null,
      otpHash: challenge.otpHash,
      otpExpiresAt: { gt: new Date() },
      otpAttempts: { lt: 5 },
    },
    data: { verifiedAt: new Date(), otpHash: null, otpExpiresAt: null, pendingSession: null },
  });
  if (approved.count !== 1) return fail(401, 'Code expired. Please log in again.');
  if (challenge.user.role === 'admin') await audit(challenge.user.id, 'admin_login', { ip: c.ip, ua: c.req.headers.get('user-agent')?.slice(0, 120) });
  return new Res({ session: pendingSession, user: await present(challenge.user) });
});

pub('POST', '/auth/logout', async ({ req }) => {
  const sessionId = await authSessionIdFromRequest(req);
  if (sessionId) await prisma.authSession.deleteMany({ where: { id: sessionId } });
  return { ok: true };
});

pub('POST', '/auth/verify', async c => {
  const id = await useToken((await c.json() as Record<string, unknown>).token, 'verify');
  await prisma.user.update({ where: { id }, data: { emailVerified: true } });
  await notify(prisma, id, 'Email verified', 'Thanks. Your email address is confirmed.', '/dashboard');
  return { ok: true };
});

member('POST', '/auth/resend', async ({ user }) => {
  await limit('rs:' + user.id, 3, 3600e3);
  if (!user.emailVerified) await sendVerify(user);
  return { ok: true };
});

pub('POST', '/auth/forgot', async c => {
  await limit('fg:' + c.ip, 5, 3600e3);
  const u = await prisma.user.findUnique({ where: { email: String((await c.json() as Record<string, unknown>).email || '').trim().toLowerCase() } });
  if (u && !u.suspended)
    await mail(u.email, 'Reset your password',
      `Reset your password here:\n${APP_URL}/reset?token=${await makeToken(u.id, 'reset', 60)}\n\nThe link expires in 1 hour. If you did not ask for this, ignore this email.`);
  return { ok: true, message: 'If that email is registered, a reset link is on its way.' };
});

pub('POST', '/auth/reset', async c => {
  const raw = await c.json() as Record<string, unknown>;
  if (!/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(String(raw.password || ''))) fail(400, 'Password needs 8+ characters with a letter and a number.');
  const userId = await useToken(raw.token, 'reset');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const supabaseUserId = user.supabaseUserId;
  if (!supabaseUserId) return fail(409, 'This account has not been migrated to Supabase Auth yet.');
  const { error } = await supabaseAdmin().auth.admin.updateUserById(supabaseUserId, { password: String(raw.password) });
  if (error) throw error;
  await prisma.authSession.deleteMany({ where: { userId: user.id } });
  return { ok: true };
});

// ---------- member ----------
member('GET', '/me', async ({ user }) => present(user));

const PatchMeSchema = z.object({
  full_name: z.string().min(3).max(100).optional(),
  phone: z.string().regex(/^\+?\d{8,15}$/, 'Enter a valid phone number.').optional(),
  avatar_url: z.string().url().max(500).nullable().optional(),
});

member('PATCH', '/me', async ({ user, json }) => {
  const parsed = PatchMeSchema.safeParse(await json());
  if (!parsed.success) fail(400, parsed.error.issues[0].message);
  const b = parsed.data!;
  const upd: Record<string, unknown> = {};
  if (b.full_name) upd.fullName = b.full_name.trim();
  if (b.phone) upd.phone = b.phone.replace(/[\s-]/g, '');
  if (b.avatar_url !== undefined) upd.avatarUrl = b.avatar_url || null;
  if (Object.keys(upd).length) await prisma.user.update({ where: { id: user.id }, data: upd });
  return present(await prisma.user.findUniqueOrThrow({ where: { id: user.id } }));
});

member('POST', '/me/avatar', async ({ user, req }) => {
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length || buf.length > 5e6) fail(400, 'No file received (max 5 MB).');
  checkImageMagic(buf); // M-08: verify by magic bytes, not Content-Type
  const sharp = (await import('sharp')).default;
  const id = (await import('node:crypto')).randomBytes(12).toString('hex');
  const avatar = await sharp(buf).rotate().resize(200, 200, { fit: 'cover' }).webp({ quality: 85 }).toBuffer();
  const avatarUrl = await uploadPublicFile(id + '-av.webp', avatar);
  await prisma.user.update({ where: { id: user.id }, data: { avatarUrl } });
  return { url: avatarUrl };
});

member('POST', '/me/password', async ({ user, json }) => {
  const raw = await json() as Record<string, unknown>;
  if (!/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(String(raw.password || ''))) fail(400, 'Password needs 8+ characters with a letter and a number.');
  const supabaseUserId = user.supabaseUserId;
  if (!supabaseUserId) return fail(409, 'This account has not been migrated to Supabase Auth yet.');
  const { data: signedIn, error: signInError } = await createSupabaseAuthClient().auth.signInWithPassword({
    email: user.email,
    password: String(raw.current || ''),
  });
  if (signInError || !signedIn.session) return fail(400, 'Current password is incorrect.');
  const session = signedIn.session;
  const { error: updateError } = await supabaseAdmin().auth.admin.updateUserById(supabaseUserId, { password: String(raw.password) });
  if (updateError) throw updateError;
  await prisma.authSession.deleteMany({ where: { userId: user.id } });
  const { error: revokeError } = await supabaseAdmin().auth.admin.signOut(session.access_token, 'global');
  if (revokeError) throw revokeError;
  return { ok: true };
});

member('GET', '/me/notifications', async ({ user }) =>
  prisma.notification.findMany({ where: { userId: user.id }, orderBy: { id: 'desc' }, take: 50 }));

member('POST', '/me/notifications/read', async ({ user }) => {
  await prisma.notification.updateMany({ where: { userId: user.id, read: false }, data: { read: true } });
  return { ok: true };
});

member('GET', '/me/referrals', async ({ user }) => ({
  member_id: user.memberId,
  referrer: user.referrerId ? (await prisma.user.findUnique({ where: { id: user.referrerId } }))?.memberId ?? null : null,
  count: await prisma.user.count({ where: { referrerId: user.id } }),
}));

member('POST', '/me/activate', async ({ user }) => {
  await prisma.$transaction(async tx => {
    await lockUser(tx, user.id);
    const u = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
    if (u.status === 'activated') fail(409, 'Your account is already active.');
    const p = await tx.payment.findFirst({ where: { userId: u.id, kind: 'activation', status: 'success', consumed: false }, orderBy: { id: 'desc' } });
    if (!p) fail(402, 'We could not find a verified payment for this account.');
    if (!(await tx.payment.updateMany({ where: { id: p!.id, consumed: false }, data: { consumed: true } })).count)
      fail(409, 'This payment was already used.');
    await tx.user.update({ where: { id: u.id }, data: { status: 'activated', eligible: true } });
    await notify(tx, u.id, 'Account activated', 'Welcome aboard. All member features are unlocked.', '/dashboard');
  });
  await audit(user.id, 'activate');
  trackEvent('activation_paid', { userId: user.id, country: user.country });
  return present(await prisma.user.findUniqueOrThrow({ where: { id: user.id } }));
});

// ---------- learning ----------
async function percents(userId: number, courseIds: number[]) {
  const [totals, done] = await Promise.all([
    prisma.lesson.groupBy({ by: ['courseId'], where: { courseId: { in: courseIds } }, _count: true }),
    prisma.lessonProgress.groupBy({ by: ['courseId'], where: { userId, courseId: { in: courseIds } }, _count: true }),
  ]);
  const t = new Map(totals.map(x => [x.courseId, x._count]));
  const d = new Map(done.map(x => [x.courseId, x._count]));
  return (id: number) => Math.floor(((d.get(id) || 0) * 100) / Math.max(t.get(id) || 0, 1));
}

const enrol = async (tx: Prisma.TransactionClient | typeof prisma, userId: number, courseId: number) => {
  if ((await tx.enrollment.createMany({ data: [{ userId, courseId }], skipDuplicates: true })).count)
    await tx.course.update({ where: { id: courseId }, data: { enrolments: { increment: 1 } } });
};
const requireActivatedAccount = (user: { status: string }) => {
  if (!canAccessCourse(user.status === 'activated')) {
    fail(402, 'Activate your account with the activation fee to access course content.');
  }
};

member('GET', '/me/courses', async ({ user }) => {
  const rows = await prisma.enrollment.findMany({ where: { userId: user.id }, include: { course: true }, orderBy: { createdAt: 'desc' } });
  const pc = await percents(user.id, rows.map(r => r.courseId));
  return rows.sort((a, b) => +!!a.completedAt - +!!b.completedAt).map(({ course: c, completedAt, certCode }) => ({
    id: c.id, title: c.title, author: c.author, coverUrl: c.coverUrl, minutes: c.minutes, level: c.level,
    rating: c.rating, ratingCount: c.ratingCount, rewardEligible: c.rewardEligible, completedAt, certCode, percent: pc(c.id),
  }));
});

member('GET', '/me/bookmarks', async ({ user }) =>
  (await prisma.bookmark.findMany({ where: { userId: user.id }, include: { course: true } })).map(b => b.course));

member('GET', '/courses/:id/me', async ({ user, params }) => {
  const id = +params.id;
  const [course, e] = await Promise.all([
    prisma.course.findFirst({ where: { id, published: true }, select: { id: true } }),
    prisma.enrollment.findUnique({ where: { userId_courseId: { userId: user.id, courseId: id } } }),
  ]);
  if (!course) return fail(404, 'Course not found.');
  const pc = await percents(user.id, [id]);
  return {
    enrolled: !!e, percent: e ? pc(id) : 0, completed: !!e?.completedAt, cert_code: e?.certCode ?? null,
    has_access: canAccessCourse(user.status === 'activated'),
    done: (await prisma.lessonProgress.findMany({ where: { userId: user.id, courseId: id }, select: { lessonId: true } })).map(r => r.lessonId),
    bookmarked: !!(await prisma.bookmark.findUnique({ where: { userId_courseId: { userId: user.id, courseId: id } } })),
  };
});

member('POST', '/courses/:id/enroll', async ({ user, params }) => {
  const id = +params.id;
  const course = await prisma.course.findFirst({ where: { id, published: true }, select: { id: true } });
  if (!course) return fail(404, 'Course not found.');
  requireActivatedAccount(user);
  await enrol(prisma, user.id, +params.id);
  return { ok: true };
});

member('POST', '/courses/:id/bookmark', async ({ user, params }) => {
  const k = { userId_courseId: { userId: user.id, courseId: +params.id } };
  if (await prisma.bookmark.findUnique({ where: k })) { await prisma.bookmark.delete({ where: k }); return { bookmarked: false }; }
  await prisma.bookmark.create({ data: { userId: user.id, courseId: +params.id } });
  return { bookmarked: true };
});

member('GET', '/lessons/:id', async ({ user, params }) => {
  const lesson = await prisma.lesson.findUnique({
    where: { id: +params.id },
    include: { course: { select: { published: true } } },
  }) ?? fail(404, 'Lesson not found.');
  if (!isLessonInPublishedCourse(lesson)) fail(404, 'Lesson not found.');
  requireActivatedAccount(user);
  await enrol(prisma, user.id, lesson.courseId);
  const { course: _course, ...l } = lesson;
  const [resources, quiz] = await Promise.all([
    data.getLessonResources(l.id),
    data.getQuizForLesson(l.id, user.id),
  ]);
  return {
    ...l,
    url: l.kind === 'pdf' ? null : l.url?.startsWith('private:') ? signedPath(l.url.slice(8)) : l.url,
    resources,
    quiz,
  };
});

member('GET', '/lessons/:id/outline', async ({ user, params }) => {
  const lesson = await prisma.lesson.findUnique({
    where: { id: +params.id },
    select: {
      id: true, courseId: true, kind: true, preview: true, url: true,
      pdfOutline: true, outlineStatus: true,
      course: { select: { published: true } },
    },
  });
  if (!lesson) fail(404, 'PDF lesson not found.');
  if (lesson!.kind !== 'pdf' || !lesson!.course.published) fail(404, 'PDF lesson not found.');
  requireActivatedAccount(user);
  const outline = lesson!.outlineStatus === 'ready' ? readPdfOutline(lesson!.pdfOutline) : null;
  if (!outline) fail(404, 'PDF outline is not available.');
  return { pdf_outline: outline };
});

async function loadPdfSection(lessonId: number, sectionId: number) {
  const lesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
    select: {
      id: true, courseId: true, kind: true, preview: true, url: true,
      pdfOutline: true, outlineStatus: true, course: { select: { published: true } },
    },
  });
  const pdfLesson = lesson ?? fail(404, 'PDF lesson not found.');
  if (pdfLesson.kind !== 'pdf' || !pdfLesson.course.published) fail(404, 'PDF lesson not found.');
  const outline = pdfLesson.outlineStatus === 'ready' ? readPdfOutline(pdfLesson.pdfOutline) : null;
  const pdfOutline = outline ?? fail(404, 'PDF outline is not available.');
  const index = pdfOutline.flat.findIndex(section => section.id === sectionId);
  if (index < 0) fail(404, 'PDF section not found.');
  const section = pdfOutline.flat[index];
  if (!section.start_page || !section.end_page) fail(404, 'PDF section has no page range.');
  return { lesson: pdfLesson, outline: pdfOutline, section, index };
}

function requireSectionAccess(user: { status: string }) {
  requireActivatedAccount(user);
}

async function requirePreviousSectionComplete(
  userId: number,
  lessonId: number,
  sections: NonNullable<ReturnType<typeof readPdfOutline>>['flat'],
  index: number,
) {
  if (index === 0) return;
  const previous = sections[index - 1];
  const progress = await prisma.sectionProgress.findUnique({
    where: { userId_lessonId_sectionId: { userId, lessonId, sectionId: previous.id } },
    select: { completedAt: true },
  });
  if (!progress?.completedAt) fail(403, 'Pass the previous section quiz to unlock this section.');
}

member('GET', '/lessons/:id/sections/progress', async ({ user, params }) => {
  const lessonId = Number(params.id);
  if (!Number.isSafeInteger(lessonId) || lessonId < 1) fail(400, 'Invalid lesson ID.');
  const lesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
    select: { id: true, courseId: true, kind: true, preview: true, pdfOutline: true, outlineStatus: true, course: { select: { published: true } } },
  });
  const pdfLesson = lesson ?? fail(404, 'PDF lesson not found.');
  if (pdfLesson.kind !== 'pdf' || !pdfLesson.course.published) fail(404, 'PDF lesson not found.');
  requireSectionAccess(user);
  const outline = pdfLesson.outlineStatus === 'ready' ? readPdfOutline(pdfLesson.pdfOutline) : null;
  const pdfOutline = outline ?? fail(404, 'PDF outline is not available.');
  const progress = await prisma.sectionProgress.findMany({
    where: { userId: user.id, lessonId },
    select: { sectionId: true, lastPageViewed: true, bestScore: true, attempts: true, completedAt: true },
  });
  const bySection = new Map(progress.map(row => [row.sectionId, row]));
  return {
    sections: pdfOutline.flat.map((section, index) => {
      const current = bySection.get(section.id);
      const previous = index > 0 ? bySection.get(pdfOutline.flat[index - 1].id) : undefined;
      return {
        section_id: section.id,
        unlocked: isSectionUnlocked(index, Boolean(current?.completedAt), Boolean(previous?.completedAt)),
        completed: Boolean(current?.completedAt),
        best_score: current?.bestScore ?? 0,
        attempts: current?.attempts ?? 0,
      };
    }),
  };
});

pub('GET', '/lessons/:id/sections/:sectionId/pages/:page', async ({ params, req, ip, query }) => {
  const lessonId = Number(params.id);
  const sectionId = Number(params.sectionId);
  const pageNumber = Number(params.page);
  if (![lessonId, sectionId, pageNumber].every(Number.isSafeInteger) ||
      lessonId < 1 || sectionId < 1 || pageNumber < 1) {
    fail(400, 'Invalid lesson, section, or page number.');
  }

  const lesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
    select: {
      id: true, kind: true, preview: true, url: true, pdfOutline: true, outlineStatus: true,
      courseId: true, course: { select: { published: true } },
    },
  }) ?? fail(404, 'PDF lesson not found.');
  if (lesson.kind !== 'pdf' || !lesson.course.published) fail(404, 'PDF lesson not found.');

  const user = await userFrom(req).catch(() => null);
  const hasFullAccess = user?.status === 'activated';

  // Rate limit: unauthenticated by IP, authenticated by user ID.
  // Authenticated learners get a generous allowance (120 pages / 5 min) to support
  // normal reading. Unauthenticated visitors are limited to the public ToC preview only.
  const rlKey = hasFullAccess && user ? `pdf-page:u${user.id}` : `pdf-page:ip:${ip}`;
  const rlMax = hasFullAccess ? 120 : 20;
  await limit(rlKey, rlMax, 5 * 60e3);

  const scale = parsePdfPageScale(query.get('scale'));
  if (scale === null) fail(400, 'Invalid page image scale.');

  const outline = lesson.outlineStatus === 'ready' ? readPdfOutline(lesson.pdfOutline) : null;
  const pdfOutline = outline ?? fail(404, 'PDF section not found.');
  const section = pdfOutline.flat.find(item => item.id === sectionId)
    ?? fail(404, 'PDF section not found.');
  const sectionIndex = pdfOutline.flat.findIndex(item => item.id === sectionId);
  const previewIndices = lesson.preview ? publicPreviewSectionIndices(pdfOutline.flat) : new Set<number>();
  const publicPreviewSection = previewIndices.has(sectionIndex);
  const isContentsSection = isTableOfContentsSection(section.title);

  // Enrollment check: activated users must be enrolled in the course.
  // The public ToC preview is exempt — it is intentionally accessible without enrollment.
  if (hasFullAccess && user && !publicPreviewSection) {
    const enrolled = await prisma.enrollment.findUnique({
      where: { userId_courseId: { userId: user.id, courseId: lesson.courseId } },
      select: { userId: true },
    });
    if (!enrolled) fail(403, 'Enrol in this course to access its content.');
  }

  if (hasFullAccess && user && !isContentsSection) {
    await requirePreviousSectionComplete(user.id, lesson.id, pdfOutline.flat, sectionIndex);
  }
  if (!canReadSectionPage(hasFullAccess, publicPreviewSection, pageNumber, section.start_page ?? 0, section.end_page ?? 0)) {
    const hasSectionAccess = hasFullAccess || publicPreviewSection;
    if (hasSectionAccess) fail(416, 'Requested page is outside this section.');
    if (user) fail(402, 'Activate your account with the activation fee to read this course.');
    fail(401, 'Log in and activate your account to read the full course.');
  }
  const pdfObject = lesson.url?.startsWith('private:')
    ? lesson.url
    : fail(404, 'PDF file is not available.');

  const rendererUrl = process.env.PDF_RENDERER_URL?.trim().replace(/\/+$/, '');
  const rendererToken = process.env.PDF_RENDERER_TOKEN;
  if (!rendererUrl || !rendererToken) fail(503, 'PDF page preview is not configured.');

  // Watermark: use a non-sensitive identifier so the rendered page can be traced
  // back to the account if a screenshot is shared, without exposing PII.
  const watermarkText = user ? `${user.memberId}` : null;

  const signedUrl = await createPrivateFileUrl(pdfObject.slice('private:'.length), 300);
  const rendered = await fetch(`${rendererUrl}/render/page`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${rendererToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      pdf_url: signedUrl,
      page: pageNumber,
      scale,
      ...(watermarkText ? { watermark: watermarkText } : {}),
    }),
    signal: AbortSignal.timeout(90_000),
  });
  const imageType = rendered.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? '';
  if (!rendered.ok || (imageType !== 'image/png' && imageType !== 'image/jpeg')) {
    let upstream: unknown;
    if (rendered.headers.get('content-type')?.toLowerCase().includes('application/json')) {
      try {
        upstream = JSON.parse(await rendered.text());
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    const body = upstream && typeof upstream === 'object' ? upstream as Record<string, unknown> : null;
    const message = body?.error ?? body?.message ?? body?.detail;
    const detail = typeof message === 'string'
      ? message.replace(/https?:\/\/[^\s"'<>]+/gi, '[redacted URL]').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').replace(/[\r\n]/g, ' ').slice(0, 300)
      : undefined;
    console.error(JSON.stringify({
      level: 'error',
      msg: 'PDF renderer returned an unusable response.',
      status: rendered.status,
      contentType: imageType || null,
      detail,
    }));
    fail(rendered.status === 404 ? 404 : 502, 'This PDF page could not be rendered. Please retry.');
  }
  const image = await rendered.arrayBuffer();
  if (image.byteLength > 20 * 1024 * 1024) fail(502, 'Rendered PDF page exceeds the image size limit.');

  // Structured access log for anomaly detection. Kept minimal — no PII beyond member ID.
  if (user) {
    console.log(JSON.stringify({
      level: 'info', event: 'pdf_page_served',
      memberId: user.memberId, lessonId, sectionId, page: pageNumber, ts: new Date().toISOString(),
    }));
  }

  if (hasFullAccess && user && pageNumber === section.start_page) {
    const alreadyStarted = await prisma.sectionProgress.findUnique({
      where: { userId_lessonId_sectionId: { userId: user.id, lessonId: lesson.id, sectionId } },
      select: { lastPageViewed: true },
    });
    if (!alreadyStarted) trackEvent('section_started', { userId: user.id, country: user.country, meta: { lessonId, sectionId } });
  }
  if (hasFullAccess && user && pageNumber === section.end_page) {
    await prisma.sectionProgress.upsert({
      where: { userId_lessonId_sectionId: { userId: user.id, lessonId: lesson.id, sectionId } },
      create: { userId: user.id, lessonId: lesson.id, sectionId, lastPageViewed: pageNumber },
      update: { lastPageViewed: pageNumber },
    });
  }
  return new Response(image, {
    headers: {
      'Content-Type': imageType,
      'Content-Length': String(image.byteLength),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
      Vary: 'Cookie',
    },
  });
});

member('GET', '/lessons/:id/sections/:sectionId/quiz', async ({ user, params }) => {
  const lessonId = Number(params.id);
  const sectionId = Number(params.sectionId);
  if (![lessonId, sectionId].every(Number.isSafeInteger) || lessonId < 1 || sectionId < 1) {
    fail(400, 'Invalid lesson or section ID.');
  }
  const context = await loadPdfSection(lessonId, sectionId);
  requireSectionAccess(user);
  await requirePreviousSectionComplete(user.id, lessonId, context.outline.flat, context.index);
  const progress = await prisma.sectionProgress.findUnique({
    where: { userId_lessonId_sectionId: { userId: user.id, lessonId, sectionId } },
    select: { lastPageViewed: true, bestScore: true, attempts: true, completedAt: true, quizQuestionIndex: true },
  });
  if (!progress?.completedAt && (progress?.lastPageViewed ?? 0) < context.section.end_page!) {
    fail(409, 'Read through the final page to unlock the knowledge check.');
  }
  const questions = await prisma.quizQuestion.findMany({
    where: { sectionLessonId: lessonId, sectionId, status: 'approved' },
    orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    select: { id: true, prompt: true, options: true },
  });
  if (!questions.length) fail(409, 'No approved questions are available for this section yet.');
  const safeQuestions = questions.map(question => {
    const options = Array.isArray(question.options) ? question.options : [];
    if (typeof question.prompt !== 'string' || options.length < 2 || options.some(option => typeof option !== 'string')) {
      fail(500, 'An approved question has invalid options.');
    }
    return { id: question.id, prompt: question.prompt, options };
  });
  const passPercent = 70;
  return {
    pass_percent: passPercent,
    pass_mark: passMarkCount(safeQuestions.length, passPercent),
    best_score: progress?.bestScore ?? 0,
    attempts: progress?.attempts ?? 0,
    completed: Boolean(progress?.completedAt),
    question_index: progress?.quizQuestionIndex ?? 0,
    questions: safeQuestions,
  };
});

member('POST', '/lessons/:id/sections/:sectionId/quiz/answer', async ({ user, params, json }) => {
  const lessonId = Number(params.id);
  const sectionId = Number(params.sectionId);
  if (![lessonId, sectionId].every(Number.isSafeInteger) || lessonId < 1 || sectionId < 1) {
    fail(400, 'Invalid lesson or section ID.');
  }
  const context = await loadPdfSection(lessonId, sectionId);
  requireSectionAccess(user);
  await requirePreviousSectionComplete(user.id, lessonId, context.outline.flat, context.index);
  const progress = await prisma.sectionProgress.findUnique({
    where: { userId_lessonId_sectionId: { userId: user.id, lessonId, sectionId } },
    select: { lastPageViewed: true, completedAt: true, quizQuestionIndex: true, quizAnswers: true },
  });
  if (!progress?.completedAt && (progress?.lastPageViewed ?? 0) < context.section.end_page!) {
    fail(409, 'Read through the final page to unlock the knowledge check.');
  }

  const raw = await json() as Record<string, unknown>;
  const currentQuestionId = Number(raw.question_id);
  const selectedIndex = Number(raw.answer_index);
  if (!Number.isSafeInteger(currentQuestionId) || !Number.isSafeInteger(selectedIndex)) {
    fail(400, 'Invalid quiz answer.');
  }
  const sectionProgress = progress ?? fail(409, 'Open the knowledge check after reaching the final page.');

  const questions = await prisma.quizQuestion.findMany({
    where: { sectionLessonId: lessonId, sectionId, status: 'approved' },
    orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    select: { id: true, prompt: true, options: true, answerIndex: true, explanation: true },
  });
  if (!questions.length) fail(409, 'No approved questions are available for this section yet.');
  const questionIndex = sectionProgress.quizQuestionIndex;
  const current = questions[questionIndex];
  if (!current || current.id !== currentQuestionId) fail(409, 'This quiz answer is out of sequence. Reload the quiz and try again.');
  if (selectedIndex < 0 || !Array.isArray(current.options) || selectedIndex >= current.options.length) {
    fail(400, 'Select a valid answer.');
  }
  const previousAnswers: { questionId: number; answerIndex: number }[] = [];
  if (Array.isArray(sectionProgress.quizAnswers)) {
    for (const value of sectionProgress.quizAnswers) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) fail(500, 'Saved quiz progress is invalid.');
      const saved = value as Record<string, unknown>;
      if (!Number.isSafeInteger(saved.questionId) || !Number.isSafeInteger(saved.answerIndex)) {
        fail(500, 'Saved quiz progress is invalid.');
      }
      previousAnswers.push({ questionId: saved.questionId as number, answerIndex: saved.answerIndex as number });
    }
  }
  const answers = [...previousAnswers, { questionId: current.id, answerIndex: selectedIndex }];
  const finish = questionIndex === questions.length - 1;
  const feedback = {
    question_id: current.id,
    selected_index: selectedIndex,
    correct_index: current.answerIndex,
    correct: selectedIndex === current.answerIndex,
    explanation: current.explanation,
  };
  if (!finish) {
    const updatedCount = await prisma.$executeRaw`
      UPDATE "SectionProgress"
      SET "quizAnswers" = ${JSON.stringify(answers)}::jsonb,
          "quizQuestionIndex" = ${questionIndex + 1}
      WHERE "userId" = ${user.id} AND "lessonId" = ${lessonId} AND "sectionId" = ${sectionId}
        AND "quizQuestionIndex" = ${questionIndex}
    `;
    if (updatedCount !== 1) fail(409, 'This answer was already submitted. Reload the quiz to continue.');
    return { feedback, next_question_index: questionIndex + 1 };
  }

  const result = gradeSectionAttempt(
    questions.map(question => ({ id: question.id, answerIndex: question.answerIndex })),
    answers,
  );
  if (!result || answers.length !== questions.length) fail(400, 'Answer every quiz question before submitting.');
  const passed = result!.passed;
  const updatedCount = await prisma.$executeRaw`
    INSERT INTO "SectionProgress"
      ("userId", "lessonId", "sectionId", "lastPageViewed", "bestScore", "attempts",
       "quizQuestionIndex", "quizAnswers", "completedAt")
    VALUES
      (${user.id}, ${lessonId}, ${sectionId}, ${context.section.end_page}, ${result!.percent}, 1, 0, '[]'::jsonb,
       CASE WHEN ${passed} THEN CURRENT_TIMESTAMP ELSE NULL END)
    ON CONFLICT ("userId", "lessonId", "sectionId") DO UPDATE SET
      "lastPageViewed" = GREATEST(COALESCE("SectionProgress"."lastPageViewed", 0), EXCLUDED."lastPageViewed"),
      "bestScore" = GREATEST("SectionProgress"."bestScore", EXCLUDED."bestScore"),
      "attempts" = "SectionProgress"."attempts" + 1,
      "quizQuestionIndex" = 0,
      "quizAnswers" = '[]'::jsonb,
      "completedAt" = CASE
        WHEN EXCLUDED."completedAt" IS NOT NULL THEN COALESCE("SectionProgress"."completedAt", EXCLUDED."completedAt")
        ELSE "SectionProgress"."completedAt"
      END
    WHERE "SectionProgress"."quizQuestionIndex" = ${questionIndex}
  `;
  if (updatedCount !== 1) fail(409, 'This answer was already submitted. Reload the quiz to continue.');
  const updated = await prisma.sectionProgress.findUnique({
    where: { userId_lessonId_sectionId: { userId: user.id, lessonId, sectionId } },
    select: { bestScore: true, attempts: true, completedAt: true },
  });
  trackEvent(passed ? 'quiz_passed' : 'quiz_failed', {
    userId: user.id, country: user.country,
    meta: { lessonId, sectionId, score: result!.percent },
  });
  if (passed && updated?.completedAt) {
    trackEvent('section_completed', { userId: user.id, country: user.country, meta: { lessonId, sectionId } });
  }
  return {
    feedback,
    score: result!.score,
    total: result!.total,
    percent: result!.percent,
    passed,
    pass_percent: 70,
    best_score: updated?.bestScore ?? result!.percent,
    attempts: updated?.attempts ?? 1,
    completed: Boolean(updated?.completedAt),
  };
});

// Explicitly complete a section that has no approved quiz questions.
// Sections with questions must be completed by passing the quiz instead.
member('POST', '/lessons/:id/sections/:sectionId/finish', async ({ user, params }) => {
  const lessonId = Number(params.id);
  const sectionId = Number(params.sectionId);
  if (![lessonId, sectionId].every(Number.isSafeInteger) || lessonId < 1 || sectionId < 1) {
    fail(400, 'Invalid lesson or section ID.');
  }
  const context = await loadPdfSection(lessonId, sectionId);
  requireSectionAccess(user);
  await requirePreviousSectionComplete(user.id, lessonId, context.outline.flat, context.index);
  const progress = await prisma.sectionProgress.findUnique({
    where: { userId_lessonId_sectionId: { userId: user.id, lessonId, sectionId } },
    select: { lastPageViewed: true, completedAt: true },
  });
  if (!progress?.completedAt && (progress?.lastPageViewed ?? 0) < context.section.end_page!) {
    fail(409, 'Read through the final page to finish this section.');
  }
  // Only allowed when there are no approved questions — quiz-gated sections must use the quiz route.
  const questionCount = await prisma.quizQuestion.count({
    where: { sectionLessonId: lessonId, sectionId, status: 'approved' },
  });
  if (questionCount > 0) fail(409, 'This section has a knowledge check. Pass the quiz to complete it.');
  if (progress?.completedAt) return { completed: true };
  await prisma.sectionProgress.upsert({
    where: { userId_lessonId_sectionId: { userId: user.id, lessonId, sectionId } },
    create: { userId: user.id, lessonId, sectionId, lastPageViewed: context.section.end_page, completedAt: new Date() },
    update: { completedAt: new Date() },
  });
  trackEvent('section_completed', { userId: user.id, country: user.country, meta: { lessonId, sectionId } });
  return { completed: true };
});

// ── Quizzes ──
member('POST', '/quizzes/:id/attempt', async ({ user, params, json }) => {
  const quiz = await prisma.quiz.findUnique({
    where: { id: +params.id },
    include: { questions: { orderBy: [{ sort: 'asc' }, { id: 'asc' }] }, lesson: { select: { courseId: true } } },
  }) ?? fail(404, 'Quiz not found.');
  if (!quiz.questions.length) fail(400, 'This quiz has no questions yet.');
  const course = await prisma.course.findFirst({ where: { id: quiz.lesson.courseId, published: true }, select: { id: true } });
  if (!course) return fail(404, 'Quiz not found.');
  requireActivatedAccount(user);
  const raw = await json() as Record<string, unknown>;
  const chosen = Array.isArray(raw.answers) ? raw.answers : [];
  let score = 0;
  const graded = quiz.questions.map((q, i) => {
    const picked = Math.trunc(Number(chosen[i]));
    const ok = picked === q.answerIndex;
    if (ok) score++;
    return { question_id: q.id, picked: Number.isInteger(picked) ? picked : null, correct: q.answerIndex, ok, explanation: q.explanation };
  });
  const total = quiz.questions.length, percent = Math.round((score * 100) / total), passed = percent >= quiz.passPercent;
  const attempt = await prisma.quizAttempt.create({
    data: { quizId: quiz.id, userId: user.id, score, total, percent, passed, answers: graded.map(g => g.picked) },
  });
  trackEvent(passed ? 'quiz_passed' : 'quiz_failed', {
    userId: user.id, country: user.country,
    meta: { quizId: quiz.id, score: percent },
  });
  // A passed quiz marks its lesson complete, which is what drives course completion.
  if (passed) {
    await prisma.$transaction(async tx => {
      await enrol(tx, user.id, quiz.lesson.courseId);
      await tx.lessonProgress.upsert({
        where: { userId_lessonId: { userId: user.id, lessonId: quiz.lessonId } },
        update: {}, create: { userId: user.id, lessonId: quiz.lessonId, courseId: quiz.lesson.courseId },
      });
    });
  }
  return { id: attempt.id, score, total, percent, passed, pass_percent: quiz.passPercent, results: graded };
});

// ── Discussion ──
member('GET', '/courses/:id/discussion', async ({ params, query, user }) => {
  requireActivatedAccount(user);
  return data.getDiscussion(+params.id, query.get('lesson_id') ? +query.get('lesson_id')! : undefined);
});

member('POST', '/courses/:id/discussion', async ({ user, params, json }) => {
  requireActivatedAccount(user);
  if (!(await prisma.course.findFirst({ where: { id: +params.id, published: true } }))) fail(404, 'Course not found.');
  const raw = await json() as Record<string, unknown>;
  const body = String(raw.body || '').trim().slice(0, 2000);
  if (body.length < 2) fail(400, 'Write a message before posting.');
  await limit('disc:' + user.id, 20, 3600e3);
  const lessonId = raw.lesson_id ? Math.trunc(Number(raw.lesson_id)) : null;
  if (lessonId && !(await prisma.lesson.findFirst({ where: { id: lessonId, courseId: +params.id } }))) fail(400, 'That lesson is not part of this course.');
  const p = await prisma.discussionPost.create({ data: { courseId: +params.id, lessonId, userId: user.id, body } });
  return { id: p.id, lesson_id: p.lessonId, body: p.body, createdAt: p.createdAt, name: user.fullName, country: user.country, avatar_url: user.avatarUrl };
});

member('DELETE', '/discussion/:id', async ({ user, params }) => {
  requireActivatedAccount(user);
  const p = await prisma.discussionPost.findUnique({ where: { id: +params.id } });
  if (!p) fail(404, 'Message not found.');
  if (p!.userId !== user.id && user.role !== 'admin') fail(403, 'You can only delete your own messages.');
  await prisma.discussionPost.delete({ where: { id: p!.id } });
  return { ok: true };
});

// Signed, expiring links for private course PDFs
member('GET', '/files/:name', async ({ params, query, user }) => {
  requireActivatedAccount(user);
  // M-09: validate filename format before serving
  const n = params.name;
  if (!/^[a-f0-9]+\.pdf$/.test(n)) fail(403, 'Invalid file reference.');
  const exp = query.get('exp') || '', sig = query.get('sig') || '';
  const ok = crypto.createHmac('sha256', secret()).update(n + exp).digest('hex');
  if (!(+exp > Date.now() / 1000) || sig.length !== ok.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(ok)))
    fail(403, 'This link has expired.');
  const location = await createPrivateFileUrl(n);
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

member('POST', '/lessons/:id/complete', async ({ user, params }) => {
  const lesson = await prisma.lesson.findUnique({
    where: { id: +params.id },
    include: { course: { select: { published: true } } },
  }) ?? fail(404, 'Lesson not found.');
  if (!isLessonInPublishedCourse(lesson)) fail(404, 'Lesson not found.');
  requireActivatedAccount(user);
  const l = lesson;

  // For PDF lessons with a ready outline, every section that has approved quiz
  // questions must be passed before the lesson can be marked complete.
  if (l.kind === 'pdf' && l.outlineStatus === 'ready') {
    const outline = readPdfOutline(l.pdfOutline);
    if (outline) {
      const sectionIds = outline.flat.map(s => s.id);
      const allPassed = await allSectionQuizzesPassed(prisma, user.id, l.id, sectionIds);
      if (!allPassed) fail(409, 'Pass all section knowledge checks before completing this lesson.');
    }
  }
  const [courseReward, referralReward, sectionsThreshold] = await Promise.all([
    cfg<Record<string, number>>('course_reward'),
    cfg<Record<string, number>>('referral_reward'),
    cfg<number>('referral_sections_threshold'),
  ]);
  return prisma.$transaction(async tx => {
    const course = await tx.course.findFirst({ where: { id: l.courseId, published: true } })
      ?? fail(404, 'Lesson not found.');
    await enrol(tx, user.id, l.courseId);
    await tx.lessonProgress.upsert({
      where: { userId_lessonId: { userId: user.id, lessonId: l.id } },
      update: {}, create: { userId: user.id, lessonId: l.id, courseId: l.courseId },
    });
    const [total, done] = await Promise.all([
      tx.lesson.count({ where: { courseId: l.courseId } }),
      tx.lessonProgress.count({ where: { userId: user.id, courseId: l.courseId } }),
    ]);
    const percent = Math.floor((done * 100) / Math.max(total, 1));
    const key = { userId_courseId: { userId: user.id, courseId: l.courseId } };
    let e = await tx.enrollment.findUniqueOrThrow({ where: key });
    if (percent >= 100 && !e.completedAt) {
      const code = crypto.randomBytes(16).toString('hex').toUpperCase();
      if ((await tx.enrollment.updateMany({
        where: { userId: user.id, courseId: l.courseId, completedAt: null },
        data: { completedAt: new Date(), certCode: code },
      })).count) {
        if (course.rewardEligible && user.eligible) {
          await entry(tx, user.id, 'pending', courseReward[user.country], 'reward', `CRS-${user.id}-${course.id}`);
          await notify(tx, user.id, 'Course reward pending', `You completed "${course.title}". Your reward is pending validation.`, '/earnings');
        }
        await notify(tx, user.id, 'Certificate ready', `You completed "${course.title}".`, '/certificate/' + code);
        const prevCerts = await tx.enrollment.count({ where: { userId: user.id, certCode: { not: null }, courseId: { not: l.courseId } } });
        if (prevCerts === 0) trackEvent('first_certificate', { userId: user.id, country: user.country, meta: { courseId: l.courseId } });
        // Referral reward: credit referrer on first course completion.
        if (user.referrerId) {
          await creditReferralReward(tx, user.referrerId, user.id, referralReward, 'course_complete');
          trackEvent('referral_credited', { userId: user.referrerId, country: user.country, meta: { referredUserId: user.id } });
        }
      }
      e = await tx.enrollment.findUniqueOrThrow({ where: key });
    }
    // Referral reward: also check section-count threshold (fires before course completion).
    if (user.referrerId && sectionsThreshold > 0) {
      const completedSections = await tx.sectionProgress.count({
        where: { userId: user.id, completedAt: { not: null } },
      });
      if (completedSections >= sectionsThreshold) {
        await creditReferralReward(tx, user.referrerId, user.id, referralReward, 'sections_threshold');
      }
    }
    return { percent, completed: !!e.completedAt, cert_code: e.certCode };
  });
});

member('POST', '/courses/:id/reviews', async ({ user, params, json }) => {
  requireActivatedAccount(user);
  const raw = await json() as Record<string, unknown>;
  const r = Math.round(+(raw.rating ?? 0)), body = String(raw.body || '').trim().slice(0, 1000), courseId = +params.id;
  if (!(r >= 1 && r <= 5)) fail(400, 'Choose a rating from 1 to 5.');
  if (!(await prisma.lessonProgress.findFirst({ where: { userId: user.id, courseId } })))
    fail(403, 'Finish at least one lesson before reviewing.');
  await prisma.review.upsert({
    where: { userId_courseId: { userId: user.id, courseId } },
    update: { rating: r, body, status: 'published' },
    create: { userId: user.id, courseId, rating: r, body },
  });
  await data.rate(courseId);
  clearCache();
  return { ok: true };
});

// ── Learner dashboard extras: streaks, achievements, upcoming work, payment history ──
member('GET', '/me/learning-stats', async ({ user }) => data.getLearningStats(user.id));

member('GET', '/me/upcoming', async ({ user }) => {
  const rows = await prisma.enrollment.findMany({
    where: { userId: user.id, completedAt: null },
    orderBy: { createdAt: 'desc' },
    include: { course: { select: { id: true, title: true, lessons: { orderBy: [{ sort: 'asc' }, { id: 'asc' }], select: { id: true, title: true, kind: true, minutes: true } } } } },
  });
  const done = await prisma.lessonProgress.findMany({ where: { userId: user.id }, select: { lessonId: true } });
  const doneSet = new Set(done.map(d => d.lessonId));
  const attempts = await prisma.quizAttempt.findMany({ where: { userId: user.id }, orderBy: { id: 'desc' }, select: { quizId: true, passed: true } });
  const passedQuizzes = new Set(attempts.filter(a => a.passed).map(a => a.quizId));
  const quizzes = await prisma.quiz.findMany({
    where: { lesson: { courseId: { in: rows.map(r => r.course.id) } } },
    select: { id: true, lessonId: true, passPercent: true, _count: { select: { questions: true } } },
  });
  const quizByLesson = new Map(quizzes.map(q => [q.lessonId, q]));
  return rows.map(r => {
    const next = r.course.lessons.find(l => !doneSet.has(l.id)) ?? r.course.lessons[0];
    const remaining = r.course.lessons.filter(l => !doneSet.has(l.id)).length;
    const quiz = next ? quizByLesson.get(next.id) : undefined;
    return {
      course_id: r.course.id, title: r.course.title, remaining, total: r.course.lessons.length,
      next_lesson: next ? { id: next.id, title: next.title, kind: next.kind, minutes: next.minutes } : null,
      quiz: quiz ? { id: quiz.id, questions: quiz._count.questions, pass_percent: quiz.passPercent, passed: passedQuizzes.has(quiz.id) } : null,
      due_at: r.createdAt.getTime() + 14 * 864e5,
    };
  });
});

member('GET', '/me/payments', async ({ user }) => {
  const [payments, withdrawals, ledger] = await Promise.all([
    prisma.payment.findMany({ where: { userId: user.id }, orderBy: { id: 'desc' }, take: 50 }),
    prisma.withdrawal.findMany({ where: { userId: user.id }, orderBy: { id: 'desc' }, take: 50 }),
    prisma.ledgerEntry.findMany({ where: { userId: user.id }, orderBy: { id: 'desc' }, take: 100 }),
  ]);
  const history = [
    ...payments.map(p => ({ id: 'p' + p.id, kind: 'activation_payment', label: 'Activation fee', amount: -p.amount, currency: p.currency, status: p.status, createdAt: p.createdAt })),
    ...withdrawals.map(w => ({ id: 'w' + w.id, kind: 'withdrawal', label: 'Withdrawal', amount: -w.amount, currency: w.currency, status: w.status, createdAt: w.createdAt })),
    ...ledger.filter(l => l.kind === 'reward' && l.amount > 0).map(l => ({ id: 'l' + l.id, kind: 'reward', label: 'Reward credited', amount: l.amount, currency: CUR[user.country], status: 'credited', createdAt: l.createdAt })),
  ].sort((a, b) => +b.createdAt - +a.createdAt);
  return { history: history.slice(0, 60) };
});

// ── Support requests ──
const SupportSchema = z.object({
  name: z.string().min(2, 'Enter your name.').max(100),
  email: z.string().email('Enter a valid email address.'),
  subject: z.string().min(3, 'Add a subject.').max(140),
  body: z.string().min(10, 'Tell us a bit more about the problem.').max(4000),
  category: z.enum(['general', 'payments', 'courses', 'account']).optional(),
});

// Public so signed-out visitors on the contact page can reach support too.
pub('POST', '/support', async c => {
  await limit('support:' + c.ip, 5, 3600e3);
  const parsed = SupportSchema.safeParse(await c.json());
  if (!parsed.success) fail(400, parsed.error.issues[0].message);
  const b = parsed.data!;
  const me = await userFrom(c.req).catch(() => null);
  const r = await prisma.supportRequest.create({
    data: { userId: me?.id ?? null, name: b.name.trim(), email: b.email.toLowerCase(), subject: b.subject.trim(), body: b.body.trim(), category: b.category ?? 'general' },
  });
  return { id: r.id, ok: true, message: 'Thanks. Our support team will get back to you shortly.' };
});

member('GET', '/me/support', async ({ user }) =>
  prisma.supportRequest.findMany({ where: { userId: user.id }, orderBy: { id: 'desc' }, take: 30,
    select: { id: true, subject: true, category: true, status: true, note: true, createdAt: true, updatedAt: true } }));

// ── NPS (Net Promoter Score) ──
// GET: returns whether the user has already responded and whether the prompt should show.
// The prompt shows once, after the user earns their first certificate.
member('GET', '/me/nps', async ({ user }) => {
  const existing = await prisma.npsResponse.findUnique({ where: { userId: user.id } });
  if (existing) return { responded: true, score: existing.score };
  const firstCert = await prisma.enrollment.findFirst({
    where: { userId: user.id, certCode: { not: null } },
    select: { certCode: true },
  });
  return { responded: false, show_prompt: !!firstCert };
});

member('POST', '/me/nps', async ({ user, json }) => {
  const raw = await json() as Record<string, unknown>;
  const score = Math.trunc(Number(raw.score));
  if (!Number.isFinite(score) || score < 0 || score > 10) fail(400, 'Score must be 0–10.');
  await prisma.npsResponse.upsert({
    where: { userId: user.id },
    update: { score },
    create: { userId: user.id, score },
  });
  return { ok: true };
});
