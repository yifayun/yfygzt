import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startServer, type RunningServer } from '../src/server/index';
import { decide, describe as describeDecision, isRole } from '../src/server/permissions';
import { hashPassword, isValidUsername, newSessionId, sessionExpiry, verifyPassword } from '../src/server/auth';

/**
 * Team login and role permissions. The interesting behaviours are:
 * - the app token still means "local owner" (desktop shell, CLI, tests),
 * - a browser gets in only via username + password and then acts as its role,
 * - a viewer cannot write, and the last admin cannot be removed or demoted.
 */

describe('password hashing', () => {
  test('round-trips a password and rejects a wrong one', async () => {
    const stored = await hashPassword('correct horse');
    expect(stored.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('correct horse', stored)).toBe(true);
    expect(await verifyPassword('Correct horse', stored)).toBe(false);
  });

  test('salts each hash, so equal passwords differ on disk', async () => {
    const a = await hashPassword('same-password');
    const b = await hashPassword('same-password');
    expect(a).not.toBe(b);
    expect(await verifyPassword('same-password', b)).toBe(true);
  });

  test('treats a malformed stored value as a failure instead of throwing', async () => {
    expect(await verifyPassword('x', 'nonsense')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$missing')).toBe(false);
  });
});

describe('session and username helpers', () => {
  test('session ids are unique and long enough for a cookie', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newSessionId()));
    expect(ids.size).toBe(50);
    expect(newSessionId().length).toBeGreaterThanOrEqual(40);
  });

  test('expiry is two weeks out', () => {
    expect(sessionExpiry(1000) - 1000).toBe(1000 * 60 * 60 * 24 * 14);
  });

  test('accepts ordinary usernames and rejects junk', () => {
    expect(isValidUsername('lin')).toBe(true);
    expect(isValidUsername('lin.xiao-2')).toBe(true);
    expect(isValidUsername('a')).toBe(false);
    expect(isValidUsername('-leading')).toBe(false);
    expect(isValidUsername('has space')).toBe(false);
    expect(isValidUsername('l'.repeat(33))).toBe(false);
  });
});

describe('role decisions', () => {
  const admin = { memberId: 'a', name: 'A', role: 'admin' as const, owner: false };
  const member = { memberId: 'm', name: 'M', role: 'member' as const, owner: false };
  const viewer = { memberId: 'v', name: 'V', role: 'viewer' as const, owner: false };
  const owner = { memberId: null, name: '本机', role: 'admin' as const, owner: true };

  test('everyone may read', () => {
    for (const identity of [admin, member, viewer, owner]) {
      expect(decide(identity, 'GET', '/api/tasks')).toBe('allow');
    }
  });

  test('only admins may change settings-ish prefixes', () => {
    expect(decide(admin, 'POST', '/api/settings')).toBe('allow');
    expect(decide(owner, 'POST', '/api/settings')).toBe('allow');
    expect(decide(member, 'POST', '/api/settings')).toBe('admin-only');
    expect(decide(viewer, 'PATCH', '/api/members/x')).toBe('admin-only');
    expect(decide(member, 'POST', '/api/machines')).toBe('admin-only');
  });

  test('a look-alike prefix is not treated as protected', () => {
    // /api/settingsFoo must not be swallowed by the /api/settings prefix rule.
    expect(decide(member, 'POST', '/api/settingsFoo')).toBe('allow');
  });

  test('viewers can read but not write, except the read-receipt event', () => {
    expect(decide(viewer, 'POST', '/api/tasks')).toBe('read-only');
    expect(decide(viewer, 'DELETE', '/api/tasks/1')).toBe('read-only');
    expect(decide(viewer, 'POST', '/api/events')).toBe('allow');
    expect(decide(member, 'POST', '/api/tasks')).toBe('allow');
  });

  test('explains each refusal in the user’s language', () => {
    expect(describeDecision('read-only')).toMatch(/只能查看/);
    expect(describeDecision('admin-only')).toMatch(/管理员/);
    expect(describeDecision('allow')).toBe('');
  });

  test('isRole narrows arbitrary strings', () => {
    expect(isRole('admin')).toBe(true);
    expect(isRole('viewer')).toBe(true);
    expect(isRole(undefined)).toBe(false);
    expect(isRole('root')).toBe(false);
  });
});

describe('login endpoints and role enforcement', () => {
  const TOKEN = 'test-token-abc';
  let server: RunningServer;
  let base = '';
  let memberId = '';

  const owner = (url: string, init: RequestInit = {}) =>
    fetch(base + url, { ...init, headers: { ...(init.headers ?? {}), 'x-yfy-token': TOKEN } });

  const session = (url: string, sessionId: string, init: RequestInit = {}) =>
    fetch(base + url, { ...init, headers: { ...(init.headers ?? {}), 'x-yfy-session': sessionId } });

  const json = (url: string, method: string, body?: unknown) => ({
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  beforeAll(async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-auth-'));
    server = await startServer({ dataDir, port: 0, staticDir: null, seed: true, token: TOKEN });
    base = `http://127.0.0.1:${server.port}`;
  }, 120_000);

  afterAll(async () => {
    await server?.close();
  });

  test('rejects a request with no identity at all', async () => {
    const response = await fetch(base + '/api/tasks');
    expect(response.status).toBe(401);
  });

  test('accepts the app token as the local admin', async () => {
    const response = await owner('/api/tasks');
    expect(response.status).toBe(200);
  });

  test('creates a member with a username and password', async () => {
    const response = await owner('/api/members', json('/api/members', 'POST', {
      name: '林晓',
      role: 'member',
      username: 'linxiao',
      password: 'secret-1234',
    }));
    expect(response.status).toBe(201);
    memberId = ((await response.json()) as { id: string }).id;
    expect(memberId).toBeTruthy();
  });

  test('refuses a duplicate username and a short password', async () => {
    const dup = await owner('/api/members', json('/api/members', 'POST', {
      name: 'Another',
      username: 'linxiao',
      password: 'secret-1234',
    }));
    expect(dup.status).toBe(409);
    const short = await owner('/api/members', json('/api/members', 'POST', {
      name: 'Short',
      username: 'shortpw',
      password: 'abc',
    }));
    expect(short.status).toBe(400);
  });

  test('signs in with the right password only', async () => {
    const wrong = await fetch(base + '/api/auth/login', json('/api/auth/login', 'POST', { username: 'linxiao', password: 'nope-nope' }));
    expect(wrong.status).toBe(401);
    expect(((await wrong.json()) as { error: string }).error).toMatch(/不正确/);

    const unknown = await fetch(base + '/api/auth/login', json('/api/auth/login', 'POST', { username: 'nobody', password: 'whatever1' }));
    expect(unknown.status).toBe(401);

    const ok = await fetch(base + '/api/auth/login', json('/api/auth/login', 'POST', { username: 'linxiao', password: 'secret-1234' }));
    expect(ok.status).toBe(200);
    const data = (await ok.json()) as { session: string; member: { role: string } };
    expect(data.member.role).toBe('member');
    expect(data.session).toBeTruthy();
    expect(ok.headers.get('set-cookie') ?? '').toMatch(/yfy_session=/);

    // The session id works in a header, which is how the browser client sends it.
    const who = await session('/api/auth/session', data.session);
    const me = (await who.json()) as { signedIn: boolean; identity: { name: string; role: string; owner: boolean } };
    expect(me.signedIn).toBe(true);
    expect(me.identity).toMatchObject({ name: '林晓', role: 'member', owner: false });
  });

  test('a member may board work but not change settings', async () => {
    const login = await fetch(base + '/api/auth/login', json('/api/auth/login', 'POST', { username: 'linxiao', password: 'secret-1234' }));
    const { session: id } = (await login.json()) as { session: string };

    const tasks = await session('/api/tasks', id);
    expect(tasks.status).toBe(200);

    const settings = await session('/api/settings', id, json('/api/settings', 'PATCH', { theme: 'light' }));
    expect(settings.status).toBe(403);
    expect(((await settings.json()) as { error: string }).error).toMatch(/管理员/);

    const members = await session('/api/members', id, json('/api/members', 'POST', { name: 'x' }));
    expect(members.status).toBe(403);
  });

  test('a viewer is refused every write', async () => {
    await owner('/api/members', json('/api/members', 'POST', {
      name: '旁观者',
      role: 'viewer',
      username: 'watcher',
      password: 'secret-1234',
    }));
    const login = await fetch(base + '/api/auth/login', json('/api/auth/login', 'POST', { username: 'watcher', password: 'secret-1234' }));
    const { session: id } = (await login.json()) as { session: string };

    const read = await session('/api/tasks', id);
    expect(read.status).toBe(200);

    const create = await session('/api/tasks', id, json('/api/tasks', 'POST', { title: '不应该成功', projectId: 'p' }));
    expect(create.status).toBe(403);
    expect(((await create.json()) as { error: string }).error).toMatch(/只能查看/);
  });

  test('a member may change their own password and the old one stops working', async () => {
    const login = await fetch(base + '/api/auth/login', json('/api/auth/login', 'POST', { username: 'linxiao', password: 'secret-1234' }));
    const { session: id } = (await login.json()) as { session: string };

    const tooShort = await session('/api/auth/password', id, json('/api/auth/password', 'POST', { current: 'secret-1234', next: 'abc' }));
    expect(tooShort.status).toBe(400);

    const wrong = await session('/api/auth/password', id, json('/api/auth/password', 'POST', { current: 'wrong', next: 'brand-new-1' }));
    expect(wrong.status).toBe(400);

    const ok = await session('/api/auth/password', id, json('/api/auth/password', 'POST', { current: 'secret-1234', next: 'brand-new-1' }));
    expect(ok.status).toBe(200);

    const oldLogin = await fetch(base + '/api/auth/login', json('/api/auth/login', 'POST', { username: 'linxiao', password: 'secret-1234' }));
    expect(oldLogin.status).toBe(401);
    const newLogin = await fetch(base + '/api/auth/login', json('/api/auth/login', 'POST', { username: 'linxiao', password: 'brand-new-1' }));
    expect(newLogin.status).toBe(200);
  });

  test('logout invalidates the session', async () => {
    const login = await fetch(base + '/api/auth/login', json('/api/auth/login', 'POST', { username: 'linxiao', password: 'brand-new-1' }));
    const { session: id } = (await login.json()) as { session: string };
    const before = await session('/api/tasks', id);
    expect(before.status).toBe(200);

    await session('/api/auth/logout', id, { method: 'POST' });
    const after = await session('/api/tasks', id);
    expect(after.status).toBe(401);
  });

  test('the last admin cannot be demoted or deleted', async () => {
    const members = (await (await owner('/api/members')).json()) as { members: { id: string; role: string }[] };
    const admin = members.members.find((entry) => entry.role === 'admin');
    expect(admin).toBeTruthy();

    const demote = await owner(`/api/members/${admin!.id}`, json('', 'PATCH', { role: 'viewer' }));
    expect(demote.status).toBe(409);
    expect(((await demote.json()) as { error: string }).error).toMatch(/至少/);

    const killed = await owner(`/api/members/${admin!.id}`, { method: 'DELETE' });
    expect(killed.status).toBe(409);
  });

  test('renaming and re-roling a member works', async () => {
    const renamed = await owner(`/api/members/${memberId}`, json('', 'PATCH', { name: '林晓（后端）', role: 'admin' }));
    expect(renamed.status).toBe(200);
    const members = (await (await owner('/api/members')).json()) as { members: { id: string; name: string; role: string }[] };
    const target = members.members.find((entry) => entry.id === memberId);
    expect(target).toMatchObject({ name: '林晓（后端）', role: 'admin' });
  });

  test('clearing the username disables that sign-in', async () => {
    await owner(`/api/members/${memberId}`, json('', 'PATCH', { username: null }));
    const login = await fetch(base + '/api/auth/login', json('/api/auth/login', 'POST', { username: 'linxiao', password: 'brand-new-1' }));
    expect(login.status).toBe(401);
  });
});