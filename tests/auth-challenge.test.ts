import assert from 'node:assert/strict';
import test from 'node:test';
import './prisma-stub';
import {
  decryptPendingSession,
  encryptPendingSession,
  hashLoginCode,
  verifyLoginCode,
} from '../src/server/auth-challenge';
import { isAuthorizedAppSession } from '../src/server/auth';

process.env.JWT_SECRET = 'test-secret-for-auth-challenge-tests';

test('login codes are bound to their session and reject incorrect values', () => {
  const hash = hashLoginCode('session-a', '123456');
  assert.equal(verifyLoginCode('session-a', '123456', hash), true);
  assert.equal(verifyLoginCode('session-a', '123457', hash), false);
  assert.equal(verifyLoginCode('session-b', '123456', hash), false);
});

test('pending Supabase sessions encrypt and decrypt without exposing token values', () => {
  const session = {
    access_token: 'access-token-value',
    refresh_token: 'refresh-token-value',
    expires_at: 1_900_000_000,
    token_type: 'bearer',
  };
  const encrypted = encryptPendingSession(session);
  assert.equal(encrypted.includes(session.access_token), false);
  assert.deepEqual(decryptPendingSession(encrypted), session);
  const [iv, tag, ciphertext] = encrypted.split('.');
  const changedTag = `${tag[0] === 'A' ? 'B' : 'A'}${tag.slice(1)}`;
  assert.throws(() => decryptPendingSession([iv, changedTag, ciphertext].join('.')));
});

test('only a verified app session belonging to the user is authorized', () => {
  assert.equal(isAuthorizedAppSession(5, { userId: 5, verifiedAt: new Date() }), true);
  assert.equal(isAuthorizedAppSession(5, { userId: 5, verifiedAt: null }), false);
  assert.equal(isAuthorizedAppSession(5, { userId: 6, verifiedAt: new Date() }), false);
  assert.equal(isAuthorizedAppSession(5, null), false);
});
