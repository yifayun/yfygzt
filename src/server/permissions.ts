/**
 * Team roles and the request-level permission matrix.
 *
 * The app is single-tenant: one team, a handful of people, one SQLite file. That
 * makes a full ACL overkill, but sharing the browser UI (LAN / tunnel) needs a
 * real boundary — a `viewer` must not be able to delete a project just because
 * they hold the URL. The rule set below is therefore deliberately small and
 * path-based, and lives in one place so the guard and the UI agree.
 */

export type Role = 'admin' | 'member' | 'viewer';

export const ROLES: Role[] = ['admin', 'member', 'viewer'];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as string[]).includes(value);
}

/** Who made the request: the owner (desktop / app token) or a named member. */
export interface Identity {
  memberId: string | null;
  name: string;
  role: Role;
  /** True for the owner identity that the desktop app itself uses. */
  owner: boolean;
}

/**
 * Only admins may touch configuration that other people depend on: the shared
 * settings, the roster itself, machines, install-wide plugin state and the
 * enterprise policy. Everything else (tasks, messages, topics, checkpoints,
 * knowledge, skills) is ordinary work and is open to `member`.
 */
const ADMIN_PREFIXES = [
  '/api/settings',
  '/api/members',
  '/api/machines',
  '/api/policy',
  '/api/telemetry',
  '/api/plugins',
  '/api/license',
  '/api/mcp/token',
  '/api/push/key',
];

/** Reads are always allowed; these are the paths a viewer may also POST to. */
const VIEWER_WRITE_ALLOW: { method: string; prefix: string }[] = [
  { method: 'POST', prefix: '/api/events' },
];

function matches(path: string, prefix: string): boolean {
  // `/api/settings` must not swallow `/api/settingsFoo`, so bound on a separator.
  return path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`);
}

export type Decision = 'allow' | 'read-only' | 'admin-only';

/**
 * Decides whether `identity` may run `method path`.
 *
 * Order matters: a viewer hitting a write is reported as `read-only` (not
 * `admin-only`) because that is the more useful message for them, and an admin
 * prefix is checked before the generic write rule so a member gets the clearer
 * `admin-only` reason.
 */
export function decide(identity: Identity, method: string, url: string): Decision {
  const verb = method.toUpperCase();
  const path = url.split('?')[0] ?? url;
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(verb);

  if (write && ADMIN_PREFIXES.some((prefix) => matches(path, prefix))) {
    return identity.role === 'admin' ? 'allow' : 'admin-only';
  }
  if (!write) return 'allow';
  if (identity.role !== 'viewer') return 'allow';
  if (VIEWER_WRITE_ALLOW.some((rule) => rule.method === verb && matches(path, rule.prefix))) return 'allow';
  return 'read-only';
}

export function describe(decision: Decision): string {
  if (decision === 'allow') return '';
  return decision === 'admin-only'
    ? '当前角色只能查看看板；这项设置需要管理员'
    : '访客（viewer）只能查看，不能修改';
}
