import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { SafeStorage } from 'electron';

const LICENSE_BASE = (process.env.YFY_LICENSE_BASE ?? 'https://edgeone.yfyidc.cn').replace(/\/+$/, '');

export interface LicenseSnapshot {
  valid: boolean;
  bypass?: boolean;
  deviceCode: string | null;
  expiresAt: string | null;
  sponsor: boolean;
  error?: string;
}

interface StoredLicense {
  deviceId: string;
  deviceCode?: string | null;
  token?: string | null;
  expiresAt?: string | null;
  sponsor?: boolean;
  enforced?: boolean;
}

interface ClaimResult {
  code?: string;
  expires_at?: string;
  sponsor?: boolean;
  claimed?: boolean;
}

async function getJson<T>(pathname: string): Promise<T> {
  const response = await fetch(`${LICENSE_BASE}${pathname}`, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as T;
}

async function postJson<T>(pathname: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${LICENSE_BASE}${pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : `HTTP ${response.status}`;
    throw new Error(message);
  }
  return data as T;
}

/** Stores the device id and license token in data dir (encrypted when possible). */
export class LicenseManager {
  private readonly file: string;
  private state: StoredLicense;

  constructor(
    dataDir: string,
    private readonly safeStorage: SafeStorage | null,
  ) {
    this.file = path.join(dataDir, 'license.json');
    this.state = this.load();
  }

  private load(): StoredLicense {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw) as { encrypted?: boolean; payload?: string; data?: StoredLicense };
      if (parsed.encrypted && parsed.payload && this.safeStorage?.isEncryptionAvailable()) {
        const json = this.safeStorage.decryptString(Buffer.from(parsed.payload, 'base64'));
        return JSON.parse(json) as StoredLicense;
      }
      if (parsed.data) return parsed.data;
    } catch {
      // first run or unreadable file
    }
    return { deviceId: crypto.randomUUID() };
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      if (this.safeStorage?.isEncryptionAvailable()) {
        const payload = this.safeStorage.encryptString(JSON.stringify(this.state)).toString('base64');
        fs.writeFileSync(this.file, JSON.stringify({ encrypted: true, payload }), { mode: 0o600 });
      } else {
        fs.writeFileSync(this.file, JSON.stringify({ encrypted: false, data: this.state }), { mode: 0o600 });
      }
    } catch {
      // never block the app on storage failures
    }
  }

  private async ensureDevice(): Promise<string | null> {
    if (this.state.deviceCode) return this.state.deviceCode;
    try {
      const result = await postJson<{ device_code: string }>('/api/license/device', {
        device_id: this.state.deviceId,
        device_name: os.hostname(),
        platform: `${process.platform}-${process.arch}`,
      });
      this.state.deviceCode = result.device_code;
      this.save();
      return result.device_code;
    } catch {
      return null;
    }
  }

  async status(): Promise<LicenseSnapshot> {
    if (process.env.YFY_LICENSE_DEV === '1') {
      return { valid: true, bypass: true, deviceCode: null, expiresAt: null, sponsor: true };
    }
    const deviceCode = this.state.deviceCode ?? (await this.ensureDevice());
    try {
      const config = await getJson<{ enforced?: boolean }>('/api/license/config');
      this.state.enforced = config.enforced !== false;
      this.save();
    } catch {
      // Keep the last known enforcement; default to enforcing when unknown.
      this.state.enforced = this.state.enforced !== false;
    }
    if (this.state.enforced === false) {
      return { valid: true, bypass: true, deviceCode, expiresAt: null, sponsor: false };
    }
    const expires = this.state.expiresAt ? new Date(this.state.expiresAt).getTime() : 0;
    if (this.state.token && expires > Date.now()) {
      // Best-effort refresh; keep the cached license when offline.
      try {
        const refreshed = await postJson<{ expires_at: string; sponsor: boolean }>('/api/license/refresh', {
          device_id: this.state.deviceId,
          token: this.state.token,
        });
        this.state.expiresAt = refreshed.expires_at;
        this.state.sponsor = refreshed.sponsor;
        this.save();
      } catch {
        // offline: cached expiry still governs
      }
      return {
        valid: true,
        deviceCode,
        expiresAt: this.state.expiresAt ?? null,
        sponsor: Boolean(this.state.sponsor),
      };
    }
    return { valid: false, deviceCode, expiresAt: null, sponsor: false };
  }

  async register(): Promise<{ deviceCode: string | null; error?: string }> {
    const deviceCode = await this.ensureDevice();
    return deviceCode ? { deviceCode } : { deviceCode: null, error: '无法连接授权服务器，请检查网络后重试' };
  }

  async activate(code: string): Promise<LicenseSnapshot> {
    const result = await postJson<{ token: string; expires_at: string; sponsor: boolean }>('/api/license/activate', {
      device_id: this.state.deviceId,
      code: code.trim(),
    });
    this.state.token = result.token;
    this.state.expiresAt = result.expires_at;
    this.state.sponsor = result.sponsor;
    this.save();
    return {
      valid: true,
      deviceCode: this.state.deviceCode ?? null,
      expiresAt: result.expires_at,
      sponsor: result.sponsor,
    };
  }

  /** Sponsor flow: fetch a code issued to this device, then activate it. */
  async claim(): Promise<LicenseSnapshot | null> {
    const result = await postJson<ClaimResult>('/api/license/claim', { device_id: this.state.deviceId });
    if (!result.code) return null;
    return this.activate(result.code);
  }

  reset(): LicenseSnapshot {
    this.state.token = null;
    this.state.expiresAt = null;
    this.state.sponsor = false;
    this.save();
    return { valid: false, deviceCode: this.state.deviceCode ?? null, expiresAt: null, sponsor: false };
  }
}
