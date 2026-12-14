import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startServer, type RunningServer } from '../src/server/index';
import { PluginService, compareVersions } from '../src/server/plugins';

/**
 * The plugin marketplace ships its shelf metadata inside the app (`plugins/index.json`)
 * next to the catalog packs. These tests cover version ordering, the marketplace view,
 * upgrade-installing a pack without flipping the user's on/off choice, and the three
 * API endpoints that expose all of it to the settings page.
 */

describe('compareVersions', () => {
  test('compares numeric segments as numbers', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBe(1);
    expect(compareVersions('1.9.0', '1.10.0')).toBe(-1);
    expect(compareVersions('2.0.0', '2.0.0')).toBe(0);
  });

  test('treats missing segments as zero', () => {
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('1.2.1', '1.2')).toBe(1);
  });

  test('ignores a leading v and build metadata', () => {
    expect(compareVersions('v1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('1.2.3+sha.abc', '1.2.3')).toBe(0);
  });

  test('sorts a pre-release below its release', () => {
    expect(compareVersions('2.0.0-rc.1', '2.0.0')).toBe(-1);
    expect(compareVersions('2.0.0', '2.0.0-rc.1')).toBe(1);
  });
});

describe('plugin marketplace service', () => {
  let dataDir = '';
  let service: PluginService;

  beforeAll(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-plugins-'));
    service = new PluginService(dataDir);
  });

  afterAll(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('reads the bundled index and every catalog pack', () => {
    const index = service.index();
    expect(index.length).toBeGreaterThanOrEqual(4);
    expect(index.map((entry) => entry.id)).toContain('frontend-pack');
    expect(service.catalog().length).toBe(index.length);
  });

  test('reports shelf metadata and an empty install state for a fresh profile', () => {
    const market = service.marketplace();
    const pack = market.find((entry) => entry.id === 'frontend-pack');
    expect(pack).toMatchObject({ category: 'frontend', featured: true, installedVersion: null, updateAvailable: false });
    expect(pack?.tags.length).toBeGreaterThan(0);
    expect(pack?.changelog[0]?.notes).toBeTruthy();
    expect(service.updates()).toEqual([]);
  });

  test('reports no update right after installing the bundled version', () => {
    service.install('frontend-pack');
    expect(service.updates()).toEqual([]);
    const pack = service.marketplace().find((entry) => entry.id === 'frontend-pack');
    expect(pack?.installedVersion).toBe(pack?.version);
    expect(pack?.updateAvailable).toBe(false);
  });

  test('upgrades an older install and keeps it disabled', () => {
    service.installFromManifest({ id: 'backend-pack', name: '后端排错', version: '0.9.0' });
    service.setEnabled('backend-pack', false);
    expect(service.updates().map((entry) => entry.id)).toEqual(['backend-pack']);

    const updated = service.updateInstalled('backend-pack');
    expect(updated.enabled).toBe(false);
    expect(updated.version).toBe(
      service.catalog().find((entry) => entry.id === 'backend-pack')?.version,
    );
    expect(updated.templates?.length ?? 0).toBeGreaterThan(0);
    expect(service.updates()).toEqual([]);
  });

  test('refuses to downgrade or re-apply the same version', () => {
    expect(() => service.updateInstalled('backend-pack')).toThrow(/已是最新版本/);
    expect(() => service.updateInstalled('missing-pack')).toThrow(/插件未安装/);
  });

  test('updateAll reports what it refreshed', () => {
    service.installFromManifest({ id: 'git-pack', name: 'Git 工作流', version: '0.1.0' });
    const result = service.updateAll();
    expect(result.updated.map((entry) => entry.id)).toContain('git-pack');
    expect(result.skipped).toEqual([]);
  });
});

describe('plugin marketplace endpoints', () => {
  let server: RunningServer;
  let base = '';

  const get = (url: string) => fetch(base + url);
  const post = (url: string, body?: unknown) =>
    fetch(base + url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  beforeAll(async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-plugin-api-'));
    server = await startServer({ dataDir, port: 0, staticDir: null, seed: true, token: null });
    base = `http://127.0.0.1:${server.port}`;
  }, 120_000);

  afterAll(async () => {
    await server?.close();
  });

  test('serves catalog cards with shelf metadata', async () => {
    const response = await get('/api/plugins/market');
    expect(response.status).toBe(200);
    const data = (await response.json()) as { plugins: { id: string; category: string; installedVersion: string | null }[]; index: { id: string }[] };
    expect(data.plugins.length).toBeGreaterThanOrEqual(4);
    expect(data.index.length).toBe(data.plugins.length);
    const pack = data.plugins.find((entry) => entry.id === 'quality-pack');
    expect(pack?.category).toBe('quality');
  });

  test('starts with no pending updates', async () => {
    const data = (await (await get('/api/plugins/updates')).json()) as { updates: unknown[] };
    expect(data.updates).toEqual([]);
  });

  test('rejects an update for a pack that is not installed', async () => {
    const response = await post('/api/plugins/update', { id: 'git-pack' });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toMatch(/未安装/);
  });

  test('installs then refuses to re-apply the same version', async () => {
    const installed = await post('/api/plugins/install', { id: 'quality-pack' });
    expect(installed.status).toBe(200);
    const response = await post('/api/plugins/update', { id: 'quality-pack' });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toMatch(/已是最新版本/);
  });

  test('update all with nothing pending is a no-op', async () => {
    const data = (await (await post('/api/plugins/update', { all: true })).json()) as { updated: unknown[]; skipped: unknown[] };
    expect(data.updated).toEqual([]);
    expect(data.skipped).toEqual([]);
  });
});