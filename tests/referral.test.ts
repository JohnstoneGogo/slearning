import assert from 'node:assert/strict';
import test from 'node:test';
import { makePrismaStub } from './prisma-stub';
import { creditReferralReward } from '../src/server/core';

// creditReferralReward takes a Tx-shaped object. The prisma stub's tx object
// satisfies the subset of methods the helper actually calls:
// user.findFirst, ledgerEntry.create, notification.create, auditLog.create.
// We pull the stable singleton tx out via $transaction so we get the same
// object reference that the stub wired into globalThis.prisma.
function makeTx(seed: Parameters<typeof makePrismaStub>[0] = {}) {
  const state = makePrismaStub(seed);
  // Capture the tx object by running a no-op transaction.
  let captured: unknown;
  void (globalThis as unknown as { prisma: { $transaction: (fn: (t: unknown) => Promise<void>) => Promise<void> } })
    .prisma.$transaction(async t => { captured = t; });
  return { state, tx: captured as Parameters<typeof creditReferralReward>[0] };
}

const reward = { GH: 1000, NG: 100000 };

// ── self-referral ──────────────────────────────────────────────────────────

test('creditReferralReward skips and audits when referrer === referred (self-referral)', async () => {
  const { state, tx } = makeTx({ users: [{ id: 5, country: 'GH', status: 'activated', eligible: true }] });

  await creditReferralReward(tx, 5, 5, reward, 'course_complete');

  assert.equal(state.tables.ledgerEntry.rows.length, 0, 'no ledger entry for self-referral');
  assert.equal(state.notificationCount(), 0, 'no notification for self-referral');
  assert.equal(state.audits.length, 1);
  assert.equal(state.audits[0].action, 'referral_reward_skipped');
  assert.deepEqual((state.audits[0].detail as Record<string, unknown>).reason, 'self_referral');
});

// ── ineligible referrer ────────────────────────────────────────────────────

test('creditReferralReward skips when referrer is not eligible', async () => {
  const { state, tx } = makeTx({ users: [{ id: 3, country: 'GH', status: 'activated', eligible: false }] });

  await creditReferralReward(tx, 3, 7, reward, 'course_complete');

  assert.equal(state.tables.ledgerEntry.rows.length, 0);
  assert.equal(state.audits[0].action, 'referral_reward_skipped');
  assert.deepEqual((state.audits[0].detail as Record<string, unknown>).reason, 'referrer_not_eligible');
});

// ── successful credit ──────────────────────────────────────────────────────

test('creditReferralReward credits pending ledger and notifies on first course completion', async () => {
  const { state, tx } = makeTx({ users: [{ id: 3, country: 'GH', status: 'activated', eligible: true }] });

  await creditReferralReward(tx, 3, 7, reward, 'course_complete');

  assert.equal(state.tables.ledgerEntry.rows.length, 1);
  const entry = state.tables.ledgerEntry.rows[0];
  assert.equal(entry.userId, 3);
  assert.equal(entry.account, 'pending');
  assert.equal(entry.amount, 1000);
  assert.equal(entry.ref, 'REF-7');
  assert.equal(state.notificationCount(), 1);
  assert.equal(state.audits[0].action, 'referral_reward_pending');
  assert.deepEqual((state.audits[0].detail as Record<string, unknown>).trigger, 'course_complete');
});

test('creditReferralReward credits pending ledger on sections_threshold trigger', async () => {
  const { state, tx } = makeTx({ users: [{ id: 3, country: 'NG', status: 'activated', eligible: true }] });

  await creditReferralReward(tx, 3, 9, reward, 'sections_threshold');

  assert.equal(state.tables.ledgerEntry.rows[0].amount, 100000); // NGN reward
  assert.equal(state.tables.ledgerEntry.rows[0].ref, 'REF-9');
  assert.deepEqual((state.audits[0].detail as Record<string, unknown>).trigger, 'sections_threshold');
});

// ── duplicate credit (idempotency) ─────────────────────────────────────────

test('creditReferralReward is idempotent: second call with same ref is a no-op', async () => {
  const { state, tx } = makeTx({ users: [{ id: 3, country: 'GH', status: 'activated', eligible: true }] });

  await creditReferralReward(tx, 3, 7, reward, 'course_complete');
  await creditReferralReward(tx, 3, 7, reward, 'sections_threshold'); // same REF-7

  assert.equal(state.tables.ledgerEntry.rows.length, 1, 'only one ledger entry despite two calls');
  assert.equal(state.notificationCount(), 1, 'only one notification');
  assert.equal(state.audits.length, 2);
  assert.equal(state.audits[0].action, 'referral_reward_pending');
  assert.equal(state.audits[1].action, 'referral_reward_skipped');
  assert.deepEqual((state.audits[1].detail as Record<string, unknown>).reason, 'already_credited');
});

test('duplicate credit from concurrent course_complete and sections_threshold triggers does not double-pay', async () => {
  const { state, tx } = makeTx({ users: [{ id: 3, country: 'GH', status: 'activated', eligible: true }] });

  // Simulate both triggers firing in the same transaction window
  await Promise.all([
    creditReferralReward(tx, 3, 7, reward, 'course_complete'),
    creditReferralReward(tx, 3, 7, reward, 'sections_threshold'),
  ]);

  assert.equal(state.tables.ledgerEntry.rows.length, 1, 'exactly one ledger entry regardless of race');
});

// ── early withdrawal attempt ───────────────────────────────────────────────

test('reward stays in pending and cannot be withdrawn until moved to available', async () => {
  const { state, tx } = makeTx({ users: [{ id: 3, country: 'GH', status: 'activated', eligible: true }] });

  await creditReferralReward(tx, 3, 7, reward, 'course_complete');

  // The ledger entry is in 'pending', not 'available'.
  // A withdrawal route checks available balance; pending is not spendable.
  const pendingTotal = state.tables.ledgerEntry.rows
    .filter(e => e.userId === 3 && e.account === 'pending')
    .reduce((s, e) => s + e.amount, 0);
  const availableTotal = state.tables.ledgerEntry.rows
    .filter(e => e.userId === 3 && e.account === 'available')
    .reduce((s, e) => s + e.amount, 0);

  assert.equal(pendingTotal, 1000, 'reward is in pending');
  assert.equal(availableTotal, 0, 'nothing available to withdraw yet');
});
