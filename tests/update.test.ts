import { describe, expect, it } from 'vitest';
import { IDLE_UPDATE, clampProgress, isNewerVersion, normalizeReleaseNotes, shouldPrompt, type UpdateState } from '../src/shared/update';

function state(patch: Partial<UpdateState>): UpdateState {
  return { ...IDLE_UPDATE, ...patch };
}

describe('isNewerVersion', () => {
  it('compares each dotted segment numerically', () => {
    expect(isNewerVersion('0.10.19', '0.10.18')).toBe(true);
    expect(isNewerVersion('0.10.9', '0.10.18')).toBe(false); // 9 < 18, not "shorter string"
    expect(isNewerVersion('1.0.0', '0.99.99')).toBe(true);
    expect(isNewerVersion('0.10.18', '0.10.18')).toBe(false);
    expect(isNewerVersion('0.9.99', '0.10.0')).toBe(false);
  });

  it('never treats an unknown candidate as an update', () => {
    expect(isNewerVersion(undefined, '0.10.18')).toBe(false);
    expect(isNewerVersion('', '0.10.18')).toBe(false);
    expect(isNewerVersion('not-a-version', '0.10.18')).toBe(false);
  });
});

describe('clampProgress', () => {
  it('keeps progress inside 0–100 with one decimal', () => {
    expect(clampProgress(-5)).toBe(0);
    expect(clampProgress(33.333)).toBe(33.3);
    expect(clampProgress(180)).toBe(100);
    expect(clampProgress(Number.NaN)).toBe(0);
  });
});

describe('shouldPrompt', () => {
  it('always prompts once downloaded, even after skipping', () => {
    expect(shouldPrompt(state({ phase: 'downloaded', latestVersion: '0.10.19', skippedVersion: '0.10.19' }))).toBe(true);
  });

  it('respects the skip decision for an available version', () => {
    expect(shouldPrompt(state({ phase: 'available', latestVersion: '0.10.19' }))).toBe(true);
    expect(shouldPrompt(state({ phase: 'available', latestVersion: '0.10.19', skippedVersion: '0.10.19' }))).toBe(false);
    expect(shouldPrompt(state({ phase: 'available', latestVersion: '0.10.19', skippedVersion: '0.10.18' }))).toBe(true);
  });

  it('stays quiet in every non-actionable phase', () => {
    for (const phase of ['idle', 'checking', 'none', 'disabled', 'error', 'downloading'] as const) {
      expect(shouldPrompt(state({ phase, latestVersion: '0.10.19' }))).toBe(false);
    }
  });
});

describe('normalizeReleaseNotes', () => {
  it('drops empty notes', () => {
    expect(normalizeReleaseNotes(null)).toBeNull();
    expect(normalizeReleaseNotes(undefined)).toBeNull();
    expect(normalizeReleaseNotes('   ')).toBeNull();
  });

  it('accepts a plain string and trims it', () => {
    expect(normalizeReleaseNotes('  - 修复登录  ')).toBe('- 修复登录');
  });

  it('joins the block array electron-updater actually ships', () => {
    const notes = normalizeReleaseNotes([
      { version: '0.10.19', note: '### 新增\n- 自动更新' },
      { version: '0.10.18', note: '### 修复\n- 调度中心' },
    ]);
    expect(notes).toContain('自动更新');
    expect(notes).toContain('调度中心');
  });

  it('truncates by length with an ellipsis', () => {
    const long = normalizeReleaseNotes('x'.repeat(50), 10);
    expect(long).not.toBeNull();
    expect(long!.length).toBe(10);
    expect(long!.endsWith('…')).toBe(true);
  });
});
