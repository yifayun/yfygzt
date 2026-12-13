import fs from 'node:fs';
import path from 'node:path';

export interface MdmPolicy {
  org: string | null;
  telemetry: 'optional' | 'required' | 'disabled';
  plugins: boolean;
  remoteShell: boolean;
  providers: string[] | null;
}

export const DEFAULT_POLICY: MdmPolicy = {
  org: null,
  telemetry: 'optional',
  plugins: true,
  remoteShell: true,
  providers: null,
};

const normalize = (raw: unknown): MdmPolicy => {
  const value = (raw ?? {}) as Partial<MdmPolicy>;
  return {
    org: typeof value.org === 'string' ? value.org : null,
    telemetry: value.telemetry === 'required' || value.telemetry === 'disabled' ? value.telemetry : 'optional',
    plugins: value.plugins !== false,
    remoteShell: value.remoteShell !== false,
    providers: Array.isArray(value.providers) ? value.providers.map(String) : null,
  };
};

export function loadMdmPolicy(dataDir: string): { policy: MdmPolicy; source: 'env' | 'file' | 'default' } {
  if (process.env.YFY_MDM_POLICY) {
    try {
      return { policy: normalize(JSON.parse(process.env.YFY_MDM_POLICY)), source: 'env' };
    } catch {
      // Ignore malformed env policy rather than locking the app out.
    }
  }
  const file = path.join(dataDir, 'policy.json');
  if (fs.existsSync(file)) {
    try {
      return { policy: normalize(JSON.parse(fs.readFileSync(file, 'utf8'))), source: 'file' };
    } catch {
      // Fall through to defaults.
    }
  }
  return { policy: DEFAULT_POLICY, source: 'default' };
}

export function recordTelemetry(dataDir: string, event: string, props: Record<string, unknown> = {}): void {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.appendFileSync(
      path.join(dataDir, 'telemetry.jsonl'),
      `${JSON.stringify({ event, props, at: Date.now() })}\n`,
      'utf8',
    );
  } catch {
    // Telemetry must never break a request.
  }
}

export function telemetryStats(dataDir: string): { total: number; events: Record<string, number> } {
  const file = path.join(dataDir, 'telemetry.jsonl');
  const events: Record<string, number> = {};
  let total = 0;
  if (!fs.existsSync(file)) return { total, events };
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as { event?: string };
      const name = entry.event ?? 'unknown';
      events[name] = (events[name] ?? 0) + 1;
      total += 1;
    } catch {
      // Skip malformed lines.
    }
  }
  return { total, events };
}
