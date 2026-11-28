import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Encrypts secrets at rest. Values carry a short prefix so the format can evolve. */
export interface SecretCodec {
  encrypt(plain: string): Promise<string>;
  decrypt(cipher: string): Promise<string>;
}

export function createFileSecretCodec(dataDir: string): SecretCodec {
  const keyFile = path.join(dataDir, '.secret-key');
  fs.mkdirSync(dataDir, { recursive: true });
  let key: Buffer;
  if (fs.existsSync(keyFile)) {
    key = Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'base64');
  } else {
    key = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, key.toString('base64'), { mode: 0o600 });
  }
  return {
    async encrypt(plain: string): Promise<string> {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return `v1:${Buffer.concat([iv, tag, enc]).toString('base64')}`;
    },
    async decrypt(payload: string): Promise<string> {
      if (!payload.startsWith('v1:')) return payload;
      const raw = Buffer.from(payload.slice(3), 'base64');
      const iv = raw.subarray(0, 12);
      const tag = raw.subarray(12, 28);
      const enc = raw.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    },
  };
}

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

/** Prefer the OS keychain (DPAPI on Windows) when running inside Electron. */
export function createSafeStorageCodec(fallback: SecretCodec, safeStorage: SafeStorageLike | null): SecretCodec {
  if (!safeStorage || !safeStorage.isEncryptionAvailable()) return fallback;
  return {
    async encrypt(plain: string): Promise<string> {
      return `ss:${safeStorage.encryptString(plain).toString('base64')}`;
    },
    async decrypt(payload: string): Promise<string> {
      if (!payload.startsWith('ss:')) return fallback.decrypt(payload);
      return safeStorage.decryptString(Buffer.from(payload.slice(3), 'base64'));
    },
  };
}
