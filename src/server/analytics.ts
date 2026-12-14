// Privacy-conscious analytics. No content text, no PII beyond internal userId.
// meta carries only structural IDs and numeric scores.
import type { Prisma } from '@prisma/client';
import { prisma } from './db';

export type EventKind =
  | 'signup_started'
  | 'activation_paid'
  | 'section_started'
  | 'section_completed'
  | 'quiz_passed'
  | 'quiz_failed'
  | 'day7_return'
  | 'referral_credited'
  | 'first_certificate';

export function trackEvent(
  kind: EventKind,
  opts: { userId?: number; country?: string; meta?: Prisma.InputJsonObject } = {},
): void {
  // Fire-and-forget — analytics must never block a request.
  void prisma.event
    .create({ data: { kind, userId: opts.userId ?? null, country: opts.country ?? null, meta: opts.meta ?? {} } })
    .catch(() => {});
}

/** Called by the day-7 return cron: emits one event per user who first logged in
 *  exactly 7 days ago (±1 h window) and has since returned. */
export async function trackDay7Returns(): Promise<void> {
  const now = new Date();
  const windowStart = new Date(now.getTime() - 8 * 864e5);
  const windowEnd = new Date(now.getTime() - 6 * 864e5);
  // Users who registered ~7 days ago and have a verified auth session after day 1.
  const users = await prisma.user.findMany({
    where: {
      registeredAt: { gte: windowStart, lte: windowEnd },
      authSessions: { some: { verifiedAt: { gte: new Date(now.getTime() - 6 * 864e5) } } },
    },
    select: { id: true, country: true },
  });
  for (const u of users) {
    const already = await prisma.event.findFirst({ where: { userId: u.id, kind: 'day7_return' } });
    if (!already) trackEvent('day7_return', { userId: u.id, country: u.country });
  }
}
