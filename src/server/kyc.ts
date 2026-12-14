// KYC helpers for withdrawal gating.
// Stores NO raw PII — only boolean match result and numeric ratio.
import { prisma, type Tx } from './db';
import { audit, cfg, fail } from './core';
import { provider } from './providers';

// ── Fuzzy name match ──────────────────────────────────────────────────────
// Normalise: lowercase, strip punctuation/extra spaces, collapse whitespace.
function normaliseName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Levenshtein distance (O(m*n), inputs are short names so this is fine).
function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
  return dp[m][n];
}

export function nameMatchRatio(a: string, b: string): number {
  const na = normaliseName(a), nb = normaliseName(b);
  if (!na || !nb) return 0;
  const maxLen = Math.max(na.length, nb.length);
  return 1 - levenshtein(na, nb) / maxLen;
}

const NAME_MATCH_THRESHOLD = 0.75;

// ── KYC tier required to withdraw ────────────────────────────────────────
export async function requiredKycTier(): Promise<number> {
  const t = await cfg<number>('kyc_required_tier');
  return typeof t === 'number' ? t : 2;
}

// ── Check payout account name against user's full name ───────────────────
// Calls provider.resolve(), fuzzy-matches, writes a KycCheck row (no raw data).
// Returns the resolved account_name for use in the withdrawal record.
export async function checkPayoutAccountName(
  tx: Tx,
  userId: number,
  fullName: string,
  accountNumber: string,
  bankCode: string,
): Promise<{ accountName: string; matched: boolean; ratio: number }> {
  const P = provider();
  let resolvedName: string | null = null;
  let providerRef: string | null = null;

  if (P.live) {
    const resolved = await P.resolve({ account_number: accountNumber, bank_code: bankCode });
    resolvedName = resolved.account_name;
    providerRef = `${bankCode}:${accountNumber.slice(-4)}`; // last 4 digits only — no full account number
  }

  const ratio = resolvedName ? nameMatchRatio(fullName, resolvedName) : 0;
  const matched = P.live ? ratio >= NAME_MATCH_THRESHOLD : true; // mock always passes

  // Write audit row — no raw names stored, only the derived signal.
  await tx.kycCheck.create({
    data: {
      userId,
      kind: 'name_match',
      provider: P.name,
      providerRef,
      result: { matched, ratio: Math.round(ratio * 1000) / 1000 },
    },
  });

  return { accountName: resolvedName ?? '', matched, ratio };
}

// ── Check that the payout account is not already linked to another user ──
export async function checkAccountUniqueness(
  userId: number,
  accountNumber: string,
  bankCode: string | null,
): Promise<void> {
  const conflict = await prisma.withdrawal.findFirst({
    where: {
      accountNumber,
      bankCode: bankCode ?? undefined,
      status: { in: ['processing', 'review', 'completed'] },
      userId: { not: userId },
    },
    select: { userId: true },
  });
  if (conflict) {
    await audit(null, 'kyc_account_conflict', { userId, bankCode });
    fail(409, 'This payout account is already linked to another user.');
  }
}

// ── Promote KYC tier (called after a successful name match) ──────────────
export async function promoteKycTier(
  tx: Tx,
  userId: number,
  tier: number,
  actorId: number | null = null,
): Promise<void> {
  await tx.user.update({
    where: { id: userId },
    data: { kycTier: tier, kycStatus: 'verified' },
  });
  await tx.auditLog.create({
    data: { actor: actorId, action: 'kyc_tier_promoted', detail: { userId, tier } },
  });
}

// ── Reward hold: check that pending rewards are old enough to withdraw ───
// Rewards credited within the hold window stay in `pending` and cannot be
// counted as `available`. This is enforced at withdrawal time by checking
// whether any pending ledger entries are still within the hold window.
export async function checkRewardHold(userId: number, country: string): Promise<void> {
  const holdHours = await cfg<Record<string, number>>('reward_hold_hours');
  const hours = holdHours?.[country] ?? 0;
  if (hours <= 0) return;
  const cutoff = new Date(Date.now() - hours * 3600e3);
  const heldReward = await prisma.ledgerEntry.findFirst({
    where: {
      userId,
      account: 'pending',
      kind: 'reward',
      amount: { gt: 0 },
      createdAt: { gt: cutoff },
    },
    select: { id: true },
  });
  if (heldReward) {
    fail(400, `Your reward is within the ${hours}-hour hold period and cannot be withdrawn yet.`);
  }
}

// ── Daily cap check ───────────────────────────────────────────────────────
// Returns true if adding `amount` would exceed the daily cap.
export async function checkDailyCap(
  userId: number,
  country: string,
  amount: number,
): Promise<boolean> {
  const caps = await cfg<Record<string, number>>('withdrawal_daily_cap');
  const cap = caps?.[country];
  if (!cap || cap <= 0) return false;
  const dayStart = new Date(Date.now() - 24 * 3600e3);
  const agg = await prisma.withdrawal.aggregate({
    where: {
      userId,
      status: { in: ['processing', 'review', 'completed'] },
      createdAt: { gte: dayStart },
    },
    _sum: { amount: true },
  });
  const todayTotal = agg._sum.amount ?? 0;
  return todayTotal + amount > cap;
}

// ── Per-tx cap check ──────────────────────────────────────────────────────
export async function checkPerTxCap(country: string, amount: number): Promise<boolean> {
  const caps = await cfg<Record<string, number>>('withdrawal_per_tx_cap');
  const cap = caps?.[country];
  if (!cap || cap <= 0) return false;
  return amount > cap;
}
