import crypto from 'node:crypto';
import { promisify } from 'node:util';

/**
 * Password and session helpers for the shared-browser login.
 *
 * Passwords are stored with scrypt (salted, 64-byte digest) rather than a
 * dependency-free hash such as SHA-256, because the same SQLite file is the
 * thing people might copy between machines. Sessions are opaque random ids in
 * a table, so revoking one is a row delete rather than a key rotation.
 */

const scrypt = promisify(crypto.scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

const KEY_LENGTH = 64;
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;

export async function hashPassword(plain: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(plain, salt, KEY_LENGTH);
  return `scrypt$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1]!, 'base64');
  const expected = Buffer.from(parts[2]!, 'base64');
  const derived = await scrypt(plain, salt, expected.length || KEY_LENGTH);
  // Constant-time compare so a wrong password cannot be timed byte by byte.
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

export function newSessionId(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function sessionExpiry(now = Date.now()): number {
  return now + SESSION_TTL_MS;
}

export function isValidUsername(value: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{1,31}$/i.test(value);
}

export const MIN_PASSWORD_LENGTH = 8;