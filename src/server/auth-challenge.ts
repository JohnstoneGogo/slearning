import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { secret } from './core';

export interface PendingSupabaseSession {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  token_type: string;
}

function encryptionKey() {
  return createHash('sha256').update(secret()).digest();
}

export function hashLoginCode(sessionId: string, code: string) {
  return createHmac('sha256', secret()).update(`${sessionId}:${code}`).digest('hex');
}

export function verifyLoginCode(sessionId: string, code: string, expectedHash: string) {
  const actual = Buffer.from(hashLoginCode(sessionId, code), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function encryptPendingSession(session: PendingSupabaseSession) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(session)), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.');
}

export function decryptPendingSession(value: string): PendingSupabaseSession {
  const [iv, tag, ciphertext, extra] = value.split('.');
  if (!iv || !tag || !ciphertext || extra) throw new Error('Invalid pending Supabase session data.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  const cleartext = Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
  const parsed: unknown = JSON.parse(cleartext);
  if (
    typeof parsed !== 'object' || parsed === null
    || !('access_token' in parsed) || typeof parsed.access_token !== 'string'
    || !('refresh_token' in parsed) || typeof parsed.refresh_token !== 'string'
    || !('expires_at' in parsed) || typeof parsed.expires_at !== 'number'
    || !('token_type' in parsed) || typeof parsed.token_type !== 'string'
  ) throw new Error('Invalid pending Supabase session data.');
  return parsed as PendingSupabaseSession;
}
