import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_VERSION } from '../src/shared/version';

const root = path.resolve(__dirname, '..');

function readJson(relative: string): { version?: string; packages?: Record<string, { version?: string }> } {
  return JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
}

describe('version metadata', () => {
  it('keeps the runtime constant, package.json and package-lock in sync', () => {
    const pkg = readJson('package.json');
    const lock = readJson('package-lock.json');
    expect(pkg.version).toBe(APP_VERSION);
    expect(lock.version).toBe(APP_VERSION);
    expect(lock.packages?.['']?.version).toBe(APP_VERSION);
  });
});
