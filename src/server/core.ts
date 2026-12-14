import crypto from 'node:crypto';
import { prisma, type Tx } from './db';

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export function safeJsonParse<T>(text: string): T {
  return JSON.parse(text, (key, value) => {
    if (UNSAFE_KEYS.has(key)) return undefined;
    return value;
  }) as T;
}
export function safeJsonStringify(value: unknown): string {
  return JSON.stringify(value, (key, val) => {
    if (key !== '' && UNSAFE_KEYS.has(key)) return undefined;
    return val;
  });
}

export const CUR: Record<string, string> = { GH: 'GHS', NG: 'NGN' };
export const PROD = process.env.NODE_ENV === 'production';
export const APP_URL = (process.env.APP_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');

const logLine = (level: 'warn' | 'error', event: string, extra: object = {}) =>
  console[level](JSON.stringify({ level, event, ...extra }));

/**
 * Returns the JWT signing secret (currently used to sign short-lived file links).
 * Validates length >= 32 chars in production and throws immediately so a
 * misconfigured deployment fails fast rather than silently using a weak key.
 */
export const secret = (): string => {
  const s = process.env.JWT_SECRET || 'dev-secret-change-me';
  if (PROD) {
    if (s.startsWith('dev-') || s.length < 32)
      throw new Error('JWT_SECRET must be at least 32 characters and must not use the default value in production.');
  }
  return s;
};

/** Validate critical env vars at server startup (called from instrumentation-node.ts). */
export function validateEnv() {
  if (!PROD) return;
  const required = ['JWT_SECRET', 'DATABASE_URL', 'APP_URL'];
  for (const k of required) {
    if (!process.env[k]) throw new Error(`Missing required env var: ${k}`);
  }
  if (!process.env.APP_URL?.startsWith('https://'))
    throw new Error('APP_URL must start with https:// in production.');
  secret(); // validates JWT_SECRET length
  if (!process.env.SMTP_URL)
    throw new Error('SMTP_URL is required in production. Emails cannot be sent without it.');
  if (!process.env.SUPABASE_URL && !process.env.NEXT_PUBLIC_SUPABASE_URL)
    throw new Error('SUPABASE_URL is required in production.');
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY)
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required in production.');
  if (!(
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.SUPABASE_ANON_KEY
    || process.env.SUPABASE_PUBLISHABLE_KEY
  )) throw new Error('A Supabase anon/publishable key is required in production.');
  // Not fatal, but each of these matters for a money-handling app.
  if (!process.env.REDIS_URL) logLine('warn', 'env_missing_redis', { note: 'Rate limits and cache are per-instance without REDIS_URL.' });
  if (!process.env.PAYSTACK_SECRET_KEY) logLine('warn', 'env_missing_paystack_secret');
  if (!process.env.CRON_SECRET) logLine('warn', 'env_missing_cron_secret', { note: 'Needed if payout reconciliation runs on a serverless host.' });
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
// The explicit type on the constant (not just on the arrow's return) is what lets TypeScript treat a call
// to fail() as the end of a code path, so checks like `if (typeof x !== 'boolean') fail(...)` narrow x afterwards.
export const fail: (status: number, message: string) => never = (status, message) => { throw new HttpError(status, message); };

// ---- settings (JSON rows editable in the CMS) ----
// Memoised in-process (15s, per instance) so the hot paths do not spend a
// pooled connection on a settings row on every request. The CMS write path
// calls clearCache(), which also drops these entries on that instance. Other
// instances pick the change up within CFG_TTL, so keep it short: these rows
// include fees, reward amounts and withdrawal limits.
const CFG_TTL = 15e3;
const cfgStore = new Map<string, { v: unknown; exp: number }>();
export const clearCfg = () => cfgStore.clear();
export async function cfg<T = unknown>(key: string): Promise<T> {
  const c = cfgStore.get(key);
  if (c && c.exp > Date.now()) return safeJsonParse<T>(safeJsonStringify(c.v));
  const r = await prisma.setting.findUnique({ where: { key } });
  const v = (r ? r.value : null) as T; // a missing setting is null, not an error
  cfgStore.set(key, { v, exp: Date.now() + CFG_TTL });
  return v;
}
export const audit = (actor: number | null, action: string, detail: object = {}) =>
  prisma.auditLog.create({ data: { actor, action, detail } });
export const notify = (db: Tx, userId: number, title: string, body: string, link?: string) =>
  db.notification.create({ data: { userId, title, body, link } });

// ---- ledger: immutable entries, balances derived ----
/**
 * Creates a single immutable ledger entry.
 * The unique constraint on (ref, account) makes this idempotent. A duplicate is skipped with
 * ON CONFLICT DO NOTHING (createMany + skipDuplicates) instead of catching an error, because
 * in PostgreSQL a failed statement aborts the surrounding transaction.
 * Returns true when a row was written and null when it already existed.
 */
export async function entry(db: Tx, userId: number, account: string, amount: number, kind: string, ref: string) {
  if (!Number.isSafeInteger(amount) || amount === 0) throw new Error('Ledger amount must be a non-zero integer in minor units.');
  const r = await db.ledgerEntry.createMany({ data: [{ userId, account, amount, kind, ref }], skipDuplicates: true });
  return r.count > 0 ? true : null;
}
export async function move(db: Tx, userId: number, from: string, to: string, amount: number, kind: string, ref: string) {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Move amount must be a positive integer in minor units.');
  await entry(db, userId, from, -amount, kind, ref);
  await entry(db, userId, to, amount, kind, ref);
}
export async function balances(db: Tx, userId: number) {
  const b = { pending: 0, available: 0, held: 0, withdrawn: 0 };
  const rows = await db.ledgerEntry.groupBy({ by: ['account'], where: { userId }, _sum: { amount: true } });
  rows.forEach(r => { (b as Record<string, number>)[r.account] = r._sum.amount ?? 0; });
  const te = await db.ledgerEntry.aggregate({ where: { userId, kind: 'reward' }, _sum: { amount: true } });
  return { total_earned: te._sum.amount ?? 0, ...b };
}
/** Row lock so two simultaneous requests for one user cannot both spend the same balance. */
export const lockUser = (db: Tx, id: number) => db.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;

/**
 * Credit a referral reward to the referrer when the referred user earns it.
 *
 * Trigger: called after the referred user completes their first course OR
 * reaches the section-completion threshold (whichever fires first).
 *
 * Guards (each decision is written to the audit log):
 * - Self-referral: referrerId === referredId.
 * - Referred user must exist, be activated and not suspended.
 * - Referrer must be eligible.
 * - A positive reward amount must be configured for the referrer's country.
 * - Idempotent: entry() skips REF-{referredId} if it already exists.
 */
export async function creditReferralReward(
  db: Tx,
  referrerId: number,
  referredId: number,
  rewardByCountry: Record<string, number>,
  trigger: 'course_complete' | 'sections_threshold',
) {
  const skip = (reason: string) =>
    db.auditLog.create({ data: { actor: null, action: 'referral_reward_skipped', detail: { reason, referrer: referrerId, referred: referredId, trigger } } });

  if (referrerId === referredId) { await skip('self_referral'); return; }

  const referred = await db.user.findUnique({ where: { id: referredId }, select: { status: true, suspended: true } });
  if (!referred || referred.status !== 'activated' || referred.suspended) { await skip('referred_not_active'); return; }

  const referrer = await db.user.findFirst({ where: { id: referrerId, eligible: true } });
  if (!referrer) { await skip('referrer_not_eligible'); return; }

  const amount = rewardByCountry[referrer.country];
  if (!Number.isSafeInteger(amount) || amount <= 0) { await skip('no_reward_configured'); return; }

  const credited = await entry(db, referrer.id, 'pending', amount, 'reward', 'REF-' + referredId);
  if (!credited) { await skip('already_credited'); return; }

  await db.notification.create({ data: { userId: referrer.id, title: 'Referral reward pending', body: 'A member you referred has made progress. Your reward is pending validation.', link: '/earnings' } });
  await db.auditLog.create({ data: { actor: null, action: 'referral_reward_pending', detail: { referrer: referrerId, referred: referredId, trigger } } });
}

// ---- Redis-backed cache + rate limiter (falls back to in-process LRU for single-instance dev) ----
interface RedisLike {
  get(k: string): Promise<string | null>;
  set(k: string, v: string, o?: { EX?: number; NX?: boolean }): Promise<unknown>;
  incr(k: string): Promise<number>;
}

/** Lazy Redis client, only imported when REDIS_URL is set. A failed connection backs off for 30s. */
let _redis: RedisLike | null = null;
let redisRetryAt = 0;
async function redis(): Promise<RedisLike | null> {
  if (_redis) return _redis;
  if (!process.env.REDIS_URL || Date.now() < redisRetryAt) return null;
  try {
    const { createClient } = await import('redis');
    const c = createClient({ url: process.env.REDIS_URL });
    c.on('error', () => { /* surfaced per call; keep the process alive */ });
    await c.connect();
    _redis = c as unknown as RedisLike;
    return _redis;
  } catch {
    redisRetryAt = Date.now() + 30e3;
    logLine('error', 'redis_unavailable');
    return null;
  }
}

// In-memory LRU fallback (single-instance / dev)
const store = new Map<string, { v: unknown; exp: number }>();
const LRU_MAX = 500;
function lruSet(key: string, v: unknown, ttlMs: number) {
  if (store.size >= LRU_MAX) {
    const oldest = store.keys().next().value;
    if (oldest) store.delete(oldest);
  }
  store.set(key, { v, exp: Date.now() + ttlMs });
}

// Redis cache keys include a version number. clearCache() bumps it, which invalidates every key at once.
const CACHE_VERSION_KEY = 'cache:version';
const cacheVersion = async (r: RedisLike) => (await r.get(CACHE_VERSION_KEY).catch(() => null)) ?? '0';

/** `ttl` is in seconds. */
export async function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const r = await redis();
  if (r) {
    const rk = `cache:${await cacheVersion(r)}:${key}`;
    const hit = await r.get(rk).catch(() => null);
    if (hit) {
      try { return safeJsonParse<T>(hit); } catch { /* stale/corrupt cache entry, recompute */ }
    }
    const v = await fn();
    await r.set(rk, safeJsonStringify(v), { EX: Math.max(1, Math.round(ttl)) }).catch(() => {});
    return v;
  }
  const c = store.get(key);
  if (c && c.exp > Date.now()) return safeJsonParse<T>(safeJsonStringify(c.v));
  const v = await fn();
  lruSet(key, v, ttl * 1000);
  return v;
}
export const clearCache = () => {
  store.clear();
  clearCfg();
  // fire-and-forget: bump the shared cache version so every instance sees fresh data
  void redis().then(r => r?.incr(CACHE_VERSION_KEY).catch(() => {}));
};

const hits = new Map<string, number[]>();
function pruneHits(now: number, ms: number) {
  if (hits.size < 5000) return;
  for (const [k, ts] of hits) if (!ts.some(t => now - t < ms)) hits.delete(k);
}
/**
 * Rate limiter. Key format: `prefix:value` (colon separator prevents collisions).
 * Uses Redis (atomic SET NX EX, then INCR) when available. If Redis errors, it falls back to the
 * in-process counter instead of allowing unlimited attempts.
 */
export async function limit(key: string, max: number, ms: number) {
  const tooMany = () => fail(429, 'Too many attempts. Please wait a few minutes and try again.');
  const r = await redis();
  if (r) {
    try {
      const rk = 'rl:' + key;
      await r.set(rk, '0', { EX: Math.max(1, Math.ceil(ms / 1000)), NX: true }); // key always carries a TTL
      const count = await r.incr(rk);
      if (count > max) tooMany();
      return;
    } catch (e) {
      if (e instanceof HttpError) throw e;
      logLine('error', 'rate_limit_redis_error'); // fall through to the in-process limiter
    }
  }
  const now = Date.now();
  pruneHits(now, ms);
  const a = (hits.get(key) || []).filter(t => now - t < ms);
  a.push(now); hits.set(key, a);
  if (a.length > max) tooMany();
}

// ---- one-time email tokens ----
export const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export async function makeToken(userId: number, kind: string, minutes: number) {
  const raw = crypto.randomBytes(24).toString('hex');
  await prisma.token.create({ data: { userId, kind, hash: sha(raw), expiresAt: new Date(Date.now() + minutes * 60e3) } });
  return raw;
}
export async function useToken(raw: unknown, kind: string) {
  const t = await prisma.token.findUnique({ where: { hash: sha(String(raw)) } });
  if (!t || t.kind !== kind || t.used || t.expiresAt < new Date()) fail(400, 'This link is invalid or has expired.');
  // t is non-null here: fail() throws, so TypeScript needs the assertion
  const token = t!;
  const r = await prisma.token.updateMany({ where: { id: token.id, used: false }, data: { used: true } });
  if (!r.count) fail(400, 'This link is invalid or has expired.');
  return token.userId;
}

// ---- JSON shaping: Prisma camelCase -> snake_case REST contract ----
const snakeKey = (k: string) => (/^[a-z][A-Za-z0-9]*$/.test(k) ? k.replace(/[A-Z]/g, c => '_' + c.toLowerCase()) : k);
export function snake(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(snake);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [snakeKey(k), snake(x)]));
  return v;
}
export const camelKey = (k: string) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
// NOTE: the file route verifies this exact format. If you add a separator or a dedicated signing
// secret, change both signedPath and the verifier in the same commit.
export const signedPath = (name: string, ttl = 600) => {
  const exp = Math.floor(Date.now() / 1000) + ttl;
  return `/api/v1/files/${name}?exp=${exp}&sig=${crypto.createHmac('sha256', secret()).update(name + exp).digest('hex')}`;
};

/** Timing-safe string comparison (prevents timing oracle attacks). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}