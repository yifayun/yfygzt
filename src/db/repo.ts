import { nanoid } from 'nanoid';
import type {
  ProjectRepo,
  Agent,
  AppSettings,
  Artifact,
  ChangeFile,
  ChangesMeta,
  Connection,
  Machine,
  MachineCapabilities,
  Message,
  Notification,
  Phase,
  Project,
  Provider,
  Route,
  Run,
  RunRepo,
  Skill,
  SkillVersion,
  AgentMemory,
  KnowledgeEntry,
  RunKind,
  Schedule,
  Tag,
  Task,
  Team,
  Topic,
  TopicBrief,
} from '../shared/types';
import { APP_VERSION } from '../shared/version';
import type { Db, SqlValue } from './index';

const now = () => Date.now();
const json = (value: unknown): string => JSON.stringify(value ?? null);
const parseJson = <T>(value: unknown, fallback: T): T => {
  if (typeof value !== 'string' || !value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};

type Row = Record<string, unknown>;

export interface AgentInput {
  name: string;
  role?: string;
  avatar?: string;
  color?: string;
  runtime?: Agent['runtime'];
  providerId?: string | null;
  model?: string | null;
  thinking?: Agent['thinking'];
  permissions?: Agent['permissions'];
  quotaRemaining?: number | null;
  quotaResetAt?: number | null;
  quotaNote?: string | null;
  accountLabel?: string | null;
}

export interface MachineInput {
  name: string;
  kind: Machine['kind'];
  host?: string | null;
  port?: number | null;
  user?: string | null;
  authKind?: Machine['authKind'];
  secretCipher?: string | null;
  keyPath?: string | null;
  passphraseCipher?: string | null;
  workRoot: string;
  concurrency?: number;
}

export interface ProjectInput {
  name: string;
  slug: string;
  icon?: string;
  machineId: string;
  repoPath: string;
  remoteUrl?: string | null;
  baseBranch?: string;
  mergeStrategy?: Project['mergeStrategy'];
  deleteBranchOnDone?: boolean;
  cliPlacement?: Project['cliPlacement'];
}

export interface TaskInput {
  projectId: string;
  title: string;
  spec?: string;
  agentId?: string | null;
  machineId?: string | null;
  route?: Route | null;
  createdBy?: Task['createdBy'];
  origin?: string;
  tagIds?: string[];
  raceGroup?: string | null;
  raceLabel?: string | null;
  repoId?: string | null;
  parentId?: string | null;
  repoIds?: string[] | null;
  topicId?: string | null;
}

export class Repo {
  constructor(private readonly db: Db) {}

  // ---------- meta / settings ----------

  getMeta(key: string): string | null {
    const row = this.db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?', [
      key,
      value,
      value,
    ]);
  }

  getSettings(): AppSettings {
    const raw = this.getMeta('settings');
    const defaults: AppSettings = {
      theme: 'dark',
      tourCompleted: false,
      language: 'zh-CN',
      chiefAgentId: null,
      routerMode: 'heuristic',
      dataDir: '',
      version: APP_VERSION,
      restoreSession: true,
      uiDensity: 'comfortable',
      usageQuotaEnabled: false,
      usageDailyTokens: 0,
      usageMonthlyTokens: 0,
    };
    return { ...defaults, ...parseJson<Partial<AppSettings>>(raw, {}) };
  }

  usageSince(since: number): { tokens: number; runs: number } {
    const rows = this.db.all<Row>('SELECT usage FROM runs WHERE started_at >= ?', [since]);
    let tokens = 0;
    for (const row of rows) {
      const usage = parseJson<{ tokens?: number }>(row.usage as string | null, {});
      tokens += Number(usage.tokens ?? 0);
    }
    return { tokens, runs: rows.length };
  }

  saveSettings(patch: Partial<AppSettings>): AppSettings {
    const next = { ...this.getSettings(), ...patch };
    this.setMeta('settings', json(next));
    return next;
  }

  getProjectRules(projectId: string): string {
    const row = this.db.get<Row>('SELECT content FROM project_rules WHERE project_id = ?', [projectId]);
    return (row?.content as string | undefined) ?? '';
  }

  saveProjectRules(projectId: string, content: string): string {
    this.db.run(
      'INSERT INTO project_rules (project_id, content, updated_at) VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at',
      [projectId, content, now()],
    );
    return content;
  }

  // ---------- agent accounts ----------

  listAgentAccounts(agentId: string): {
    id: string;
    agentId: string;
    label: string;
    runtime: string | null;
    providerId: string | null;
    model: string | null;
    thinking: string | null;
    quotaRemaining: number | null;
    createdAt: number;
  }[] {
    return this.db.all<Row>('SELECT * FROM agent_accounts WHERE agent_id = ? ORDER BY created_at', [agentId]).map((row) => ({
      id: String(row.id),
      agentId: String(row.agent_id),
      label: String(row.label),
      runtime: (row.runtime as string | null) ?? null,
      providerId: (row.provider_id as string | null) ?? null,
      model: (row.model as string | null) ?? null,
      thinking: (row.thinking as string | null) ?? null,
      quotaRemaining: row.quota_remaining == null ? null : Number(row.quota_remaining),
      createdAt: Number(row.created_at),
    }));
  }

  addAgentAccount(input: {
    agentId: string;
    label: string;
    runtime?: string | null;
    providerId?: string | null;
    model?: string | null;
    thinking?: string | null;
    quotaRemaining?: number | null;
  }): string {
    const id = `acct_${nanoid(10)}`;
    this.db.run(
      'INSERT INTO agent_accounts (id, agent_id, label, runtime, provider_id, model, thinking, quota_remaining, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, input.agentId, input.label, input.runtime ?? null, input.providerId ?? null, input.model ?? null, input.thinking ?? null, input.quotaRemaining ?? null, now()],
    );
    return id;
  }

  deleteAgentAccount(id: string): void {
    this.db.run('DELETE FROM agent_accounts WHERE id = ?', [id]);
  }

  activateAgentAccount(id: string): Agent {
    const row = this.db.get<Row>('SELECT * FROM agent_accounts WHERE id = ?', [id]);
    if (!row) throw new Error('账号不存在');
    const agentId = String(row.agent_id);
    const patch: Partial<AgentInput> = {
      accountLabel: String(row.label),
      quotaRemaining: row.quota_remaining == null ? null : Number(row.quota_remaining),
    };
    if (row.runtime) patch.runtime = row.runtime as Agent['runtime'];
    if (row.provider_id) patch.providerId = String(row.provider_id);
    if (row.model) patch.model = String(row.model);
    if (row.thinking) patch.thinking = row.thinking as Agent['thinking'];
    return this.updateAgent(agentId, patch);
  }

  // ---------- team / members ----------  // ---------- team / members ----------

  getTeam(): Team {
    const row = this.db.get<Row>('SELECT * FROM team LIMIT 1');
    if (!row) throw new Error('团队尚未初始化');
    return { id: String(row.id), name: String(row.name), charter: String(row.charter ?? '') };
  }

  saveTeam(patch: Partial<Team>): Team {
    const team = this.getTeam();
    const next = { ...team, ...patch };
    this.db.run('UPDATE team SET name = ?, charter = ? WHERE id = ?', [next.name, next.charter, next.id]);
    return next;
  }

  initTeam(team: Team): void {
    this.db.run('INSERT INTO team (id, name, charter) VALUES (?, ?, ?)', [team.id, team.name, team.charter]);
  }

  addMember(input: { id: string; name: string; avatar: string; role?: string; username?: string | null }): void {
    this.db.run('INSERT INTO members (id, name, avatar, role, username) VALUES (?, ?, ?, ?, ?)', [
      input.id,
      input.name,
      input.avatar,
      input.role ?? 'admin',
      input.username ?? null,
    ]);
  }

  listMembers(): { id: string; name: string; avatar: string; role: string; username: string | null; lastLoginAt: number | null }[] {
    return this.db.all<Row>('SELECT *, last_login_at FROM members ORDER BY rowid').map((row) => ({
      id: String(row.id),
      name: String(row.name),
      avatar: String(row.avatar),
      role: String(row.role ?? 'member'),
      username: row.username ? String(row.username) : null,
      lastLoginAt: row.last_login_at ? Number(row.last_login_at) : null,
    }));
  }

  findMemberByUsername(username: string): { id: string; name: string; role: string } | null {
    const row = this.db.get<Row>('SELECT id, name, role FROM members WHERE username = ? COLLATE NOCASE', [username]);
    return row ? { id: String(row.id), name: String(row.name), role: String(row.role ?? 'member') } : null;
  }

  renameMember(id: string, name: string): void {
    this.db.run('UPDATE members SET name = ? WHERE id = ?', [name, id]);
  }

  setMemberRole(id: string, role: string): void {
    this.db.run('UPDATE members SET role = ? WHERE id = ?', [role, id]);
  }

  setMemberUsername(id: string, username: string | null): void {
    this.db.run('UPDATE members SET username = ? WHERE id = ?', [username, id]);
  }

  touchLogin(id: string, at: number): void {
    this.db.run('UPDATE members SET last_login_at = ? WHERE id = ?', [at, id]);
  }

  getCredential(username: string): { memberId: string; password: string } | null {
    const row = this.db.get<Row>('SELECT member_id, password FROM member_credentials WHERE username = ? COLLATE NOCASE', [username]);
    return row ? { memberId: String(row.member_id), password: String(row.password) } : null;
  }

  setCredential(memberId: string, username: string, password: string): void {
    this.db.run(
      'INSERT INTO member_credentials (member_id, username, password, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(member_id) DO UPDATE SET username = excluded.username, password = excluded.password, updated_at = excluded.updated_at',
      [memberId, username, password, Date.now()],
    );
  }

  deleteCredential(memberId: string): void {
    this.db.run('DELETE FROM member_credentials WHERE member_id = ?', [memberId]);
  }

  addSession(id: string, memberId: string, expiresAt: number): void {
    this.db.run('INSERT INTO sessions (id, member_id, created_at, expires_at) VALUES (?, ?, ?, ?)', [id, memberId, Date.now(), expiresAt]);
  }

  getSession(id: string): { memberId: string; expiresAt: number } | null {
    const row = this.db.get<Row>('SELECT member_id, expires_at FROM sessions WHERE id = ?', [id]);
    return row ? { memberId: String(row.member_id), expiresAt: Number(row.expires_at) } : null;
  }

  deleteSession(id: string): void {
    this.db.run('DELETE FROM sessions WHERE id = ?', [id]);
  }

  purgeExpiredSessions(now: number): void {
    this.db.run('DELETE FROM sessions WHERE expires_at < ?', [now]);
  }

  deleteMember(id: string): void {
    this.db.run('DELETE FROM members WHERE id = ?', [id]);
  }

  getOwner(): { id: string; name: string; avatar: string } {
    const members = this.listMembers();
    if (!members.length) throw new Error('缺少团队成员');
    return members[0]!;
  }

  // ---------- agents ----------

  listAgents(): Agent[] {
    return this.db.all<Row>('SELECT * FROM agents ORDER BY created_at').map(mapAgent);
  }

  getAgent(id: string): Agent | null {
    const row = this.db.get<Row>('SELECT * FROM agents WHERE id = ?', [id]);
    return row ? mapAgent(row) : null;
  }

  createAgent(input: AgentInput): Agent {
    const id = `agent_${nanoid(10)}`;
    this.db.run(
      `INSERT INTO agents (id, name, role, avatar, color, runtime, provider_id, model, thinking, permissions, quota_remaining, quota_reset_at, quota_note, account_label, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.name,
        input.role ?? '',
        input.avatar ?? '🤖',
        input.color ?? '#34D3B4',
        input.runtime ?? 'mock',
        input.providerId ?? null,
        input.model ?? null,
        input.thinking ?? 'medium',
        json(input.permissions ?? { push: false, merge: false, remoteShell: false }),
        input.quotaRemaining ?? null,
        input.quotaResetAt ?? null,
        input.quotaNote ?? null,
        input.accountLabel ?? null,
        now(),
      ],
    );
    return this.getAgent(id)!;
  }

  updateAgent(id: string, patch: Partial<AgentInput>): Agent {
    const current = this.getAgent(id);
    if (!current) throw new Error('Agent 不存在');
    const next = {
      ...current,
      ...patch,
      permissions: patch.permissions ?? current.permissions,
    };
    this.db.run(
      `UPDATE agents SET name = ?, role = ?, avatar = ?, color = ?, runtime = ?, provider_id = ?, model = ?, thinking = ?, permissions = ?, quota_remaining = ?, quota_reset_at = ?, quota_note = ?, account_label = ? WHERE id = ?`,
      [
        next.name,
        next.role,
        next.avatar,
        next.color,
        next.runtime,
        next.providerId,
        next.model,
        next.thinking,
        json(next.permissions),
        next.quotaRemaining ?? null,
        next.quotaResetAt ?? null,
        next.quotaNote ?? null,
        next.accountLabel ?? null,
        id,
      ],
    );
    return this.getAgent(id)!;
  }

  deleteAgent(id: string): void {
    this.db.run('DELETE FROM agents WHERE id = ?', [id]);
    this.db.run('DELETE FROM agent_memories WHERE agent_id = ?', [id]);
    this.db.run('UPDATE tasks SET agent_id = NULL WHERE agent_id = ?', [id]);
  }

  listMemories(agentId: string): { id: string; content: string; source: string | null; createdAt: number }[] {
    return this.db
      .all<Row>('SELECT * FROM agent_memories WHERE agent_id = ? ORDER BY created_at DESC', [agentId])
      .map((row) => ({
        id: String(row.id),
        content: String(row.content),
        source: (row.source as string | null) ?? null,
        createdAt: Number(row.created_at),
      }));
  }

  addMemory(agentId: string, content: string, source = 'run'): void {
    this.db.run('INSERT INTO agent_memories (id, agent_id, content, source, created_at) VALUES (?, ?, ?, ?, ?)', [
      `mem_${nanoid(10)}`,
      agentId,
      content,
      source,
      now(),
    ]);
  }

  deleteMemory(id: string): void {
    this.db.run('DELETE FROM agent_memories WHERE id = ?', [id]);
  }

  // ---------- providers ----------

  listProviders(): Provider[] {
    return this.db.all<Row>('SELECT * FROM providers ORDER BY created_at').map((row) => ({
      id: String(row.id),
      name: String(row.name),
      baseUrl: String(row.base_url),
      model: String(row.model),
      hasKey: Boolean(row.api_key_cipher),
      createdAt: Number(row.created_at),
    }));
  }

  getProviderSecret(id: string): string | null {
    const row = this.db.get<{ api_key_cipher: string | null }>('SELECT api_key_cipher FROM providers WHERE id = ?', [id]);
    return row?.api_key_cipher ?? null;
  }

  createProvider(input: { id?: string; name: string; baseUrl: string; model: string; apiKeyCipher: string | null }): Provider {
    const id = input.id ?? `prov_${nanoid(10)}`;
    this.db.run('INSERT INTO providers (id, name, base_url, model, api_key_cipher, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
      id,
      input.name,
      input.baseUrl,
      input.model,
      input.apiKeyCipher,
      now(),
    ]);
    return this.listProviders().find((p) => p.id === id)!;
  }

  /** Create or update a provider with a fixed id (used by built-in relays like Yunapi). */
  upsertProvider(input: { id: string; name: string; baseUrl: string; model: string; apiKeyCipher?: string | null }): Provider {
    const existing = this.db.get<Row>('SELECT id FROM providers WHERE id = ?', [input.id]);
    if (existing) {
      this.updateProvider(input.id, {
        name: input.name,
        baseUrl: input.baseUrl,
        model: input.model,
        ...(input.apiKeyCipher !== undefined ? { apiKeyCipher: input.apiKeyCipher } : {}),
      });
      return this.listProviders().find((provider) => provider.id === input.id)!;
    }
    return this.createProvider({
      id: input.id,
      name: input.name,
      baseUrl: input.baseUrl,
      model: input.model,
      apiKeyCipher: input.apiKeyCipher ?? null,
    });
  }

  updateProvider(id: string, patch: { name?: string; baseUrl?: string; model?: string; apiKeyCipher?: string | null }): void {
    const current = this.db.get<Row>('SELECT * FROM providers WHERE id = ?', [id]);
    if (!current) throw new Error('Provider 不存在');
    this.db.run('UPDATE providers SET name = ?, base_url = ?, model = ?, api_key_cipher = ? WHERE id = ?', [
      patch.name ?? String(current.name),
      patch.baseUrl ?? String(current.base_url),
      patch.model ?? String(current.model),
      patch.apiKeyCipher === undefined ? (current.api_key_cipher as string | null) : patch.apiKeyCipher,
      id,
    ]);
  }

  deleteProvider(id: string): void {
    this.db.run('DELETE FROM providers WHERE id = ?', [id]);
    this.db.run('UPDATE agents SET provider_id = NULL WHERE provider_id = ?', [id]);
  }

  // ---------- connections (outbound MCP) ----------

  listConnections(): Connection[] {
    return this.db.all<Row>('SELECT * FROM connections ORDER BY created_at').map((row) => ({
      id: String(row.id),
      name: String(row.name),
      url: String(row.url),
      enabled: Boolean(row.enabled),
      hasToken: Boolean(row.token_cipher),
      createdAt: Number(row.created_at),
    }));
  }

  getConnection(id: string): Connection | null {
    return this.listConnections().find((connection) => connection.id === id) ?? null;
  }

  getConnectionSecret(id: string): string | null {
    const row = this.db.get<{ token_cipher: string | null }>('SELECT token_cipher FROM connections WHERE id = ?', [id]);
    return row?.token_cipher ?? null;
  }

  createConnection(input: { name: string; url: string; tokenCipher: string | null }): Connection {
    const id = `conn_${nanoid(10)}`;
    this.db.run('INSERT INTO connections (id, name, url, token_cipher, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)', [
      id,
      input.name,
      input.url,
      input.tokenCipher,
      now(),
    ]);
    return this.getConnection(id)!;
  }

  updateConnection(id: string, patch: { name?: string; url?: string; tokenCipher?: string | null; enabled?: boolean }): Connection {
    const current = this.getConnection(id);
    if (!current) throw new Error('连接不存在');
    this.db.run('UPDATE connections SET name = ?, url = ?, token_cipher = ?, enabled = ? WHERE id = ?', [
      patch.name ?? current.name,
      patch.url ?? current.url,
      patch.tokenCipher === undefined ? this.getConnectionSecret(id) : patch.tokenCipher,
      (patch.enabled ?? current.enabled) ? 1 : 0,
      id,
    ]);
    return this.getConnection(id)!;
  }

  deleteConnection(id: string): void {
    this.db.run('DELETE FROM connections WHERE id = ?', [id]);
  }

  // ---------- machines ----------

  listMachines(): Machine[] {
    return this.db.all<Row>('SELECT * FROM machines ORDER BY created_at').map(mapMachine);
  }

  getMachine(id: string): Machine | null {
    const row = this.db.get<Row>('SELECT * FROM machines WHERE id = ?', [id]);
    return row ? mapMachine(row) : null;
  }

  getMachineSecrets(id: string): { secret: string | null; passphrase: string | null } {
    const row = this.db.get<Row>('SELECT secret_cipher, passphrase_cipher FROM machines WHERE id = ?', [id]);
    return {
      secret: (row?.secret_cipher as string | null) ?? null,
      passphrase: (row?.passphrase_cipher as string | null) ?? null,
    };
  }

  createMachine(input: MachineInput): Machine {
    const id = `mach_${nanoid(10)}`;
    this.db.run(
      `INSERT INTO machines (id, name, kind, host, port, "user", auth_kind, secret_cipher, key_path, passphrase_cipher, work_root, status, status_detail, last_seen, capabilities, concurrency, fingerprint, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', NULL, NULL, '{}', ?, NULL, ?)`,
      [
        id,
        input.name,
        input.kind,
        input.host ?? null,
        input.port ?? null,
        input.user ?? null,
        input.authKind ?? null,
        input.secretCipher ?? null,
        input.keyPath ?? null,
        input.passphraseCipher ?? null,
        input.workRoot,
        input.concurrency ?? 3,
        now(),
      ],
    );
    return this.getMachine(id)!;
  }

  updateMachine(id: string, patch: Partial<MachineInput> & { status?: Machine['status']; statusDetail?: string | null; capabilities?: MachineCapabilities; fingerprint?: string | null; lastSeen?: number | null }): Machine {
    const current = this.getMachine(id);
    if (!current) throw new Error('机器不存在');
    this.db.run(
      `UPDATE machines SET name = ?, host = ?, port = ?, "user" = ?, auth_kind = ?, key_path = ?, work_root = ?, concurrency = ?, status = ?, status_detail = ?, capabilities = ?, fingerprint = ?, last_seen = ? WHERE id = ?`,
      [
        patch.name ?? current.name,
        patch.host === undefined ? current.host : patch.host,
        patch.port === undefined ? current.port : patch.port,
        patch.user === undefined ? current.user : patch.user,
        patch.authKind === undefined ? current.authKind : patch.authKind,
        patch.keyPath === undefined ? current.keyPath : patch.keyPath,
        patch.workRoot ?? current.workRoot,
        patch.concurrency ?? current.concurrency,
        patch.status ?? current.status,
        patch.statusDetail === undefined ? current.statusDetail : patch.statusDetail,
        json(patch.capabilities ?? current.capabilities),
        patch.fingerprint === undefined ? current.fingerprint : patch.fingerprint,
        now(),
        id,
      ],
    );
    if (patch.secretCipher !== undefined) {
      this.db.run('UPDATE machines SET secret_cipher = ? WHERE id = ?', [patch.secretCipher, id]);
    }
    if (patch.passphraseCipher !== undefined) {
      this.db.run('UPDATE machines SET passphrase_cipher = ? WHERE id = ?', [patch.passphraseCipher, id]);
    }
    return this.getMachine(id)!;
  }

  deleteMachine(id: string): void {
    this.db.run('DELETE FROM machines WHERE id = ?', [id]);
  }

  trustFingerprint(machineId: string, fingerprint: string, algorithm: string): void {
    this.db.run(
      'INSERT INTO ssh_known_hosts (machine_id, fingerprint, algorithm, trusted_at) VALUES (?, ?, ?, ?) ON CONFLICT(machine_id, fingerprint) DO NOTHING',
      [machineId, fingerprint, algorithm, now()],
    );
  }

  isFingerprintTrusted(machineId: string, fingerprint: string): boolean {
    return Boolean(
      this.db.get('SELECT 1 FROM ssh_known_hosts WHERE machine_id = ? AND fingerprint = ?', [machineId, fingerprint]),
    );
  }

  // ---------- projects ----------

  listProjects(): Project[] {
    return this.db.all<Row>('SELECT * FROM projects ORDER BY created_at').map(mapProject);
  }

  getProject(id: string): Project | null {
    const row = this.db.get<Row>('SELECT * FROM projects WHERE id = ?', [id]);
    return row ? mapProject(row) : null;
  }

  createProject(input: ProjectInput): Project {
    const id = `proj_${nanoid(10)}`;
    this.db.run(
      `INSERT INTO projects (id, name, slug, icon, machine_id, repo_path, remote_url, base_branch, merge_strategy, delete_branch_on_done, cli_placement, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.name,
        input.slug,
        input.icon ?? '📁',
        input.machineId,
        input.repoPath,
        input.remoteUrl ?? null,
        input.baseBranch ?? 'main',
        input.mergeStrategy ?? 'merge',
        input.deleteBranchOnDone === false ? 0 : 1,
        input.cliPlacement ?? 'remote',
        now(),
      ],
    );
    this.createProjectRepo({
      projectId: id,
      name: input.name,
      machineId: input.machineId,
      repoPath: input.repoPath,
      remoteUrl: input.remoteUrl ?? null,
      baseBranch: input.baseBranch ?? 'main',
      isPrimary: true,
    });
    return this.getProject(id)!;
  }

  updateProject(id: string, patch: Partial<ProjectInput>): Project {
    const current = this.getProject(id);
    if (!current) throw new Error('项目不存在');
    this.db.run(
      'UPDATE projects SET name = ?, icon = ?, base_branch = ?, merge_strategy = ?, delete_branch_on_done = ?, cli_placement = ?, remote_url = ? WHERE id = ?',
      [
        patch.name ?? current.name,
        patch.icon ?? current.icon,
        patch.baseBranch ?? current.baseBranch,
        patch.mergeStrategy ?? current.mergeStrategy,
        (patch.deleteBranchOnDone ?? current.deleteBranchOnDone) ? 1 : 0,
        patch.cliPlacement ?? current.cliPlacement,
        patch.remoteUrl === undefined ? current.remoteUrl : patch.remoteUrl,
        id,
      ],
    );
    const primary = this.listProjectRepos(id).find((item) => item.isPrimary);
    if (primary) {
      this.updateProjectRepo(primary.id, {
        name: patch.name ?? current.name,
        baseBranch: patch.baseBranch ?? current.baseBranch,
        remoteUrl: patch.remoteUrl === undefined ? current.remoteUrl : patch.remoteUrl,
      });
    }
    return this.getProject(id)!;
  }

  deleteProject(id: string): void {
    const taskIds = this.db.all<{ id: string }>('SELECT id FROM tasks WHERE project_id = ?', [id]).map((row) => row.id);
    for (const taskId of taskIds) {
      this.db.run('DELETE FROM artifacts WHERE task_id = ?', [taskId]);
      this.db.run('DELETE FROM runs WHERE task_id = ?', [taskId]);
      this.db.run('DELETE FROM messages WHERE task_id = ?', [taskId]);
      this.db.run('DELETE FROM notifications WHERE task_id = ?', [taskId]);
    }
    this.db.run('DELETE FROM tasks WHERE project_id = ?', [id]);
    this.db.run('DELETE FROM tags WHERE project_id = ?', [id]);
    this.db.run('DELETE FROM projects WHERE id = ?', [id]);
  }

  deleteTopic(id: string): void {
    this.db.run('DELETE FROM messages WHERE topic_id = ?', [id]);
    this.db.run('DELETE FROM topics WHERE id = ?', [id]);
  }

  // ---------- tags ----------

  listTags(projectId?: string): Tag[] {
    const rows = projectId
      ? this.db.all<Row>('SELECT * FROM tags WHERE project_id = ? ORDER BY name', [projectId])
      : this.db.all<Row>('SELECT * FROM tags ORDER BY name');
    return rows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      name: String(row.name),
      color: String(row.color),
    }));
  }

  createTag(projectId: string, name: string, color = '#6EA8FE'): Tag {
    const existing = this.db.get<Row>('SELECT * FROM tags WHERE project_id = ? AND name = ?', [projectId, name]);
    if (existing) {
      return { id: String(existing.id), projectId, name: String(existing.name), color: String(existing.color) };
    }
    const id = `tag_${nanoid(8)}`;
    this.db.run('INSERT INTO tags (id, project_id, name, color) VALUES (?, ?, ?, ?)', [id, projectId, name, color]);
    return { id, projectId, name, color };
  }

  deleteTag(id: string): void {
    this.db.run('DELETE FROM tags WHERE id = ?', [id]);
    this.db.run('DELETE FROM task_tags WHERE tag_id = ?', [id]);
  }

  // ---------- tasks ----------

  nextSeq(projectId: string): number {
    const value = this.db.scalar<number>('SELECT COALESCE(MAX(seq), 0) FROM tasks WHERE project_id = ?', [projectId]);
    return Number(value ?? 0) + 1;
  }

  listTasks(filter: { projectId?: string; phase?: Phase; limit?: number } = {}): Task[] {
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (filter.projectId) {
      clauses.push('project_id = ?');
      params.push(filter.projectId);
    }
    if (filter.phase) {
      clauses.push('phase = ?');
      params.push(filter.phase);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = filter.limit ? `LIMIT ${Math.max(1, Math.floor(filter.limit))}` : '';
    const rows = this.db.all<Row>(`SELECT * FROM tasks ${where} ORDER BY updated_at DESC ${limit}`, params);
    return rows.map((row) => this.mapTask(row));
  }

  getTask(id: string): Task | null {
    const row = this.db.get<Row>('SELECT * FROM tasks WHERE id = ?', [id]);
    return row ? this.mapTask(row) : null;
  }

  createTask(input: TaskInput): Task {
    const id = `task_${nanoid(10)}`;
    const seq = this.nextSeq(input.projectId);
    const owner = this.getOwner();
    const machineId = input.machineId ?? this.getProject(input.projectId)?.machineId ?? null;
    this.db.run(
      `INSERT INTO tasks (id, project_id, seq, title, spec, phase, gate, reviewing, agent_id, machine_id, route, owner_id, created_by, origin, tokens, created_at, updated_at, gate_since, archived_at, race_group, race_label, repo_id, parent_id, repo_ids, topic_id)
       VALUES (?, ?, ?, ?, ?, 'todo', NULL, 0, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.projectId,
        seq,
        input.title,
        input.spec ?? '',
        input.agentId ?? null,
        machineId,
        input.route ? json(input.route) : null,
        owner.id,
        input.createdBy ?? 'human',
        input.origin ?? 'ui',
        now(),
        now(),
        input.raceGroup ?? null,
        input.raceLabel ?? null,
        input.repoId ?? this.listProjectRepos(input.projectId).find((item) => item.isPrimary)?.id ?? null,
        input.parentId ?? null,
        input.repoIds?.length ? json(input.repoIds) : null,
        input.topicId ?? null,
      ],
    );
    if (input.tagIds?.length) this.setTaskTags(id, input.tagIds);
    return this.getTask(id)!;
  }

  // ---------- team secrets ----------

  teamSecrets(): { key: string; cipher: string; note: string | null; updatedAt: number }[] {
    return this.db.all<Row>('SELECT * FROM team_secrets ORDER BY key').map((row) => ({
      key: String(row.key),
      cipher: String(row.cipher),
      note: (row.note as string | null) ?? null,
      updatedAt: Number(row.updated_at),
    }));
  }

  saveTeamSecret(key: string, cipher: string, note?: string | null): void {
    this.db.run('INSERT INTO team_secrets (key, cipher, note, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET cipher = excluded.cipher, note = excluded.note, updated_at = excluded.updated_at', [
      key, cipher, note ?? null, now(),
    ]);
  }

  deleteTeamSecret(key: string): void {
    this.db.run('DELETE FROM team_secrets WHERE key = ?', [key]);
  }

  // ---------- daemon workers ----------  // ---------- daemon workers ----------

  daemonWorkers(): { id: string; name: string; hostname: string; runtimes: Record<string, string>; concurrency: number; status: string; lastSeen: number; createdAt: number }[] {
    return this.db.all<Row>('SELECT * FROM daemon_workers ORDER BY last_seen DESC').map((row) => ({
      id: String(row.id),
      name: String(row.name),
      hostname: String(row.hostname),
      runtimes: parseJson<Record<string, string>>(row.runtimes, {}),
      concurrency: Number(row.concurrency ?? 1),
      status: String(row.status ?? 'online'),
      lastSeen: Number(row.last_seen),
      createdAt: Number(row.created_at),
    }));
  }

  upsertDaemonWorker(input: { name: string; hostname: string; runtimes?: Record<string, string>; concurrency?: number }): void {
    const existing = this.db.all<Row>('SELECT id FROM daemon_workers WHERE hostname = ?', [input.hostname])[0];
    if (existing) {
      this.db.run('UPDATE daemon_workers SET name = ?, runtimes = ?, concurrency = ?, status = ?, last_seen = ? WHERE id = ?', [
        input.name, json(input.runtimes ?? {}), input.concurrency ?? 1, 'online', now(), String(existing.id),
      ]);
      return;
    }
    this.db.run('INSERT INTO daemon_workers (id, name, hostname, runtimes, concurrency, status, last_seen, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      `daemon_${nanoid(10)}`, input.name, input.hostname, json(input.runtimes ?? {}), input.concurrency ?? 1, 'online', now(), now(),
    ]);
  }

  deleteDaemonWorker(id: string): void {
    this.db.run('DELETE FROM daemon_workers WHERE id = ?', [id]);
  }

  // ---------- oauth connections ----------  // ---------- oauth connections ----------

  oauthConnections(): { id: string; provider: string; account: string | null; accessCipher: string; refreshCipher: string | null; expiresAt: number | null; scopes: string | null; createdAt: number; updatedAt: number }[] {
    return this.db.all<Row>('SELECT * FROM oauth_connections ORDER BY updated_at DESC').map((row) => ({
      id: String(row.id),
      provider: String(row.provider),
      account: (row.account as string | null) ?? null,
      accessCipher: String(row.access_cipher),
      refreshCipher: (row.refresh_cipher as string | null) ?? null,
      expiresAt: row.expires_at == null ? null : Number(row.expires_at),
      scopes: (row.scopes as string | null) ?? null,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }));
  }

  getOAuthConnection(provider: string) {
    return this.oauthConnections().find((item) => item.provider === provider) ?? null;
  }

  saveOAuthConnection(input: { provider: string; account?: string | null; accessCipher: string; refreshCipher?: string | null; expiresAt?: number | null; scopes?: string | null }): void {
    this.db.run('DELETE FROM oauth_connections WHERE provider = ?', [input.provider]);
    this.db.run('INSERT INTO oauth_connections (id, provider, account, access_cipher, refresh_cipher, expires_at, scopes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      `oauth_${nanoid(10)}`,
      input.provider,
      input.account ?? null,
      input.accessCipher,
      input.refreshCipher ?? null,
      input.expiresAt ?? null,
      input.scopes ?? null,
      now(),
      now(),
    ]);
  }

  deleteOAuthConnection(provider: string): void {
    this.db.run('DELETE FROM oauth_connections WHERE provider = ?', [provider]);
  }

  // ---------- team drive ----------  // ---------- team drive ----------

  driveItems(parentId: string | null, trashed = false): { id: string; parentId: string | null; name: string; kind: 'file' | 'folder'; mime: string | null; size: number; storagePath: string | null; trashed: boolean; createdAt: number; updatedAt: number }[] {
    const rows = trashed
      ? this.db.all<Row>('SELECT * FROM drive_items WHERE trashed = 1 ORDER BY updated_at DESC')
      : this.db.all<Row>('SELECT * FROM drive_items WHERE trashed = 0 AND parent_id IS ? ORDER BY kind DESC, name ASC', [parentId]);
    return rows.map((row) => ({
      id: String(row.id),
      parentId: (row.parent_id as string | null) ?? null,
      name: String(row.name),
      kind: String(row.kind) as 'file' | 'folder',
      mime: (row.mime as string | null) ?? null,
      size: Number(row.size ?? 0),
      storagePath: (row.storage_path as string | null) ?? null,
      trashed: Boolean(row.trashed),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }));
  }

  getDriveItem(id: string) {
    return this.driveItems(null, true).find((item) => item.id === id) ?? this.db.all<Row>('SELECT * FROM drive_items WHERE id = ?', [id]).map((row) => ({
      id: String(row.id),
      parentId: (row.parent_id as string | null) ?? null,
      name: String(row.name),
      kind: String(row.kind) as 'file' | 'folder',
      mime: (row.mime as string | null) ?? null,
      size: Number(row.size ?? 0),
      storagePath: (row.storage_path as string | null) ?? null,
      trashed: Boolean(row.trashed),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }))[0] ?? null;
  }

  createDriveItem(input: { parentId: string | null; name: string; kind: 'file' | 'folder'; mime?: string | null; size?: number; storagePath?: string | null }): string {
    const id = `drive_${nanoid(10)}`;
    const nowTs = now();
    this.db.run('INSERT INTO drive_items (id, parent_id, name, kind, mime, size, storage_path, trashed, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)', [
      id, input.parentId, input.name, input.kind, input.mime ?? null, input.size ?? 0, input.storagePath ?? null, nowTs, nowTs,
    ]);
    return id;
  }

  setDriveItemStorage(id: string, storagePath: string): void {
    this.db.run('UPDATE drive_items SET storage_path = ?, updated_at = ? WHERE id = ?', [storagePath, now(), id]);
  }

  renameDriveItem(id: string, name: string): void {
    this.db.run('UPDATE drive_items SET name = ?, updated_at = ? WHERE id = ?', [name, now(), id]);
  }

  trashDriveItem(id: string, trashed: boolean): void {
    this.db.run('UPDATE drive_items SET trashed = ?, updated_at = ? WHERE id = ?', [trashed ? 1 : 0, now(), id]);
  }

  deleteDriveItem(id: string): void {
    this.db.run('DELETE FROM drive_items WHERE id = ?', [id]);
  }

  driveItemChildren(id: string): { id: string; storagePath: string | null }[] {
    return this.db.all<Row>('SELECT id, storage_path FROM drive_items WHERE parent_id = ?', [id]).map((row) => ({ id: String(row.id), storagePath: (row.storage_path as string | null) ?? null }));
  }

  // ---------- remote servers ----------  // ---------- remote servers ----------

  remoteServers(): { id: string; name: string; url: string; tokenCipher: string | null; createdAt: number }[] {
    return this.db.all<Row>('SELECT * FROM remote_servers ORDER BY created_at ASC').map((row) => ({
      id: String(row.id),
      name: String(row.name),
      url: String(row.url),
      tokenCipher: (row.token_cipher as string | null) ?? null,
      createdAt: Number(row.created_at),
    }));
  }

  createRemoteServer(input: { name: string; url: string; tokenCipher: string | null }): { id: string; name: string; url: string; tokenCipher: string | null; createdAt: number } {
    const id = `remote_${nanoid(10)}`;
    this.db.run('INSERT INTO remote_servers (id, name, url, token_cipher, created_at) VALUES (?, ?, ?, ?, ?)', [id, input.name, input.url, input.tokenCipher, now()]);
    return this.remoteServers().find((item) => item.id === id)!;
  }

  updateRemoteServer(id: string, patch: { name?: string; url?: string; tokenCipher?: string | null }): { id: string; name: string; url: string; tokenCipher: string | null; createdAt: number } {
    const current = this.remoteServers().find((item) => item.id === id);
    if (!current) throw new Error('远程实例不存在');
    this.db.run('UPDATE remote_servers SET name = ?, url = ?, token_cipher = ? WHERE id = ?', [
      patch.name ?? current.name,
      patch.url ?? current.url,
      patch.tokenCipher === undefined ? current.tokenCipher : patch.tokenCipher,
      id,
    ]);
    return this.remoteServers().find((item) => item.id === id)!;
  }

  deleteRemoteServer(id: string): void {
    this.db.run('DELETE FROM remote_servers WHERE id = ?', [id]);
  }

  // ---------- skills & memory ----------

  listSkills(filter: { scope?: string; projectId?: string; agentId?: string } = {}): Skill[] {
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (filter.scope) {
      clauses.push('scope = ?');
      params.push(filter.scope);
    }
    if (filter.projectId) {
      clauses.push('project_id = ?');
      params.push(filter.projectId);
    }
    if (filter.agentId) {
      clauses.push('agent_id = ?');
      params.push(filter.agentId);
    }
    const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
    return this.db.all<Row>(`SELECT * FROM skills${where} ORDER BY updated_at DESC`, params).map(mapSkill);
  }

  createSkill(input: { name: string; description?: string; content: string; scope?: 'team' | 'project' | 'agent'; projectId?: string | null; agentId?: string | null; source?: string | null }): Skill {
    const id = `skill_${nanoid(10)}`;
    const nowTs = now();
    this.db.run(
      'INSERT INTO skills (id, scope, project_id, agent_id, name, description, content, version, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)',
      [id, input.scope ?? 'team', input.projectId ?? null, input.agentId ?? null, input.name, input.description ?? '', input.content, input.source ?? null, nowTs, nowTs],
    );
    this.db.run('INSERT INTO skill_versions (id, skill_id, version, content, created_at) VALUES (?, ?, 1, ?, ?)', [`skv_${nanoid(10)}`, id, input.content, nowTs]);
    return this.getSkill(id)!;
  }

  getSkill(id: string): Skill | null {
    const row = this.db.get<Row>('SELECT * FROM skills WHERE id = ?', [id]);
    return row ? mapSkill(row) : null;
  }

  updateSkill(id: string, patch: { name?: string; description?: string; content?: string }): Skill {
    const current = this.getSkill(id);
    if (!current) throw new Error('技能不存在');
    const content = patch.content ?? current.content;
    const changed = content !== current.content;
    const version = changed ? current.version + 1 : current.version;
    this.db.run('UPDATE skills SET name = ?, description = ?, content = ?, version = ?, updated_at = ? WHERE id = ?', [
      patch.name ?? current.name,
      patch.description ?? current.description,
      content,
      version,
      now(),
      id,
    ]);
    if (changed) {
      this.db.run('INSERT INTO skill_versions (id, skill_id, version, content, created_at) VALUES (?, ?, ?, ?, ?)', [`skv_${nanoid(10)}`, id, version, content, now()]);
    }
    return this.getSkill(id)!;
  }

  deleteSkill(id: string): void {
    this.db.run('DELETE FROM skills WHERE id = ?', [id]);
    this.db.run('DELETE FROM skill_versions WHERE skill_id = ?', [id]);
  }

  skillVersions(skillId: string): SkillVersion[] {
    return this.db.all<Row>('SELECT * FROM skill_versions WHERE skill_id = ? ORDER BY version DESC', [skillId]).map((row) => ({
      id: String(row.id),
      skillId: String(row.skill_id),
      version: Number(row.version),
      content: String(row.content),
      createdAt: Number(row.created_at),
    }));
  }

  rollbackSkill(skillId: string, version: number): Skill {
    const target = this.skillVersions(skillId).find((item) => item.version === version);
    if (!target) throw new Error('技能版本不存在');
    const current = this.getSkill(skillId);
    if (!current) throw new Error('技能不存在');
    const nextVersion = current.version + 1;
    this.db.run('UPDATE skills SET content = ?, version = ?, updated_at = ? WHERE id = ?', [target.content, nextVersion, now(), skillId]);
    this.db.run('INSERT INTO skill_versions (id, skill_id, version, content, created_at) VALUES (?, ?, ?, ?, ?)', [`skv_${nanoid(10)}`, skillId, nextVersion, target.content, now()]);
    return this.getSkill(skillId)!;
  }

  agentMemory(agentId: string): AgentMemory {
    const row = this.db.get<Row>('SELECT * FROM agent_memory WHERE agent_id = ?', [agentId]);
    return { agentId, content: row ? String(row.content) : '', updatedAt: row ? Number(row.updated_at) : 0 };
  }

  saveAgentMemory(agentId: string, content: string): AgentMemory {
    this.db.run('INSERT INTO agent_memory (agent_id, content, updated_at) VALUES (?, ?, ?) ON CONFLICT(agent_id) DO UPDATE SET content = ?, updated_at = ?', [agentId, content, now(), content, now()]);
    return this.agentMemory(agentId);
  }

  // ---------- knowledge base ----------

  listKnowledge(filter: { scope?: string; projectId?: string } = {}): KnowledgeEntry[] {
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (filter.scope) {
      where.push('scope = ?');
      params.push(filter.scope);
    }
    if (filter.projectId) {
      where.push('(scope = ? OR project_id = ?)');
      params.push('team', filter.projectId);
    }
    const sql = `SELECT * FROM knowledge_entries${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC`;
    return this.db.all<Row>(sql, params).map(mapKnowledge);
  }

  createKnowledge(input: { title: string; content: string; scope?: 'team' | 'project'; projectId?: string | null; tags?: string[] }): KnowledgeEntry {
    const id = `knwl_${nanoid(10)}`;
    const nowTs = now();
    this.db.run('INSERT INTO knowledge_entries (id, scope, project_id, title, content, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      id,
      input.scope ?? 'team',
      input.projectId ?? null,
      input.title,
      input.content,
      JSON.stringify(input.tags ?? []),
      nowTs,
      nowTs,
    ]);
    return this.getKnowledge(id)!;
  }

  getKnowledge(id: string): KnowledgeEntry | null {
    const row = this.db.get<Row>('SELECT * FROM knowledge_entries WHERE id = ?', [id]);
    return row ? mapKnowledge(row) : null;
  }

  updateKnowledge(id: string, patch: { title?: string; content?: string; tags?: string[] }): KnowledgeEntry {
    const current = this.getKnowledge(id);
    if (!current) throw new Error('知识库条目不存在');
    this.db.run('UPDATE knowledge_entries SET title = ?, content = ?, tags = ?, updated_at = ? WHERE id = ?', [
      patch.title ?? current.title,
      patch.content ?? current.content,
      JSON.stringify(patch.tags ?? current.tags),
      now(),
      id,
    ]);
    return this.getKnowledge(id)!;
  }

  deleteKnowledge(id: string): void {
    this.db.run('DELETE FROM knowledge_entries WHERE id = ?', [id]);
  }

  // ---------- schedules ----------

  listSchedules(): Schedule[] {
    return this.db.all<Row>('SELECT * FROM task_automations ORDER BY created_at DESC').map(mapSchedule);
  }

  createSchedule(input: { projectId: string; title: string; spec?: string; agentId?: string | null; mode?: 'plan' | 'run'; intervalMinutes?: number; dailyTime?: string | null }): Schedule {
    const id = `sch_${nanoid(10)}`;
    const interval = Math.max(1, Math.round(input.intervalMinutes ?? 1440));
    const nowTs = now();
    const nextRunAt = input.dailyTime ? nextDailyRun(input.dailyTime) : nowTs + interval * 60_000;
    this.db.run(
      'INSERT INTO task_automations (id, project_id, title, spec, agent_id, mode, interval_minutes, daily_time, enabled, last_run_at, next_run_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)',
      [id, input.projectId, input.title, input.spec ?? '', input.agentId ?? null, input.mode ?? 'plan', interval, input.dailyTime ?? null, nextRunAt, nowTs],
    );
    return this.listSchedules().find((item) => item.id === id)!;
  }

  updateSchedule(id: string, patch: Partial<Pick<Schedule, 'title' | 'spec' | 'agentId' | 'mode' | 'intervalMinutes' | 'dailyTime' | 'enabled'>>): Schedule {
    const current = this.listSchedules().find((item) => item.id === id);
    if (!current) throw new Error('自动化任务不存在');
    const interval = patch.intervalMinutes === undefined ? current.intervalMinutes : Math.max(1, Math.round(patch.intervalMinutes));
    const dailyTime = patch.dailyTime === undefined ? current.dailyTime : patch.dailyTime;
    const nextRunAt = dailyTime
      ? nextDailyRun(dailyTime)
      : patch.intervalMinutes === undefined && patch.dailyTime === undefined
        ? current.nextRunAt
        : now() + interval * 60_000;
    this.db.run('UPDATE task_automations SET title = ?, spec = ?, agent_id = ?, mode = ?, interval_minutes = ?, daily_time = ?, enabled = ?, next_run_at = ? WHERE id = ?', [
      patch.title ?? current.title,
      patch.spec ?? current.spec,
      patch.agentId === undefined ? current.agentId : patch.agentId,
      patch.mode ?? current.mode,
      interval,
      dailyTime ?? null,
      (patch.enabled ?? current.enabled) ? 1 : 0,
      nextRunAt,
      id,
    ]);
    return this.listSchedules().find((item) => item.id === id)!;
  }

  deleteSchedule(id: string): void {
    this.db.run('DELETE FROM task_automations WHERE id = ?', [id]);
  }

  dueSchedules(at: number, force = false): Schedule[] {
    return this.db
      .all<Row>(force ? 'SELECT * FROM task_automations WHERE enabled = 1 ORDER BY next_run_at ASC' : 'SELECT * FROM task_automations WHERE enabled = 1 AND next_run_at <= ? ORDER BY next_run_at ASC', force ? [] : [at])
      .map(mapSchedule);
  }

  markScheduleRun(id: string, lastRunAt: number): Schedule {
    const current = this.listSchedules().find((item) => item.id === id);
    if (!current) throw new Error('自动化任务不存在');
    this.db.run('UPDATE task_automations SET last_run_at = ?, next_run_at = ? WHERE id = ?', [lastRunAt, current.dailyTime ? nextDailyRun(current.dailyTime, lastRunAt + 1000) : lastRunAt + current.intervalMinutes * 60_000, id]);
    return this.listSchedules().find((item) => item.id === id)!;
  }

  // ---------- project repos ----------

  listProjectRepos(projectId: string): ProjectRepo[] {
    return this.db
      .all<Row>('SELECT * FROM project_repos WHERE project_id = ? ORDER BY is_primary DESC, created_at ASC', [projectId])
      .map(mapProjectRepo);
  }

  createProjectRepo(input: { projectId: string; name: string; machineId: string; repoPath: string; remoteUrl?: string | null; baseBranch?: string; isPrimary?: boolean }): ProjectRepo {
    const id = input.isPrimary ? `repo_${input.projectId}` : `repo_${nanoid(10)}`;
    this.db.run(
      'INSERT INTO project_repos (id, project_id, name, machine_id, repo_path, remote_url, base_branch, is_primary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, input.projectId, input.name, input.machineId, input.repoPath, input.remoteUrl ?? null, input.baseBranch ?? 'main', input.isPrimary ? 1 : 0, now()],
    );
    return this.listProjectRepos(input.projectId).find((item) => item.id === id)!;
  }

  updateProjectRepo(id: string, patch: Partial<Pick<ProjectRepo, 'name' | 'repoPath' | 'remoteUrl' | 'baseBranch'>>): ProjectRepo {
    const row = this.db.get<Row>('SELECT * FROM project_repos WHERE id = ?', [id]);
    if (!row) throw new Error('仓库不存在');
    const current = mapProjectRepo(row);
    this.db.run('UPDATE project_repos SET name = ?, repo_path = ?, remote_url = ?, base_branch = ? WHERE id = ?', [
      patch.name ?? current.name,
      patch.repoPath ?? current.repoPath,
      patch.remoteUrl === undefined ? current.remoteUrl : patch.remoteUrl,
      patch.baseBranch ?? current.baseBranch,
      id,
    ]);
    return this.listProjectRepos(current.projectId).find((item) => item.id === id)!;
  }

  deleteProjectRepo(id: string): void {
    const row = this.db.get<Row>('SELECT * FROM project_repos WHERE id = ?', [id]);
    if (!row) return;
    if (Number(row.is_primary) === 1) throw new Error('主仓库不能删除');
    this.db.run('DELETE FROM project_repos WHERE id = ?', [id]);
  }

  updateTask(id: string, patch: Partial<Pick<Task, 'title' | 'spec' | 'phase' | 'gate' | 'reviewing' | 'agentId' | 'machineId' | 'route' | 'tokens' | 'gateSince' | 'archivedAt' | 'raceGroup' | 'raceLabel'>> & { lastError?: string | null; tagIds?: string[] }): Task {
    const current = this.getTask(id);
    if (!current) throw new Error('任务不存在');
    this.db.run(
      `UPDATE tasks SET title = ?, spec = ?, phase = ?, gate = ?, reviewing = ?, agent_id = ?, machine_id = ?, route = ?, tokens = ?, last_error = ?, updated_at = ?, gate_since = ?, archived_at = ?, race_group = ?, race_label = ? WHERE id = ?`,
      [
        patch.title ?? current.title,
        patch.spec ?? current.spec,
        patch.phase ?? current.phase,
        patch.gate === undefined ? current.gate : patch.gate,
        (patch.reviewing ?? current.reviewing) ? 1 : 0,
        patch.agentId === undefined ? current.agentId : patch.agentId,
        patch.machineId === undefined ? current.machineId : patch.machineId,
        patch.route === undefined ? (current.route ? json(current.route) : null) : patch.route ? json(patch.route) : null,
        patch.tokens ?? current.tokens,
        patch.lastError === undefined ? null : patch.lastError,
        now(),
        patch.gateSince === undefined ? current.gateSince : patch.gateSince,
        patch.archivedAt === undefined ? current.archivedAt : patch.archivedAt,
        patch.raceGroup === undefined ? current.raceGroup ?? null : patch.raceGroup,
        patch.raceLabel === undefined ? current.raceLabel ?? null : patch.raceLabel,
        id,
      ],
    );
    if (patch.tagIds) this.setTaskTags(id, patch.tagIds);
    return this.getTask(id)!;
  }

  deleteTask(id: string): void {
    this.db.run('DELETE FROM tasks WHERE id = ?', [id]);
    this.db.run('DELETE FROM task_tags WHERE task_id = ?', [id]);
    this.db.run('DELETE FROM messages WHERE task_id = ?', [id]);
    this.db.run('DELETE FROM artifacts WHERE task_id = ?', [id]);
    this.db.run('DELETE FROM runs WHERE task_id = ?', [id]);
    this.db.run('DELETE FROM notifications WHERE task_id = ?', [id]);
  }

  setTaskTags(taskId: string, tagIds: string[]): void {
    this.db.run('DELETE FROM task_tags WHERE task_id = ?', [taskId]);
    for (const tagId of tagIds) {
      this.db.run('INSERT INTO task_tags (task_id, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [taskId, tagId]);
    }
  }

  findTaskByOrigin(origin: string): Task | null {
    const row = this.db.get<Row>('SELECT * FROM tasks WHERE origin = ? LIMIT 1', [origin]);
    return row ? this.mapTask(row) : null;
  }

  childrenOf(taskId: string): Task[] {
    return this.db.all<Row>('SELECT * FROM tasks WHERE parent_id = ? ORDER BY created_at ASC', [taskId]).map((row) => this.mapTask(row));
  }

  private mapTask(row: Row): Task {
    const tags = this.db.all<Row>(
      'SELECT t.* FROM tags t JOIN task_tags tt ON tt.tag_id = t.id WHERE tt.task_id = ? ORDER BY t.name',
      [String(row.id)],
    );
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      seq: Number(row.seq),
      title: String(row.title),
      spec: String(row.spec ?? ''),
      phase: String(row.phase) as Phase,
      gate: (row.gate as Task['gate']) ?? null,
      reviewing: Boolean(row.reviewing),
      agentId: (row.agent_id as string | null) ?? null,
      machineId: (row.machine_id as string | null) ?? null,
      route: parseJson<Route | null>(row.route, null),
      ownerId: String(row.owner_id),
      createdBy: String(row.created_by) as Task['createdBy'],
      origin: String(row.origin ?? 'ui'),
      tokens: Number(row.tokens ?? 0),
      tags: tags.map((tag) => ({
        id: String(tag.id),
        projectId: String(tag.project_id),
        name: String(tag.name),
        color: String(tag.color),
      })),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      gateSince: row.gate_since == null ? null : Number(row.gate_since),
      archivedAt: row.archived_at == null ? null : Number(row.archived_at),
      raceGroup: (row.race_group as string | null) ?? null,
      raceLabel: (row.race_label as string | null) ?? null,
      repoId: (row.repo_id as string | null) ?? null,
      parentId: (row.parent_id as string | null) ?? null,
      repoIds: parseJson<string[] | null>(row.repo_ids as string | null, null),
      topicId: (row.topic_id as string | null) ?? null,
    };
  }

  // ---------- runs ----------

  createRun(input: { taskId: string; kind: RunKind; executor: Run['executor']; runtime: Run['runtime']; model: string | null; machineId: string; branch?: string | null; worktree?: string | null; repos?: RunRepo[] | null }): Run {
    const id = `run_${nanoid(10)}`;
    this.db.run(
      `INSERT INTO runs (id, task_id, kind, status, executor, runtime, model, machine_id, branch, worktree, base_sha, head_sha, error, usage, started_at, ended_at, repos)
       VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, NULL, ?)`,
      [id, input.taskId, input.kind, input.executor, input.runtime, input.model, input.machineId, input.branch ?? null, input.worktree ?? null, now(), input.repos?.length ? json(input.repos) : null],
    );
    return this.getRun(id)!;
  }

  updateRun(id: string, patch: Partial<Pick<Run, 'status' | 'branch' | 'worktree' | 'baseSha' | 'headSha' | 'error' | 'usage' | 'endedAt'>> & { repos?: RunRepo[] | null }): Run {
    const current = this.getRun(id);
    if (!current) throw new Error('运行不存在');
    this.db.run(
      'UPDATE runs SET status = ?, branch = ?, worktree = ?, base_sha = ?, head_sha = ?, error = ?, usage = ?, ended_at = ?, repos = ? WHERE id = ?',
      [
        patch.status ?? current.status,
        patch.branch === undefined ? current.branch : patch.branch,
        patch.worktree === undefined ? current.worktree : patch.worktree,
        patch.baseSha === undefined ? current.baseSha : patch.baseSha,
        patch.headSha === undefined ? current.headSha : patch.headSha,
        patch.error === undefined ? current.error : patch.error,
        patch.usage === undefined ? (current.usage ? json(current.usage) : null) : patch.usage ? json(patch.usage) : null,
        patch.endedAt === undefined ? current.endedAt : patch.endedAt,
        patch.repos === undefined ? (current.repos?.length ? json(current.repos) : null) : patch.repos?.length ? json(patch.repos) : null,
        id,
      ],
    );
    return this.getRun(id)!;
  }

  getRun(id: string): Run | null {
    const row = this.db.get<Row>('SELECT * FROM runs WHERE id = ?', [id]);
    return row ? mapRun(row) : null;
  }

  listRuns(taskId: string): Run[] {
    return this.db.all<Row>('SELECT * FROM runs WHERE task_id = ? ORDER BY started_at DESC', [taskId]).map(mapRun);
  }

  recentRuns(limit = 200): (Run & { taskTitle: string; taskSeq: number; projectName: string })[] {
    return this.db.all<Row>(
      `SELECT runs.*, tasks.title AS task_title, tasks.seq AS task_seq, projects.name AS project_name
       FROM runs JOIN tasks ON tasks.id = runs.task_id JOIN projects ON projects.id = tasks.project_id
       ORDER BY runs.started_at DESC LIMIT ?`,
      [limit],
    ).map((row) => ({ ...mapRun(row), taskTitle: String(row.task_title), taskSeq: Number(row.task_seq), projectName: String(row.project_name) }));
  }

  latestRun(taskId: string, kind?: RunKind): Run | null {
    const row = kind
      ? this.db.get<Row>('SELECT * FROM runs WHERE task_id = ? AND kind = ? ORDER BY started_at DESC LIMIT 1', [taskId, kind])
      : this.db.get<Row>('SELECT * FROM runs WHERE task_id = ? ORDER BY started_at DESC LIMIT 1', [taskId]);
    return row ? mapRun(row) : null;
  }

  // ---------- artifacts ----------

  addArtifact(input: { taskId: string; runId: string; kind: Artifact['kind']; version?: number; title?: string | null; content: string; meta?: ChangesMeta | Record<string, unknown> | null }): Artifact {
    const version =
      input.version ??
      Number(
        this.db.scalar<number>('SELECT COALESCE(MAX(version), 0) FROM artifacts WHERE task_id = ? AND kind = ?', [
          input.taskId,
          input.kind,
        ]) ?? 0,
      ) + 1;
    const id = `art_${nanoid(10)}`;
    this.db.run(
      'INSERT INTO artifacts (id, task_id, run_id, kind, version, title, content, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, input.taskId, input.runId, input.kind, version, input.title ?? null, input.content, input.meta ? json(input.meta) : null, now()],
    );
    return this.getArtifact(id)!;
  }

  getArtifact(id: string): Artifact | null {
    const row = this.db.get<Row>('SELECT * FROM artifacts WHERE id = ?', [id]);
    return row ? mapArtifact(row) : null;
  }

  listArtifacts(taskId: string, kind: Artifact['kind']): Artifact[] {
    return this.db
      .all<Row>('SELECT * FROM artifacts WHERE task_id = ? AND kind = ? ORDER BY version DESC', [taskId, kind])
      .map(mapArtifact);
  }

  latestArtifact(taskId: string, kind: Artifact['kind']): Artifact | null {
    return this.listArtifacts(taskId, kind)[0] ?? null;
  }

  // ---------- messages ----------

  addMessage(input: { scope: Message['scope']; topicId?: string | null; taskId?: string | null; runId?: string | null; role: Message['role']; kind?: Message['kind']; content: string; meta?: Record<string, unknown> | null }): Message {
    const id = `msg_${nanoid(10)}`;
    const createdAt = now();
    this.db.run(
      'INSERT INTO messages (id, scope, topic_id, task_id, run_id, role, kind, content, meta, created_at, hidden) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)',
      [
        id,
        input.scope,
        input.topicId ?? null,
        input.taskId ?? null,
        input.runId ?? null,
        input.role,
        input.kind ?? 'text',
        input.content,
        input.meta ? json(input.meta) : null,
        createdAt,
      ],
    );
    return { id, scope: input.scope, topicId: input.topicId ?? null, taskId: input.taskId ?? null, runId: input.runId ?? null, role: input.role, kind: input.kind ?? 'text', content: input.content, meta: input.meta ?? null, hidden: false, createdAt };
  }

  listMessages(query: { topicId?: string; taskId?: string; limit?: number; includeHidden?: boolean }): Message[] {
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (query.topicId) {
      clauses.push('topic_id = ?');
      params.push(query.topicId);
    }
    if (query.taskId) {
      clauses.push('task_id = ?');
      params.push(query.taskId);
    }
    if (!query.includeHidden) clauses.push('hidden = 0');
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = query.limit ?? 500;
    const rows = this.db.all<Row>(`SELECT * FROM messages ${where} ORDER BY created_at DESC LIMIT ?`, [...params, limit]);
    return rows.reverse().map((row) => ({
      id: String(row.id),
      scope: String(row.scope) as Message['scope'],
      topicId: (row.topic_id as string | null) ?? null,
      taskId: (row.task_id as string | null) ?? null,
      runId: (row.run_id as string | null) ?? null,
      role: String(row.role) as Message['role'],
      kind: String(row.kind) as Message['kind'],
      content: String(row.content),
      meta: parseJson<Record<string, unknown> | null>(row.meta, null),
      hidden: Boolean(row.hidden),
      createdAt: Number(row.created_at),
    }));
  }

  hideTopicMessages(topicId: string, ids: string[]): void {
    for (const id of ids) this.db.run('UPDATE messages SET hidden = 1 WHERE id = ?', [id]);
  }

  // ---------- topics ----------

  listTopics(includeArchived = false): Topic[] {
    const rows = this.db.all<Row>(
      `SELECT * FROM topics ${includeArchived ? '' : "WHERE status = 'active'"} ORDER BY pinned DESC, last_active_at DESC`,
    );
    return rows.map((row) => ({
      id: String(row.id),
      title: String(row.title),
      brief: parseJson<TopicBrief | null>(row.brief, null),
      status: String(row.status) as Topic['status'],
      pinned: Boolean(row.pinned),
      autopilot: Boolean(row.autopilot),
      createdAt: Number(row.created_at),
      lastActiveAt: Number(row.last_active_at),
      unread: 0,
    }));
  }

  getTopic(id: string): Topic | null {
    return this.listTopics(true).find((topic) => topic.id === id) ?? null;
  }

  createTopic(title: string): Topic {
    const id = `topic_${nanoid(10)}`;
    this.db.run('INSERT INTO topics (id, title, brief, status, pinned, created_at, last_active_at) VALUES (?, ?, NULL, ?, 0, ?, ?)', [
      id,
      title,
      'active',
      now(),
      now(),
    ]);
    return this.getTopic(id)!;
  }

  updateTopic(id: string, patch: { title?: string; brief?: TopicBrief | null; status?: Topic['status']; pinned?: boolean; autopilot?: boolean }): Topic {
    const current = this.getTopic(id);
    if (!current) throw new Error('话题不存在');
    this.db.run('UPDATE topics SET title = ?, brief = ?, status = ?, pinned = ?, autopilot = ?, last_active_at = ? WHERE id = ?', [
      patch.title ?? current.title,
      patch.brief === undefined ? (current.brief ? json(current.brief) : null) : patch.brief ? json(patch.brief) : null,
      patch.status ?? current.status,
      (patch.pinned ?? current.pinned) ? 1 : 0,
      (patch.autopilot ?? current.autopilot) ? 1 : 0,
      now(),
      id,
    ]);
    return this.getTopic(id)!;
  }

  touchTopic(id: string): void {
    this.db.run('UPDATE topics SET last_active_at = ? WHERE id = ?', [now(), id]);
  }

  // ---------- notifications ----------

  addNotification(input: { kind: Notification['kind']; title: string; body?: string; taskId?: string | null }): Notification {
    const id = `ntf_${nanoid(10)}`;
    const createdAt = now();
    this.db.run('INSERT INTO notifications (id, kind, title, body, task_id, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)', [
      id,
      input.kind,
      input.title,
      input.body ?? '',
      input.taskId ?? null,
      createdAt,
    ]);
    return { id, kind: input.kind, title: input.title, body: input.body ?? '', taskId: input.taskId ?? null, read: false, createdAt };
  }

  listNotifications(limit = 100): Notification[] {
    return this.db.all<Row>('SELECT * FROM notifications ORDER BY created_at DESC LIMIT ?', [limit]).map((row) => ({
      id: String(row.id),
      kind: String(row.kind) as Notification['kind'],
      title: String(row.title),
      body: String(row.body ?? ''),
      taskId: (row.task_id as string | null) ?? null,
      read: Boolean(row.read),
      createdAt: Number(row.created_at),
    }));
  }

  markNotificationRead(id: string): void {
    this.db.run('UPDATE notifications SET read = 1 WHERE id = ?', [id]);
  }

  markAllNotificationsRead(): void {
    this.db.run('UPDATE notifications SET read = 1 WHERE read = 0');
  }

  // ---------- events ----------

  appendEvent(event: { runId?: string | null; taskId?: string | null; seq: number; type: string; payload: unknown }): number {
    this.db.run('INSERT INTO events (run_id, task_id, seq, type, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
      event.runId ?? null,
      event.taskId ?? null,
      event.seq,
      event.type,
      json(event.payload),
      now(),
    ]);
    const id = this.db.scalar<number>('SELECT last_insert_rowid() AS id');
    return Number(id ?? 0);
  }

  listEvents(runId: string, afterSeq = 0): { seq: number; type: string; payload: unknown; createdAt: number }[] {
    return this.db
      .all<Row>('SELECT * FROM events WHERE run_id = ? AND seq > ? ORDER BY seq', [runId, afterSeq])
      .map((row) => ({ seq: Number(row.seq), type: String(row.type), payload: parseJson(row.payload, {}), createdAt: Number(row.created_at) }));
  }

  listEventsSince(lastId: number, limit = 400): { id: number; type: string; runId: string | null; taskId: string | null; payload: unknown; createdAt: number }[] {
    return this.db
      .all<Row>('SELECT * FROM events WHERE id > ? ORDER BY id LIMIT ?', [lastId, limit])
      .map((row) => ({
        id: Number(row.id),
        type: String(row.type),
        runId: (row.run_id as string | null) ?? null,
        taskId: (row.task_id as string | null) ?? null,
        payload: parseJson(row.payload, {}),
        createdAt: Number(row.created_at),
      }));
  }

  latestEventId(): number {
    return Number(this.db.scalar<number>('SELECT COALESCE(MAX(id), 0) AS id FROM events') ?? 0);
  }

  // ---------- route stats ----------

  recordRouteStat(input: { tier: string; executor: string; success: boolean; durationMs: number; tokens: number }): void {
    this.db.run('INSERT INTO route_stats (id, tier, executor, success, duration_ms, tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      `rs_${nanoid(8)}`,
      input.tier,
      input.executor,
      input.success ? 1 : 0,
      input.durationMs,
      input.tokens,
      now(),
    ]);
  }

  routeStats(): { tier: string; attempts: number; failures: number }[] {
    return this.db
      .all<Row>('SELECT tier, COUNT(*) AS attempts, SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END) AS failures FROM route_stats GROUP BY tier')
      .map((row) => ({ tier: String(row.tier), attempts: Number(row.attempts), failures: Number(row.failures ?? 0) }));
  }

  // ---------- derived counts ----------

  counts(): { waitingOnYou: number; running: number; failed: number; inboxUnread: number; backlog: number; inProgress: number; inConfirm: number; done: number } {
    const counts = this.db.all<{ phase: string; n: number }>('SELECT phase, COUNT(*) AS n FROM tasks GROUP BY phase');
    const byPhase = new Map(counts.map((row) => [row.phase, Number(row.n)]));
    const backlog = byPhase.get('todo') ?? 0;
    const inProgress = (byPhase.get('queued') ?? 0) + (byPhase.get('planning') ?? 0) + (byPhase.get('building') ?? 0);
    const inConfirm = (byPhase.get('confirm') ?? 0) + (byPhase.get('review') ?? 0) + (byPhase.get('failed') ?? 0);
    const done = byPhase.get('done') ?? 0;
    const unread = this.db.scalar<number>('SELECT COUNT(*) FROM notifications WHERE read = 0') ?? 0;
    const waiting = this.db.scalar<number>("SELECT COUNT(*) FROM tasks WHERE phase IN ('confirm','review')") ?? 0;
    return {
      waitingOnYou: Number(waiting),
      running: Number(inProgress),
      failed: byPhase.get('failed') ?? 0,
      inboxUnread: Number(unread),
      backlog,
      inProgress,
      inConfirm,
      done,
    };
  }
}

function mapAgent(row: Row): Agent {
  return {
    id: String(row.id),
    name: String(row.name),
    role: String(row.role ?? ''),
    avatar: String(row.avatar ?? '🤖'),
    color: String(row.color ?? '#34D3B4'),
    runtime: String(row.runtime) as Agent['runtime'],
    providerId: (row.provider_id as string | null) ?? null,
    model: (row.model as string | null) ?? null,
    thinking: String(row.thinking) as Agent['thinking'],
    permissions: parseJson(row.permissions, { push: false, merge: false, remoteShell: false }),
    quotaRemaining: row.quota_remaining == null ? null : Number(row.quota_remaining),
    quotaResetAt: row.quota_reset_at == null ? null : Number(row.quota_reset_at),
    quotaNote: (row.quota_note as string | null) ?? null,
    accountLabel: (row.account_label as string | null) ?? null,
    createdAt: Number(row.created_at),
  };
}

function mapMachine(row: Row): Machine {
  return {
    id: String(row.id),
    name: String(row.name),
    kind: String(row.kind) as Machine['kind'],
    host: (row.host as string | null) ?? null,
    port: row.port == null ? null : Number(row.port),
    user: (row.user as string | null) ?? null,
    authKind: (row.auth_kind as Machine['authKind']) ?? null,
    keyPath: (row.key_path as string | null) ?? null,
    workRoot: String(row.work_root),
    status: String(row.status) as Machine['status'],
    statusDetail: (row.status_detail as string | null) ?? null,
    lastSeen: row.last_seen == null ? null : Number(row.last_seen),
    capabilities: parseJson<MachineCapabilities>(row.capabilities, {}),
    concurrency: Number(row.concurrency ?? 3),
    hasSecret: Boolean(row.secret_cipher || row.passphrase_cipher),
    fingerprint: (row.fingerprint as string | null) ?? null,
    createdAt: Number(row.created_at),
  };
}

function mapSkill(row: Row): Skill {
  return {
    id: String(row.id),
    scope: String(row.scope ?? 'team') as Skill['scope'],
    projectId: (row.project_id as string | null) ?? null,
    agentId: (row.agent_id as string | null) ?? null,
    name: String(row.name),
    description: String(row.description ?? ''),
    content: String(row.content ?? ''),
    version: Number(row.version ?? 1),
    source: (row.source as string | null) ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapKnowledge(row: Row): KnowledgeEntry {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(String(row.tags ?? '[]'));
    if (Array.isArray(parsed)) tags = parsed.map(String);
  } catch {
    tags = [];
  }
  return {
    id: String(row.id),
    scope: String(row.scope ?? 'team') as KnowledgeEntry['scope'],
    projectId: (row.project_id as string | null) ?? null,
    title: String(row.title),
    content: String(row.content ?? ''),
    tags,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function nextDailyRun(dailyTime: string, from = Date.now()): number {
  const [hours, minutes] = dailyTime.split(':').map((value) => Number(value));
  const date = new Date(from);
  date.setHours(Number.isFinite(hours) ? hours! : 9, Number.isFinite(minutes) ? minutes! : 0, 0, 0);
  if (date.getTime() <= from) date.setDate(date.getDate() + 1);
  return date.getTime();
}

function mapSchedule(row: Row): Schedule {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    title: String(row.title),
    spec: String(row.spec ?? ''),
    agentId: (row.agent_id as string | null) ?? null,
    mode: (row.mode as 'plan' | 'run') ?? 'plan',
    intervalMinutes: Number(row.interval_minutes ?? 60),
    dailyTime: (row.daily_time as string | null) ?? null,
    enabled: Boolean(row.enabled),
    lastRunAt: row.last_run_at === null || row.last_run_at === undefined ? null : Number(row.last_run_at),
    nextRunAt: Number(row.next_run_at ?? 0),
    createdAt: Number(row.created_at),
  };
}

function mapProjectRepo(row: Row): ProjectRepo {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    name: String(row.name),
    machineId: String(row.machine_id),
    repoPath: String(row.repo_path),
    remoteUrl: (row.remote_url as string | null) ?? null,
    baseBranch: String(row.base_branch ?? 'main'),
    isPrimary: Boolean(row.is_primary),
    createdAt: Number(row.created_at),
  };
}

function mapProject(row: Row): Project {
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    icon: String(row.icon ?? '📁'),
    machineId: String(row.machine_id),
    repoPath: String(row.repo_path),
    remoteUrl: (row.remote_url as string | null) ?? null,
    baseBranch: String(row.base_branch ?? 'main'),
    mergeStrategy: String(row.merge_strategy ?? 'merge') as Project['mergeStrategy'],
    deleteBranchOnDone: Boolean(row.delete_branch_on_done),
    cliPlacement: String(row.cli_placement ?? 'remote') as Project['cliPlacement'],
    createdAt: Number(row.created_at),
  };
}

function mapRun(row: Row): Run {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    kind: String(row.kind) as RunKind,
    status: String(row.status) as Run['status'],
    executor: String(row.executor) as Run['executor'],
    runtime: String(row.runtime) as Run['runtime'],
    model: (row.model as string | null) ?? null,
    machineId: String(row.machine_id),
    branch: (row.branch as string | null) ?? null,
    worktree: (row.worktree as string | null) ?? null,
    baseSha: (row.base_sha as string | null) ?? null,
    headSha: (row.head_sha as string | null) ?? null,
    error: (row.error as string | null) ?? null,
    usage: parseJson(row.usage, null),
    repos: parseJson<Run['repos']>(row.repos as string | null, null),
    startedAt: Number(row.started_at),
    endedAt: row.ended_at == null ? null : Number(row.ended_at),
  };
}

function mapArtifact(row: Row): Artifact {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    runId: String(row.run_id),
    kind: String(row.kind) as Artifact['kind'],
    version: Number(row.version),
    title: (row.title as string | null) ?? null,
    content: String(row.content),
    meta: parseJson<ChangesMeta | Record<string, unknown> | null>(row.meta, null),
    createdAt: Number(row.created_at),
  };
}

export type { ChangeFile };
