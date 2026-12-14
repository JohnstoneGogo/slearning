import type { User } from '@prisma/client';
import { prisma } from './db';
import { fail } from './core';
import { createSupabaseAuthClient, createSupabaseRequestClient } from './supabase-auth';

async function claimsFrom(req: Request) {
  const bearer = (req.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1];
  const supabase = createSupabaseRequestClient(req);
  const { data, error } = await supabase.auth.getClaims(bearer);
  if (error || !data?.claims) return null;
  return data.claims;
}

export async function registerAuthSession(userId: number, accessToken: string) {
  const { data, error } = await createSupabaseAuthClient().auth.getClaims(accessToken);
  if (error || !data?.claims || typeof data.claims.session_id !== 'string')
    throw new Error('Supabase did not return a valid session identifier.');

  await prisma.authSession.upsert({
    where: { id: data.claims.session_id },
    create: { id: data.claims.session_id, userId, verifiedAt: new Date() },
    update: { userId, verifiedAt: new Date(), otpHash: null, otpExpiresAt: null, pendingSession: null },
  });
  return data.claims.session_id;
}

export async function authSessionIdFromRequest(req: Request) {
  const claims = await claimsFrom(req);
  return typeof claims?.session_id === 'string' ? claims.session_id : null;
}

export function isAuthorizedAppSession(
  userId: number,
  session: { userId: number; verifiedAt: Date | null } | null,
) {
  return Boolean(session && session.userId === userId && session.verifiedAt);
}

export async function userFrom(req: Request): Promise<User | null> {
  const claims = await claimsFrom(req);
  if (!claims || typeof claims.sub !== 'string' || typeof claims.session_id !== 'string') return null;

  const [user, appSession] = await Promise.all([
    prisma.user.findUnique({ where: { supabaseUserId: claims.sub } }),
    prisma.authSession.findUnique({
      where: { id: claims.session_id },
      select: { userId: true, verifiedAt: true },
    }),
  ]);
  if (!user || !isAuthorizedAppSession(user.id, appSession)) return null;
  if (user.suspended) fail(403, 'This account is suspended. Contact support.');
  return user;
}
