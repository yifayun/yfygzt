import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import { z } from 'zod';
import type { Agent, ChangesMeta, Machine, Project, Route, Schedule, Task } from '../shared/types';
import { isRepo, listBranches, listFilesAt, diffPatch, showFile } from '../host/git';
import { HostError, type Host } from '../host/types';
import type { Db } from '../db';
import type { Repo } from '../db/repo';
import type { EventBus } from './events';
import type { HostRegistry } from './hosts';
import type { Orchestrator } from './orchestrator';
import type { SecretCodec } from './crypto';
import { listConnectorItems } from './connectors';
import { captureScreen, clickScreen, sendKey, typeText } from './computer';
import { ensureVapid, listSubscriptions, removeSubscription, saveSubscription, sendToAll } from './push';
import { runChief } from './chief';
import { TOOLS, mcpToken, registerMcp, rotateMcpToken } from './mcp';
import { resolveProvider, summarizeUsage, testStoredProvider } from './providers';
import { listMcpTools } from './mcp-client';
import { getRuntimeOverrides, effectivePresets, saveRuntimeOverride } from './runtime-config';
import { presetById } from '../shared/runtimes';
import { YUNAPI, findYunapiProvider } from '../shared/yunapi';
import { seedDemo } from './seed';
import { readSshSuggestions } from './ssh-suggestions';
import { browseDirectories, scanMarkdownFiles } from './browse';
import { parseKnowledgeDocument, parseSkillDocument } from '../shared/markdown-import';
import { loadMdmPolicy, recordTelemetry, telemetryStats } from './enterprise';
import { syncGithubIssues } from './github-issues';
import { syncConnectors } from './connectors';
import { PluginService } from './plugins';
import { cliSummarize, compactTopic, llmSummary, taskJson, taskMarkdown, topicJson, topicMarkdown, type Summarizer } from './conversation';
import { decide, describe, isRole, type Identity, type Role } from './permissions';
import { hashPassword, isValidUsername, MIN_PASSWORD_LENGTH, newSessionId, sessionExpiry, verifyPassword } from './auth';

export interface AppContext {
  dataDir: string;
  db: Db;
  repo: Repo;
  bus: EventBus;
  hosts: HostRegistry;
  orchestrator: Orchestrator;
  secrets: SecretCodec;
  token: string | null;
  staticDir: string | null;
  version: string;
}

const machineSchema = z.object({
  name: z.string().min(1),
  kind: z.enum(['local', 'ssh', 'cloud', 'wsl']),
  host: z.string().nullish(),
  port: z.number().int().min(1).max(65535).nullish(),
  user: z.string().nullish(),
  authKind: z.enum(['password', 'key']).nullish(),
  password: z.string().nullish(),
  privateKey: z.string().nullish(),
  keyPath: z.string().nullish(),
  passphrase: z.string().nullish(),
  workRoot: z.string().min(1),
  concurrency: z.number().int().min(1).max(20).optional(),
});

const taskSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().min(1).max(200),
  spec: z.string().max(20000).optional(),
  agentId: z.string().nullish(),
  tagIds: z.array(z.string()).optional(),
  machineId: z.string().nullish(),
  repoId: z.string().nullish(),
  repoIds: z.array(z.string()).optional(),
});

const projectSchema = z.object({
  name: z.string().min(1),
  icon: z.string().optional(),
  machineId: z.string().min(1),
  repoPath: z.string().min(1),
  baseBranch: z.string().optional(),
  mergeStrategy: z.enum(['merge', 'squash']).optional(),
  deleteBranchOnDone: z.boolean().optional(),
  cliPlacement: z.enum(['remote', 'local']).optional(),
  remoteUrl: z.string().nullish(),
});

const agentSchema = z.object({
  name: z.string().min(1),
  role: z.string().max(800).optional(),
  avatar: z.string().optional(),
  color: z.string().optional(),
  runtime: z.string().min(3).optional(),
  providerId: z.string().nullish(),
  model: z.string().nullish(),
  thinking: z.enum(['low', 'medium', 'high']).optional(),
  quotaRemaining: z.number().int().nullish(),
  quotaResetAt: z.number().int().nullish(),
  quotaNote: z.string().max(200).nullish(),
  accountLabel: z.string().max(80).nullish(),
  permissions: z
    .object({ push: z.boolean(), merge: z.boolean(), remoteShell: z.boolean() })
    .partial()
    .optional(),
});

export function createApp(ctx: AppContext): FastifyInstance {
  const { repo, bus, hosts, orchestrator } = ctx;
  const app = Fastify({ logger: false, bodyLimit: 12 * 1024 * 1024 });
  void app.register(cookie);
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_request, body, done) => {
    const text = String(body ?? '');
    if (!text) {
      done(null, {});
      return;
    }
    done(null, Object.fromEntries(new URLSearchParams(text)));
  });

  const pluginService = new PluginService(ctx.dataDir);

  const token = ctx.token;
  const SESSION_COOKIE = 'yfy_session';

  const ownerIdentity: Identity = { memberId: null, name: '本机管理员', role: 'admin', owner: true };

  /**
   * Resolves who is calling. The app token (desktop bridge, CLI, MCP) is the
   * owner; a browser session cookie belongs to a named member and carries that
   * member's role. Anything else is anonymous.
   */
  const identify = (request: FastifyRequest): Identity | null => {
    const query = request.query as Record<string, unknown> | undefined;
    const provided = request.headers['x-yfy-token'] ?? (query ? query.token : undefined) ?? (query ? query.t : undefined);
    if (!token || provided === token) return ownerIdentity;
    const cookieToken = (request as { cookies?: Record<string, string | undefined> }).cookies?.[SESSION_COOKIE];
    const headerSession = request.headers['x-yfy-session'];
    const sessionId = (typeof headerSession === 'string' ? headerSession : undefined) ?? cookieToken;
    if (!sessionId) return null;
    const session = repo.getSession(sessionId);
    if (!session) return null;
    if (session.expiresAt < Date.now()) {
      repo.deleteSession(sessionId);
      return null;
    }
    const member = repo.listMembers().find((item) => item.id === session.memberId);
    if (!member) return null;
    return {
      memberId: member.id,
      name: member.name,
      role: isRole(member.role) ? member.role : 'member',
      owner: false,
    };
  };

  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/')) return;
    if (request.url.startsWith('/api/hooks/external')) return;
    if (request.url.startsWith('/api/oauth/') && request.url.includes('/callback')) return;
    if (request.url.startsWith('/api/bots/message')) return;
    // Sign-in itself, the "who am I" probe and logout must work without a
    // session; everything else needs an identity, and then a permission check.
    if (/^\/api\/auth\/(login|session|logout)/.test(request.url)) return;
    const identity = identify(request);
    if (!identity) {
      reply.code(401).send({ error: 'unauthorized' });
      return;
    }
    (request as { identity?: Identity }).identity = identity;
    // A member changing their own password is personal, not a shared setting.
    if (request.url.startsWith('/api/auth/')) return;
    const decision = decide(identity, request.method, request.url);
    if (decision !== 'allow') {
      reply.code(403).send({ error: describe(decision), role: identity.role });
    }
  });

  app.setErrorHandler((error: Error & { code?: string }, _request, reply) => {
    const hostError = error instanceof HostError ? (error as HostError) : null;
    const status = hostError ? 409 : 500;
    const body: Record<string, unknown> = {
      error: error.message || '服务器错误',
      detail: hostError?.detail,
    };
    if (error.code === 'FST_ERR_VALIDATION') body.error = '请求参数不合法';
    if (process.env.YFY_DEBUG) body.stack = error.stack;
    reply.code(status).send(body);
  });

  // ---------------------------------------------------------------- bootstrap

  app.get('/api/health', async () => ({ ok: true, version: ctx.version, dataDir: ctx.dataDir }));

  app.get('/api/enterprise', async () => {
    const { policy, source } = loadMdmPolicy(ctx.dataDir);
    const settings = repo.getSettings();
    const enabled = policy.telemetry === 'required' || (policy.telemetry === 'optional' && Boolean(settings.telemetryEnabled));
    return {
      policy,
      source,
      telemetry: { enabled, forced: policy.telemetry === 'required' ? 'on' : policy.telemetry === 'disabled' ? 'off' : null, ...telemetryStats(ctx.dataDir) },
      appBaseUrl: settings.appBaseUrl ?? null,
      callbackPath: '/api/oauth/:provider/callback',
    };
  });

  app.put('/api/enterprise', async (request, reply) => {
    const { policy } = loadMdmPolicy(ctx.dataDir);
    if (policy.telemetry === 'disabled') return reply.code(403).send({ error: '企业策略已禁用遥测' });
    const body = (request.body ?? {}) as { telemetryEnabled?: boolean; appBaseUrl?: string | null };
    const patch: Record<string, unknown> = {};
    if (typeof body.telemetryEnabled === 'boolean' && policy.telemetry === 'optional') patch.telemetryEnabled = body.telemetryEnabled;
    if (body.appBaseUrl !== undefined) patch.appBaseUrl = body.appBaseUrl ? String(body.appBaseUrl).replace(/\/+$/, '') : null;
    const settings = repo.saveSettings(patch);
    return { ok: true, telemetryEnabled: Boolean(settings.telemetryEnabled), appBaseUrl: settings.appBaseUrl ?? null };
  });

  app.post('/api/telemetry/event', async (request) => {
    const { policy } = loadMdmPolicy(ctx.dataDir);
    const settings = repo.getSettings();
    const enabled = policy.telemetry === 'required' || (policy.telemetry === 'optional' && Boolean(settings.telemetryEnabled));
    const body = (request.body ?? {}) as { event?: string; props?: Record<string, unknown> };
    if (!enabled) return { ok: false, skipped: 'disabled' };
    if (!body.event?.trim()) return { ok: false, skipped: 'invalid' };
    recordTelemetry(ctx.dataDir, body.event.trim(), body.props ?? {});
    return { ok: true };
  });


  // ------------------------------------------------------------------- sign-in
  //
  // The desktop app and the CLI use the app token and skip all of this. These
  // routes exist for the browser form: on a LAN/tunnel URL the token is not in
  // the address bar, so a person signs in with a username + password that an
  // admin set for them, and gets a session cookie carrying their role.

  const setSession = (reply: FastifyReply, sessionId: string): void => {
    void reply.setCookie(SESSION_COOKIE, sessionId, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      expires: new Date(sessionExpiry()),
    });
  };

  app.post('/api/auth/login', async (request, reply) => {
    const body = (request.body ?? {}) as { username?: string; password?: string };
    const username = (body.username ?? '').trim();
    const password = body.password ?? '';
    if (!username || !password) return reply.code(400).send({ error: '用户名和密码不能为空' });
    const credential = repo.getCredential(username);
    // Same message and roughly the same work for both failure modes so the
    // response cannot be used to enumerate accounts.
    const ok = credential ? await verifyPassword(password, credential.password) : false;
    if (!credential || !ok) return reply.code(401).send({ error: '用户名或密码不正确' });
    const member = repo.listMembers().find((item) => item.id === credential.memberId);
    if (!member) return reply.code(401).send({ error: '用户名或密码不正确' });
    const sessionId = newSessionId();
    repo.purgeExpiredSessions(Date.now());
    repo.addSession(sessionId, member.id, sessionExpiry());
    repo.touchLogin(member.id, Date.now());
    setSession(reply, sessionId);
    return { member: { id: member.id, name: member.name, role: member.role }, session: sessionId };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const cookieToken = request.cookies?.[SESSION_COOKIE];
    const headerSession = request.headers['x-yfy-session'];
    const sessionId = (typeof headerSession === 'string' ? headerSession : undefined) ?? cookieToken;
    if (sessionId) repo.deleteSession(sessionId);
    void reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  /** Who am I? Returns the owner for the app token, the member for a session. */
  app.get('/api/auth/session', async (request) => {
    const identity = identify(request);
    return {
      identity: identity ? { name: identity.name, role: identity.role, owner: identity.owner } : null,
      signedIn: Boolean(identity),
      // The roster (with usernames) is for signed-in callers only — an
      // anonymous probe just learns whether it needs to sign in.
      members: identity
        ? repo.listMembers().map((member) => ({ id: member.id, name: member.name, role: member.role, username: member.username }))
        : [],
    };
  });

  /** Self-service: any signed-in member may change their own password. */
  app.post('/api/auth/password', async (request, reply) => {
    const identity = identify(request);
    if (!identity) return reply.code(401).send({ error: 'unauthorized' });
    if (!identity.memberId) return reply.code(400).send({ error: '本机管理员使用令牌登录，无需密码' });
    const body = (request.body ?? {}) as { current?: string; next?: string };
    const member = repo.listMembers().find((item) => item.id === identity.memberId);
    if (!member) return reply.code(401).send({ error: 'unauthorized' });
    const credential = member.username ? repo.getCredential(member.username) : null;
    if (credential && !(await verifyPassword(body.current ?? '', credential.password))) {
      return reply.code(400).send({ error: '当前密码不正确' });
    }
    const next = body.next ?? '';
    if (next.length < MIN_PASSWORD_LENGTH) return reply.code(400).send({ error: `新密码至少 ${MIN_PASSWORD_LENGTH} 位` });
    if (!member.username) return reply.code(400).send({ error: '该成员还没有用户名，请管理员先设置' });
    repo.setCredential(member.id, member.username, await hashPassword(next));
    return { ok: true };
  });


  app.get('/api/bootstrap', async () => {
    const settings = repo.getSettings();
    const projects = repo.listProjects();
    const topics = repo.listTopics();
    return {
      team: repo.getTeam(),
      members: repo.listMembers(),
      agents: repo.listAgents().map((agent) =>
        loadMdmPolicy(ctx.dataDir).policy.remoteShell ? agent : { ...agent, permissions: { ...agent.permissions, remoteShell: false } },
      ),
      machines: repo.listMachines(),
      projects,
      providers: repo.listProviders(),
      connections: repo.listConnections(),
      topics,
      tags: repo.listTags(),
      settings: { ...settings, version: ctx.version },
      counts: repo.counts(),
      notifications: repo.listNotifications(50),
    };
  });

  app.patch('/api/settings', async (request) => {
    const patch = (request.body ?? {}) as Record<string, unknown>;
    const allowed: Record<string, unknown> = {};
    for (const key of ['theme', 'language', 'chiefAgentId', 'routerMode', 'routerProviderId', 'tourCompleted', 'restoreSession', 'uiDensity', 'usageQuotaEnabled', 'usageDailyTokens', 'usageMonthlyTokens']) {
      if (patch[key] !== undefined) allowed[key] = patch[key];
    }
    return repo.saveSettings(allowed);
  });

  // ------------------------------------------------------------------- events

  app.get('/api/events', async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    const headerId = Number(request.headers['last-event-id'] ?? 0) || 0;
    const since = Math.max(headerId, Number(query.since ?? 0) || 0);
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    reply.raw.write(': connected\n\n');
    const write = (event: { id: number; type: string; payload: unknown; at: number }) => {
      try {
        reply.raw.write(`id: ${event.id}\nevent: message\ndata: ${JSON.stringify(event)}\n\n`);
      } catch {
        // ignore broken pipe
      }
    };
    for (const event of bus.replaySince(since)) write(event);
    const unsubscribe = bus.subscribe((event) => write(event));
    const ping = setInterval(() => {
      try {
        reply.raw.write(': ping\n\n');
      } catch {
        // ignore
      }
    }, 20_000);
    request.raw.on('close', () => {
      clearInterval(ping);
      unsubscribe();
    });
  });

  // -------------------------------------------------------------------- tasks

  app.get('/api/tasks', async (request) => {
    const query = request.query as Record<string, string | undefined>;
    return repo.listTasks({ projectId: query.projectId, phase: query.phase as Task['phase'] | undefined });
  });

  app.post('/api/tasks', async (request, reply) => {
    const parsed = taskSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: '任务参数不合法', detail: parsed.error.message });
    const project = repo.getProject(parsed.data.projectId);
    if (!project) return reply.code(404).send({ error: '项目不存在' });
    const repoIds = (parsed.data.repoIds ?? []).filter(Boolean);
    const task = repo.createTask({
      projectId: project.id,
      title: parsed.data.title,
      spec: parsed.data.spec ?? '',
      agentId: parsed.data.agentId ?? null,
      machineId: parsed.data.machineId ?? project.machineId,
      tagIds: parsed.data.tagIds ?? [],
      repoId: parsed.data.repoId ?? null,
      repoIds: repoIds.length > 1 ? repoIds : null,
      createdBy: 'human',
      origin: 'ui',
    });
    bus.publish({ type: 'task.update', taskId: task.id, payload: { task } });
    return task;
  });

  app.get('/api/tasks/:id/children', async (request) => {
    const { id } = request.params as { id: string };
    return { children: repo.childrenOf(id) };
  });

  app.get('/api/tasks/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const detail = taskDetail(repo, id);
    if (!detail) return reply.code(404).send({ error: '任务不存在' });
    return detail;
  });

  app.patch('/api/tasks/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as Record<string, unknown>;
    const task = repo.getTask(id);
    if (!task) return reply.code(404).send({ error: '任务不存在' });
    const updated = repo.updateTask(id, {
      title: typeof body.title === 'string' ? body.title : undefined,
      spec: typeof body.spec === 'string' ? body.spec : undefined,
      agentId: body.agentId === undefined ? undefined : (body.agentId as string | null),
      tagIds: Array.isArray(body.tagIds) ? (body.tagIds as string[]) : undefined,
    });
    bus.publish({ type: 'task.update', taskId: id, payload: { task: updated } });
    return updated;
  });

  app.delete('/api/tasks/:id', async (request) => {
    const { id } = request.params as { id: string };
    repo.deleteTask(id);
    bus.publish({ type: 'task.update', taskId: id, payload: { deleted: true } });
    return { ok: true };
  });

  const usageSnapshot = () => {
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const settings = repo.getSettings();
    const today = repo.usageSince(dayStart);
    const month = repo.usageSince(monthStart);
    const dailyLimit = Number(settings.usageDailyTokens ?? 0);
    const monthlyLimit = Number(settings.usageMonthlyTokens ?? 0);
    const enabled = Boolean(settings.usageQuotaEnabled);
    const blocked = enabled && ((dailyLimit > 0 && today.tokens >= dailyLimit) || (monthlyLimit > 0 && month.tokens >= monthlyLimit));
    return { today, month, quota: { enabled, daily: dailyLimit, monthly: monthlyLimit }, blocked };
  };

  app.post('/api/tasks/:id/start', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { mode?: 'plan' | 'run'; agentId?: string | null; route?: Route | null; machineId?: string | null };
    const quota = usageSnapshot();
    if (quota.blocked) {
      return reply.code(409).send({
        error: `用量配额已用尽（今日 ${quota.today.tokens}/${quota.quota.daily} · 本月 ${quota.month.tokens}/${quota.quota.monthly}）`,
      });
    }
    if (body.route) body.route.decidedBy = 'user';
    const task = await orchestrator.start(id, {
      mode: body.mode === 'run' ? 'run' : 'plan',
      agentId: body.agentId,
      route: body.route ?? null,
      machineId: body.machineId ?? null,
    });
    return task;
  });

  app.post('/api/tasks/:id/route', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { machineId?: string | null; agentId?: string | null };
    try {
      return await orchestrator.routePreview(id, body.machineId ?? null, body.agentId);
    } catch (error) {
      return reply.code(400).send({ error: String(error) });
    }
  });

  app.post('/api/tasks/:id/confirm', async (request) => {
    const { id } = request.params as { id: string };
    return orchestrator.confirm(id);
  });

  app.post('/api/tasks/:id/review', async (request) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { reviewerAgentId?: string | null; autoRevise?: boolean };
    return orchestrator.review(id, body.reviewerAgentId ?? null, { autoRevise: Boolean(body.autoRevise) });
  });

  app.post('/api/tasks/:id/done', async (request) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { merge?: boolean };
    return orchestrator.complete(id, { merge: body.merge !== false });
  });

  app.post('/api/tasks/:id/retry', async (request) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { agentId?: string | null; machineId?: string | null; mode?: 'plan' | 'run' };
    return orchestrator.retry(id, body);
  });

  app.post('/api/tasks/:id/hibernate', async (request) => {
    const { id } = request.params as { id: string };
    return orchestrator.hibernate(id);
  });

  app.post('/api/tasks/:id/stop', async (request) => {
    const { id } = request.params as { id: string };
    return orchestrator.stop(id);
  });

  app.post('/api/tasks/:id/close', async (request) => {
    const { id } = request.params as { id: string };
    return orchestrator.close(id);
  });

  app.post('/api/tasks/:id/reopen', async (request) => {
    const { id } = request.params as { id: string };
    return orchestrator.reopen(id);
  });

  app.post('/api/tasks/:id/messages', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { text?: string };
    const text = (body.text ?? '').trim();
    if (!text) return reply.code(400).send({ error: '消息不能为空' });
    const task = repo.getTask(id);
    if (!task) return reply.code(404).send({ error: '任务不存在' });
    repo.addMessage({ scope: 'task', taskId: id, role: 'user', kind: 'text', content: text });
    bus.publish({ type: 'task.update', taskId: id, payload: { message: true } });
    if (task.phase === 'confirm') {
      await orchestrator.revisePlan(id, text);
    } else if (task.phase === 'review') {
      await orchestrator.requestChanges(id, text);
    }
    return { ok: true, task: repo.getTask(id) };
  });

  app.post('/api/tasks/:id/push', async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return { ok: true, ...(await orchestrator.pushTaskBranch(id)) };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.post('/api/tasks/:id/race', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { agentIds?: string[]; mode?: 'plan' | 'run' };
    const base = repo.getTask(id);
    if (!base) return reply.code(404).send({ error: '任务不存在' });
    if (!['todo', 'failed', 'closed'].includes(base.phase)) {
      return reply.code(409).send({ error: '任务已经开始，请先新建一个任务再发起竞速' });
    }
    const agentIds = [...new Set((body.agentIds ?? []).filter(Boolean))].slice(0, 3);
    if (agentIds.length < 2) return reply.code(400).send({ error: '至少选择两个 Agent' });
    const labels = ['A', 'B', 'C'];
    const group = `race_${crypto.randomUUID()}`;
    const mode = body.mode === 'run' ? 'run' : 'plan';
    repo.updateTask(id, { raceGroup: group, raceLabel: labels[0], agentId: agentIds[0] });
    const tasks = [repo.getTask(id)!];
    for (let index = 1; index < agentIds.length; index += 1) {
      tasks.push(
        repo.createTask({
          projectId: base.projectId,
          title: `${base.title} · 方案${labels[index]}`,
          spec: base.spec,
          agentId: agentIds[index],
          machineId: base.machineId,
          repoId: base.repoId ?? null,
          raceGroup: group,
          raceLabel: labels[index],
        }),
      );
    }
    const errors: string[] = [];
    for (const task of tasks) {
      try {
        await orchestrator.start(task.id, { mode, agentId: task.agentId });
      } catch (error) {
        errors.push(`${task.raceLabel}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return { group, tasks, errors };
  });

  app.post('/api/tasks/:id/race/choose', async (request, reply) => {
    const { id } = request.params as { id: string };
    const task = repo.getTask(id);
    if (!task) return reply.code(404).send({ error: '任务不存在' });
    if (!task.raceGroup) return reply.code(400).send({ error: '这个任务不在竞速组里' });
    const siblings = repo.listTasks({ projectId: task.projectId }).filter((item) => item.raceGroup === task.raceGroup && item.id !== id);
    const closed: string[] = [];
    for (const sibling of siblings) {
      try {
        if (['queued', 'planning', 'building'].includes(sibling.phase)) orchestrator.stop(sibling.id);
      } catch {
        // already stopped
      }
      repo.updateTask(sibling.id, { phase: 'closed', lastError: `竞速未采用（采用方案 ${task.raceLabel ?? ''}）` });
      closed.push(sibling.id);
    }
    bus.publish({ type: 'task.update', taskId: id, payload: { raceChosen: true } });
    return { ok: true, closed };
  });

  app.get('/api/tasks/:id/checkpoints', async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return { checkpoints: await orchestrator.listCheckpoints(id) };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.post('/api/tasks/:id/checkpoints', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { message?: string };
    const message = (body.message ?? '').trim() || 'checkpoint';
    try {
      return { ok: true, checkpoint: await orchestrator.createCheckpoint(id, message) };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.post('/api/tasks/:id/rewind', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { checkpointId?: string };
    try {
      return { ok: true, task: await orchestrator.rewind(id, body.checkpointId) };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.post('/api/tasks/:id/checkpoints/:checkpointId/restore', async (request, reply) => {
    const { id, checkpointId } = request.params as { id: string; checkpointId: string };
    try {
      return { ok: true, ...(await orchestrator.restoreCheckpoint(id, checkpointId)) };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.get('/api/tasks/:id/checkpoints/:checkpointId/diff', async (request, reply) => {
    const { id, checkpointId } = request.params as { id: string; checkpointId: string };
    const query = request.query as { file?: string; repo?: string };
    try {
      return await orchestrator.checkpointDiff(id, checkpointId, query.file, query.repo);
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.post('/api/tasks/:id/checkpoints/:checkpointId/restore-file', async (request, reply) => {
    const { id, checkpointId } = request.params as { id: string; checkpointId: string };
    const body = (request.body ?? {}) as { file?: string };
    if (!body.file) return reply.code(400).send({ error: '缺少文件路径' });
    try {
      return { ok: true, ...(await orchestrator.restoreCheckpointFile(id, checkpointId, body.file)) };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.post('/api/tasks/:id/commit-message', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { message?: string };
    const message = (body.message ?? '').trim();
    if (!message) return reply.code(400).send({ error: '提交信息不能为空' });
    try {
      return { ok: true, ...(await orchestrator.amendCommitMessage(id, message)) };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  const githubApiBase = () => (process.env.GITHUB_API_BASE ?? 'https://api.github.com').replace(/\/+$/, '');
  const githubHeaders = (token: string) => ({
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'user-agent': 'yifuyun-workspace',
  });
  const githubOwnerRepo = (remote: string | null) => {
    const match = remote?.match(/github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/) ?? null;
    return match ? { owner: match[1]!, repo: match[2]!.replace(/\.git$/, '') } : null;
  };

  app.get('/api/tasks/:id/github', async (request, reply) => {
    const { id } = request.params as { id: string };
    const task = repo.getTask(id);
    if (!task) return reply.code(404).send({ error: '任务不存在' });
    const project = repo.getProject(task.projectId);
    if (!project) return reply.code(404).send({ error: '项目不存在' });
    const cipher = repo.getMeta('github_token');
    if (!cipher) return { configured: false };
    const remote = await orchestrator.taskRemoteUrl(id);
    const parsed = githubOwnerRepo(remote);
    if (!parsed) return { configured: true, error: '项目没有 GitHub remote', remote };
    const token = await ctx.secrets.decrypt(cipher);
    const builds = repo.listRuns(id).filter((run) => run.kind === 'build' && run.branch);
    const branch = builds[0]?.branch ?? null;
    if (!branch) return { configured: true, repo: `${parsed.owner}/${parsed.repo}`, branch: null, pull: null, reviews: [], checks: [], actions: [] };
    const base = githubApiBase();
    const headers = githubHeaders(token);
    try {
      const prResponse = await fetch(`${base}/repos/${parsed.owner}/${parsed.repo}/pulls?head=${encodeURIComponent(`${parsed.owner}:${branch}`)}&state=all`, { headers, signal: AbortSignal.timeout(20_000) });
      const pulls = (prResponse.ok ? (await prResponse.json()) : []) as { number: number; title: string; html_url: string; state: string; body?: string; head?: { sha?: string }; mergeable?: boolean }[];
      const pr = pulls[0] ?? null;
      if (!pr) return { configured: true, repo: `${parsed.owner}/${parsed.repo}`, branch, pull: null, reviews: [], checks: [], actions: [] };
      const [reviewsResponse, checksResponse, actionsResponse] = await Promise.all([
        fetch(`${base}/repos/${parsed.owner}/${parsed.repo}/pulls/${pr.number}/reviews`, { headers, signal: AbortSignal.timeout(20_000) }),
        pr.head?.sha
          ? fetch(`${base}/repos/${parsed.owner}/${parsed.repo}/commits/${pr.head.sha}/check-runs`, { headers: { ...headers, accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20_000) })
          : Promise.resolve(null),
        fetch(`${base}/repos/${parsed.owner}/${parsed.repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=5`, { headers, signal: AbortSignal.timeout(20_000) }),
      ]);
      const reviews = (reviewsResponse.ok ? (await reviewsResponse.json()) : []) as { id: number; state: string; body?: string; submitted_at?: string; user?: { login?: string } }[];
      const checks = checksResponse && checksResponse.ok ? ((await checksResponse.json()) as { check_runs?: { name: string; status: string; conclusion: string | null }[] }).check_runs ?? [] : [];
      const actions = actionsResponse.ok ? ((await actionsResponse.json()) as { workflow_runs?: { id: number; name?: string; status: string; conclusion: string | null; html_url?: string }[] }).workflow_runs ?? [] : [];
      return {
        configured: true,
        repo: `${parsed.owner}/${parsed.repo}`,
        branch,
        pull: {
          number: pr.number,
          title: pr.title,
          url: pr.html_url,
          state: pr.state,
          mergeable: pr.mergeable ?? null,
          headSha: pr.head?.sha ?? null,
        },
        reviews: reviews.slice(-20).map((item) => ({ id: item.id, state: item.state, body: item.body ?? '', submittedAt: item.submitted_at ?? null, user: item.user?.login ?? null })),
        checks: checks.map((item) => ({ name: item.name, status: item.status, conclusion: item.conclusion })),
        actions: actions.map((item) => ({ id: item.id, name: item.name ?? '', status: item.status, conclusion: item.conclusion, url: item.html_url ?? null })),
      };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/tasks/:id/github/review', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { event?: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT'; body?: string };
    const cipher = repo.getMeta('github_token');
    if (!cipher) return reply.code(409).send({ error: '未配置 GitHub Token' });
    const remote = await orchestrator.taskRemoteUrl(id);
    const parsed = githubOwnerRepo(remote);
    if (!parsed) return reply.code(409).send({ error: '项目没有 GitHub remote' });
    const token = await ctx.secrets.decrypt(cipher);
    const builds = repo.listRuns(id).filter((run) => run.kind === 'build' && run.branch);
    const branch = builds[0]?.branch;
    if (!branch) return reply.code(409).send({ error: '还没有构建分支' });
    const base = githubApiBase();
    const headers = { ...githubHeaders(token), 'content-type': 'application/json' };
    try {
      const pulls = (await (await fetch(`${base}/repos/${parsed.owner}/${parsed.repo}/pulls?head=${encodeURIComponent(`${parsed.owner}:${branch}`)}&state=all`, { headers, signal: AbortSignal.timeout(20_000) })).json()) as { number: number }[];
      const pr = pulls[0];
      if (!pr) return reply.code(404).send({ error: '没有找到对应 PR' });
      const response = await fetch(`${base}/repos/${parsed.owner}/${parsed.repo}/pulls/${pr.number}/reviews`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ event: body.event ?? 'COMMENT', body: body.body ?? '' }),
        signal: AbortSignal.timeout(30_000),
      });
      const payload = (await response.json()) as { id?: number; state?: string; message?: string };
      if (!response.ok) return reply.code(409).send({ error: `GitHub ${response.status}：${payload.message ?? ''}` });
      return { ok: true, review: payload };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/tasks/:id/pr', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { title?: string; body?: string };
    const task = repo.getTask(id);
    if (!task) return reply.code(404).send({ error: '任务不存在' });
    const project = repo.getProject(task.projectId);
    if (!project) return reply.code(404).send({ error: '项目不存在' });
    const cipher = repo.getMeta('github_token');
    if (!cipher) return reply.code(409).send({ error: '请先在设置里填写 GitHub Token' });
    const remote = await orchestrator.taskRemoteUrl(id);
    const match = remote?.match(/github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/) ?? null;
    if (!match) return reply.code(409).send({ error: '项目没有 GitHub 远端仓库', detail: remote ?? undefined });
    const [, owner, repoName] = match;
    const token = await ctx.secrets.decrypt(cipher);
    let branch: string;
    try {
      branch = (await orchestrator.pushTaskBranch(id)).branch;
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
    try {
      const apiBase = (process.env.GITHUB_API_BASE ?? 'https://api.github.com').replace(/\/+$/, '');
      const response = await fetch(`${apiBase}/repos/${owner}/${repoName}/pulls`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/vnd.github+json',
          'content-type': 'application/json',
          'user-agent': 'yifuyun-workspace',
        },
        body: JSON.stringify({
          title: body.title?.trim() || task.title,
          head: branch,
          base: project.baseBranch,
          body: body.body ?? task.spec ?? '',
        }),
        signal: AbortSignal.timeout(30_000),
      });
      const text = await response.text();
      const data = text ? (JSON.parse(text) as { html_url?: string; number?: number; message?: string; errors?: unknown }) : {};
      if (!response.ok) {
        return reply.code(409).send({ error: `GitHub ${response.status}：${data.message ?? text.slice(0, 300)}`, detail: data.errors });
      }
      return { ok: true, url: data.html_url, number: data.number, branch };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get('/api/tasks/:id/diff', async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = request.query as Record<string, string | undefined>;
    const task = repo.getTask(id);
    if (!task) return reply.code(404).send({ error: '任务不存在' });
    const artifact = query.artifactId
      ? repo.getArtifact(query.artifactId)
      : repo.latestArtifact(id, 'changes');
    if (!artifact || artifact.kind !== 'changes') return reply.code(404).send({ error: '没有变更记录' });
    const meta = artifact.meta as ChangesMeta | null;
    if (!meta) return reply.code(404).send({ error: '变更元数据缺失' });
    const project = repo.getProject(task.projectId);
    if (!project) return reply.code(404).send({ error: '项目不存在' });
    try {
      const host = await hosts.get(project.machineId);
      const taskRepo = repo.listProjectRepos(project.id).find((item) => item.id === task.repoId) ?? repo.listProjectRepos(project.id).find((item) => item.isPrimary);
      let repoPath = taskRepo?.repoPath ?? project.repoPath;
      let baseSha = meta.baseSha;
      let headSha = meta.headSha;
      let file = query.file;
      if (meta.repos?.length) {
        const selected = meta.repos.find((item) => item.repoId === query.repo || item.name === query.repo) ?? meta.repos[0]!;
        repoPath = repo.listProjectRepos(project.id).find((item) => item.id === selected.repoId)?.repoPath ?? repoPath;
        baseSha = selected.baseSha;
        headSha = selected.headSha;
        if (file?.startsWith(`${selected.name}/`)) file = file.slice(selected.name.length + 1);
      }
      const patch = await diffPatch(host, repoPath, baseSha, headSha, file);
      const limit = 400_000;
      return {
        patch: patch.length > limit ? patch.slice(0, limit) : patch,
        truncated: patch.length > limit,
        meta,
        file: query.file ?? null,
      };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof HostError ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.get('/api/tasks/:id/tree', async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return { ...(await orchestrator.listWorktreeFiles(id)) };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.get('/api/tasks/:id/file', async (request, reply) => {
    const { id } = request.params as { id: string };
    const path = (request.query as { path?: string }).path ?? '';
    if (!path) return reply.code(400).send({ error: '缺少 path' });
    try {
      return await orchestrator.readWorktreeFile(id, path);
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.put('/api/tasks/:id/file', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { path?: string; content?: string };
    if (!body.path) return reply.code(400).send({ error: '缺少 path' });
    try {
      return { ok: true, ...(await orchestrator.writeWorktreeFile(id, body.path, body.content ?? '')) };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.get('/api/tasks/:id/blob', async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = request.query as Record<string, string | undefined>;
    const task = repo.getTask(id);
    if (!task) return reply.code(404).send({ error: '任务不存在' });
    const artifact = repo.latestArtifact(id, 'changes');
    const meta = artifact?.meta as ChangesMeta | null;
    const ref = query.ref ?? meta?.headSha;
    if (!ref || !query.path) return reply.code(400).send({ error: '缺少 ref 或 path' });
    const project = repo.getProject(task.projectId)!;
    const host = await hosts.get(project.machineId);
    const taskRepo = repo.listProjectRepos(project.id).find((item) => item.id === task.repoId) ?? repo.listProjectRepos(project.id).find((item) => item.isPrimary);
    const content = await showFile(host, taskRepo?.repoPath ?? project.repoPath, ref, query.path);
    if (content.length > 300_000) return reply.code(413).send({ error: '文件过大，无法在面板中预览' });
    return { ref, path: query.path, content };
  });

  // ------------------------------------------------------------------- agents

  const driveRoot = path.join(ctx.dataDir, 'drive');
  const driveFile = (id: string) => path.join(driveRoot, id);
  fs.mkdirSync(driveRoot, { recursive: true });
  const removeDriveTree = (id: string) => {
    for (const child of repo.driveItemChildren(id)) removeDriveTree(child.id);
    const item = repo.getDriveItem(id);
    if (item?.storagePath) fs.rmSync(item.storagePath, { force: true });
    repo.deleteDriveItem(id);
  };

  app.get('/api/drive', async (request) => {
    const query = request.query as { parentId?: string; trash?: string };
    const items = repo.driveItems(query.parentId || null, query.trash === '1');
    return { items, parentId: query.parentId ?? null };
  });

  app.post('/api/drive/folder', async (request, reply) => {
    const body = (request.body ?? {}) as { name?: string; parentId?: string | null };
    if (!body.name?.trim()) return reply.code(400).send({ error: '名称不能为空' });
    const id = repo.createDriveItem({ parentId: body.parentId ?? null, name: body.name.trim(), kind: 'folder' });
    return { ok: true, id };
  });

  app.post('/api/drive/upload', async (request, reply) => {
    const body = (request.body ?? {}) as { name?: string; parentId?: string | null; mime?: string; dataBase64?: string };
    if (!body.name?.trim() || !body.dataBase64) return reply.code(400).send({ error: '名称与文件内容不能为空' });
    const buffer = Buffer.from(body.dataBase64, 'base64');
    if (buffer.length > 25 * 1024 * 1024) return reply.code(413).send({ error: '文件不能超过 25MB' });
    const id = repo.createDriveItem({ parentId: body.parentId ?? null, name: body.name.trim(), kind: 'file', mime: body.mime ?? 'application/octet-stream', size: buffer.length });
    const target = driveFile(id);
    fs.writeFileSync(target, buffer);
    repo.setDriveItemStorage(id, target);
    return { ok: true, id, size: buffer.length };
  });

  app.get('/api/drive/:id/content', async (request, reply) => {
    const item = repo.getDriveItem((request.params as { id: string }).id);
    if (!item || item.kind !== 'file' || !item.storagePath) return reply.code(404).send({ error: '文件不存在' });
    const buffer = fs.readFileSync(item.storagePath);
    return { id: item.id, name: item.name, mime: item.mime ?? 'application/octet-stream', size: item.size, base64: buffer.toString('base64') };
  });

  app.get('/api/drive/:id/download', async (request, reply) => {
    const item = repo.getDriveItem((request.params as { id: string }).id);
    if (!item || item.kind !== 'file' || !item.storagePath) return reply.code(404).send({ error: '文件不存在' });
    reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(item.name)}`);
    reply.type(item.mime ?? 'application/octet-stream');
    return reply.send(fs.createReadStream(item.storagePath));
  });

  app.patch('/api/drive/:id', async (request) => {
    const body = (request.body ?? {}) as { name?: string };
    if (body.name?.trim()) repo.renameDriveItem((request.params as { id: string }).id, body.name.trim());
    return { ok: true };
  });

  app.delete('/api/drive/:id', async (request) => {
    const { id } = request.params as { id: string };
    const query = request.query as { forever?: string };
    if (query.forever === '1') removeDriveTree(id);
    else repo.trashDriveItem(id, true);
    return { ok: true };
  });

  app.post('/api/drive/:id/restore', async (request) => {
    repo.trashDriveItem((request.params as { id: string }).id, false);
    return { ok: true };
  });

  app.get('/api/skills', async (request) => {
    const query = request.query as { scope?: string; projectId?: string; agentId?: string };
    return { skills: repo.listSkills({ scope: query.scope, projectId: query.projectId, agentId: query.agentId }) };
  });

  app.post('/api/skills', async (request, reply) => {
    const body = (request.body ?? {}) as { name?: string; description?: string; content?: string; scope?: 'team' | 'project' | 'agent'; projectId?: string; agentId?: string };
    if (!body.name?.trim() || !body.content?.trim()) return reply.code(400).send({ error: '名称与内容不能为空' });
    return repo.createSkill({
      name: body.name.trim(),
      description: body.description ?? '',
      content: body.content,
      scope: body.scope ?? 'team',
      projectId: body.projectId ?? null,
      agentId: body.agentId ?? null,
    });
  });

  app.patch('/api/skills/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return repo.updateSkill(id, (request.body ?? {}) as { name?: string; description?: string; content?: string });
    } catch (error) {
      return reply.code(404).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete('/api/skills/:id', async (request) => {
    repo.deleteSkill((request.params as { id: string }).id);
    return { ok: true };
  });

  app.get('/api/skills/:id/versions', async (request) => {
    const { id } = request.params as { id: string };
    return { versions: repo.skillVersions(id) };
  });

  app.post('/api/skills/:id/rollback', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { version?: number };
    if (!body.version) return reply.code(400).send({ error: '缺少 version' });
    try {
      return repo.rollbackSkill(id, body.version);
    } catch (error) {
      return reply.code(404).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get('/api/agents/:id/memory', async (request) => repo.agentMemory((request.params as { id: string }).id));

  app.put('/api/agents/:id/memory', async (request) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { content?: string };
    return repo.saveAgentMemory(id, body.content ?? '');
  });

  // ---- Markdown import: bulk SKILL.md playbooks and knowledge notes ----

  const resolveImportHost = async (machineId?: string | null) => {
    if (machineId) return hosts.get(machineId);
    const local = repo.listMachines().find((item) => item.kind === 'local');
    if (!local) throw new HostError('没有可用的本机机器');
    return hosts.get(local.id);
  };

  const readDocuments = async (dir: string, machineId?: string | null): Promise<{ host: Host; dir: string; truncated: boolean; docs: { file: string; text: string }[] }> => {
    const host = await resolveImportHost(machineId);
    const scan = await scanMarkdownFiles(host, dir);
    const docs: { file: string; text: string }[] = [];
    for (const file of scan.files) {
      try {
        docs.push({ file, text: (await host.readFile(file)).toString('utf8') });
      } catch {
        // Skip unreadable files instead of failing the whole batch.
      }
    }
    return { host, dir: scan.dir, truncated: scan.truncated, docs };
  };

  app.post('/api/skills/scan', async (request, reply) => {
    const body = (request.body ?? {}) as { dir?: string; machineId?: string };
    if (!body.dir?.trim()) return reply.code(400).send({ error: '请填写目录' });
    try {
      const { dir, truncated, docs } = await readDocuments(body.dir, body.machineId);
      const existing = new Set(repo.listSkills().map((skill) => skill.name));
      return {
        dir,
        truncated,
        items: docs.map(({ file, text }) => {
          const parsed = parseSkillDocument(file, text);
          return { file, name: parsed.name, description: parsed.description, content: parsed.content, exists: existing.has(parsed.name) };
        }),
      };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.post('/api/skills/import', async (request, reply) => {
    const body = (request.body ?? {}) as { dir?: string; machineId?: string; scope?: 'team' | 'project' | 'agent'; projectId?: string; agentId?: string; overwrite?: boolean };
    if (!body.dir?.trim()) return reply.code(400).send({ error: '请填写目录' });
    try {
      const { dir, truncated, docs } = await readDocuments(body.dir, body.machineId);
      const scope = body.scope ?? 'team';
      const byName = new Map(repo.listSkills().map((skill) => [skill.name, skill]));
      let imported = 0;
      let updated = 0;
      let skipped = 0;
      const items: { file: string; name: string; action: 'created' | 'updated' | 'skipped' }[] = [];
      for (const { file, text } of docs) {
        const parsed = parseSkillDocument(file, text);
        const match = byName.get(parsed.name);
        if (match) {
          if (!body.overwrite) {
            skipped += 1;
            items.push({ file, name: parsed.name, action: 'skipped' });
            continue;
          }
          repo.updateSkill(match.id, { name: parsed.name, description: parsed.description, content: parsed.content });
          updated += 1;
          items.push({ file, name: parsed.name, action: 'updated' });
          continue;
        }
        const created = repo.createSkill({
          name: parsed.name,
          description: parsed.description,
          content: parsed.content,
          scope,
          projectId: scope === 'project' ? (body.projectId ?? null) : null,
          agentId: scope === 'agent' ? (body.agentId ?? null) : null,
          source: file,
        });
        byName.set(created.name, created);
        imported += 1;
        items.push({ file, name: created.name, action: 'created' });
      }
      return { dir, truncated, imported, updated, skipped, items };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.post('/api/knowledge/scan', async (request, reply) => {
    const body = (request.body ?? {}) as { dir?: string; machineId?: string };
    if (!body.dir?.trim()) return reply.code(400).send({ error: '请填写目录' });
    try {
      const { dir, truncated, docs } = await readDocuments(body.dir, body.machineId);
      const existing = new Set(repo.listKnowledge().map((entry) => entry.title));
      return {
        dir,
        truncated,
        items: docs.map(({ file, text }) => {
          const parsed = parseKnowledgeDocument(file, text);
          return { file, title: parsed.title, tags: parsed.tags, content: parsed.content, exists: existing.has(parsed.title) };
        }),
      };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.post('/api/knowledge/import', async (request, reply) => {
    const body = (request.body ?? {}) as { dir?: string; machineId?: string; scope?: 'team' | 'project'; projectId?: string; overwrite?: boolean };
    if (!body.dir?.trim()) return reply.code(400).send({ error: '请填写目录' });
    try {
      const { dir, truncated, docs } = await readDocuments(body.dir, body.machineId);
      const scope = body.scope ?? 'team';
      const byTitle = new Map(repo.listKnowledge().map((entry) => [entry.title, entry]));
      let imported = 0;
      let updated = 0;
      let skipped = 0;
      const items: { file: string; title: string; action: 'created' | 'updated' | 'skipped' }[] = [];
      for (const { file, text } of docs) {
        const parsed = parseKnowledgeDocument(file, text);
        const match = byTitle.get(parsed.title);
        if (match) {
          if (!body.overwrite) {
            skipped += 1;
            items.push({ file, title: parsed.title, action: 'skipped' });
            continue;
          }
          repo.updateKnowledge(match.id, { title: parsed.title, content: parsed.content, tags: parsed.tags });
          updated += 1;
          items.push({ file, title: parsed.title, action: 'updated' });
          continue;
        }
        const created = repo.createKnowledge({
          title: parsed.title,
          content: parsed.content,
          scope,
          projectId: scope === 'project' ? (body.projectId ?? null) : null,
          tags: parsed.tags,
        });
        byTitle.set(created.title, created);
        imported += 1;
        items.push({ file, title: created.title, action: 'created' });
      }
      return { dir, truncated, imported, updated, skipped, items };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.get('/api/knowledge', async (request) => {
    const query = request.query as { scope?: string; projectId?: string };
    return { entries: repo.listKnowledge({ scope: query.scope, projectId: query.projectId }) };
  });

  app.post('/api/knowledge', async (request, reply) => {
    const body = (request.body ?? {}) as { title?: string; content?: string; scope?: 'team' | 'project'; projectId?: string; tags?: string[] };
    if (!body.title?.trim() || !body.content?.trim()) return reply.code(400).send({ error: '标题与内容不能为空' });
    return repo.createKnowledge({
      title: body.title.trim(),
      content: body.content,
      scope: body.scope ?? 'team',
      projectId: body.projectId ?? null,
      tags: body.tags ?? [],
    });
  });

  app.patch('/api/knowledge/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return repo.updateKnowledge(id, (request.body ?? {}) as { title?: string; content?: string; tags?: string[] });
    } catch (error) {
      return reply.code(404).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete('/api/knowledge/:id', async (request) => {
    repo.deleteKnowledge((request.params as { id: string }).id);
    return { ok: true };
  });

  app.get('/api/plugins', async () => ({ installed: pluginService.list(), catalog: pluginService.catalog() }));
  app.get('/api/plugins/templates', async () => ({ templates: pluginService.templates() }));
  app.get('/api/plugins/market', async () => ({
    plugins: pluginService.marketplace(),
    index: pluginService.index(),
  }));
  app.get('/api/plugins/updates', async () => ({ updates: pluginService.updates() }));

  app.post('/api/plugins/update', async (request, reply) => {
    if (!loadMdmPolicy(ctx.dataDir).policy.plugins) return reply.code(403).send({ error: '企业策略已禁用插件安装' });
    const body = (request.body ?? {}) as { id?: string; all?: boolean };
    try {
      if (body.all) return pluginService.updateAll();
      if (!body.id) return reply.code(400).send({ error: '缺少插件 ID' });
      return pluginService.updateInstalled(body.id);
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get('/api/plugins/registry', async (request, reply) => {
    const url = (request.query as { url?: string }).url;
    if (!url || !/^https?:\/\//i.test(url)) return reply.code(400).send({ error: '需要 http(s) registry URL' });
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) return reply.code(409).send({ error: `HTTP ${response.status}` });
      const payload = (await response.json()) as unknown;
      const list = Array.isArray(payload) ? payload : payload && typeof payload === 'object' && Array.isArray((payload as { plugins?: unknown[] }).plugins) ? (payload as { plugins: unknown[] }).plugins : [];
      const plugins = list.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string' && typeof (item as { name?: unknown }).name === 'string');
      return { plugins };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/plugins/install-manifest', async (request, reply) => {
    if (!loadMdmPolicy(ctx.dataDir).policy.plugins) return reply.code(403).send({ error: '企业策略已禁用插件安装' });
    const body = (request.body ?? {}) as { manifest?: unknown };
    try {
      return pluginService.installFromManifest(body.manifest as never);
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/plugins/install', async (request, reply) => {
    if (!loadMdmPolicy(ctx.dataDir).policy.plugins) return reply.code(403).send({ error: '企业策略已禁用插件安装' });
    const body = (request.body ?? {}) as { id?: string };
    if (!body.id) return reply.code(400).send({ error: '缺少插件 ID' });
    try {
      return pluginService.install(body.id);
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.patch('/api/plugins/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { enabled?: boolean };
    try {
      return pluginService.setEnabled(id, body.enabled !== false);
    } catch (error) {
      return reply.code(404).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete('/api/plugins/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      pluginService.uninstall(id);
      return { ok: true };
    } catch (error) {
      return reply.code(404).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get('/api/agents', async () => repo.listAgents());

  app.post('/api/agents', async (request, reply) => {
    const parsed = agentSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Agent 参数不合法', detail: parsed.error.message });
    const agent = repo.createAgent({
      ...parsed.data,
      permissions: {
        push: parsed.data.permissions?.push ?? false,
        merge: parsed.data.permissions?.merge ?? false,
        remoteShell: parsed.data.permissions?.remoteShell ?? false,
      },
    });
    return agent;
  });

  app.patch('/api/agents/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = agentSchema.partial().safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'Agent 参数不合法' });
    const current = repo.getAgent(id);
    if (!current) return reply.code(404).send({ error: 'Agent 不存在' });
    return repo.updateAgent(id, {
      ...parsed.data,
      permissions: { ...current.permissions, ...(parsed.data.permissions ?? {}) },
    });
  });

  app.delete('/api/agents/:id', async (request) => {
    const { id } = request.params as { id: string };
    repo.deleteAgent(id);
    return { ok: true };
  });

  app.get('/api/agents/:id/memories', async (request) => {
    const { id } = request.params as { id: string };
    return repo.listMemories(id);
  });

  app.post('/api/agents/:id/memories', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { content?: string };
    if (!body.content?.trim()) return reply.code(400).send({ error: '内容不能为空' });
    repo.addMemory(id, body.content.trim(), 'manual');
    return repo.listMemories(id);
  });

  app.delete('/api/agents/:id/memories/:memoryId', async (request) => {
    const { memoryId } = request.params as { memoryId: string };
    repo.deleteMemory(memoryId);
    return { ok: true };
  });

  // ----------------------------------------------------------------- machines

  app.get('/api/machines', async () => repo.listMachines());

  app.get('/api/ssh/suggestions', async () => readSshSuggestions());

  app.get('/api/machines/:id/browse', async (request, reply) => {
    const { id } = request.params as { id: string };
    const machine = repo.getMachine(id);
    if (!machine) return reply.code(404).send({ error: '机器不存在' });
    try {
      const host = await hosts.get(id);
      const result = await browseDirectories(host, (request.query as { path?: string }).path ?? null);
      return result;
    } catch (error) {
      return reply.code(409).send({ error: error instanceof HostError ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
  });

  app.post('/api/providers/models', async (request, reply) => {
    const body = (request.body ?? {}) as { baseUrl?: string; apiKey?: string; providerId?: string };
    if (!body.baseUrl?.trim()) return reply.code(400).send({ error: '请先填写接口地址' });
    let apiKey = body.apiKey?.trim() ?? '';
    if (!apiKey && body.providerId) {
      const cipher = repo.getProviderSecret(body.providerId);
      if (cipher) apiKey = await ctx.secrets.decrypt(cipher);
    }
    if (!apiKey) return reply.code(409).send({ error: '请先填写 API Key，或保存渠道后再获取' });
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      const response = await fetch(`${body.baseUrl.replace(/\/+$/, '')}/models`, {
        headers: { authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      const text = await response.text();
      if (!response.ok) return reply.code(409).send({ error: `HTTP ${response.status}：${text.slice(0, 300)}` });
      const parsed = JSON.parse(text) as { data?: { id?: string }[] } | { id?: string }[];
      const list = Array.isArray(parsed)
        ? parsed.map((item) => (typeof item === 'string' ? item : item?.id)).filter(Boolean)
        : (parsed.data ?? []).map((item) => item.id).filter(Boolean);
      return { models: [...new Set(list)] as string[] };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/machines', async (request, reply) => {
    const parsed = machineSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: '机器参数不合法', detail: parsed.error.message });
    const data = parsed.data;
    if (data.kind === 'wsl' && !data.host) {
      return reply.code(400).send({ error: 'WSL 机器需要发行版名称' });
    }
    if ((data.kind === 'ssh' || data.kind === 'cloud') && (!data.host || !data.user)) {
      return reply.code(400).send({ error: 'SSH/云机器需要地址与用户名' });
    }
    const secretCipher = data.password ? await ctx.secrets.encrypt(data.password) : null;
    const keyCipher = data.privateKey ? await ctx.secrets.encrypt(data.privateKey) : null;
    const passphraseCipher = data.passphrase ? await ctx.secrets.encrypt(data.passphrase) : null;
    const machine = repo.createMachine({
      name: data.name,
      kind: data.kind,
      host: data.host ?? null,
      port: data.port ?? (data.kind === 'ssh' || data.kind === 'cloud' ? 22 : null),
      user: data.user ?? null,
      authKind: data.authKind ?? (data.kind === 'ssh' || data.kind === 'cloud' ? 'key' : null),
      secretCipher: data.authKind === 'key' ? keyCipher : secretCipher,
      keyPath: data.keyPath ?? null,
      passphraseCipher,
      workRoot: data.workRoot,
      concurrency: data.concurrency ?? 3,
    });
    const probe = await hosts.probe(machine.id).catch((error) => ({ ok: false, steps: [], status: 'error' as const, statusDetail: String(error) }));
    return { machine: repo.getMachine(machine.id), probe };
  });

  app.patch('/api/machines/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = machineSchema.partial().safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: '机器参数不合法' });
    const machine = repo.getMachine(id);
    if (!machine) return reply.code(404).send({ error: '机器不存在' });
    const data = parsed.data;
    const patch: Record<string, unknown> = {
      name: data.name,
      host: data.host,
      port: data.port,
      user: data.user,
      authKind: data.authKind,
      keyPath: data.keyPath,
      workRoot: data.workRoot,
      concurrency: data.concurrency,
    };
    if (data.password) patch.secretCipher = await ctx.secrets.encrypt(data.password);
    if (data.privateKey) patch.secretCipher = await ctx.secrets.encrypt(data.privateKey);
    if (data.passphrase) patch.passphraseCipher = await ctx.secrets.encrypt(data.passphrase);
    hosts.invalidate(id);
    const updated = repo.updateMachine(id, patch as never);
    return updated;
  });

  app.delete('/api/machines/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const machine = repo.getMachine(id);
    if (!machine) return reply.code(404).send({ error: '机器不存在' });
    if (machine.kind === 'local') return reply.code(400).send({ error: '不能删除本机' });
    hosts.invalidate(id);
    repo.deleteMachine(id);
    return { ok: true };
  });

  app.post('/api/machines/:id/probe', async (request) => {
    const { id } = request.params as { id: string };
    return hosts.probe(id);
  });

  app.post('/api/machines/:id/verify', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { runtime?: string };
    if (!body.runtime || !presetById(body.runtime)) {
      return reply.code(400).send({ error: 'runtime 必须是已知的 CLI 执行器（如 cli:claude）' });
    }
    const result = await hosts.verifyCli(id, body.runtime);
    return { ...result, machine: repo.getMachine(id) };
  });

  app.post('/api/machines/:id/trust', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { fingerprint?: string };
    if (!body.fingerprint) return reply.code(400).send({ error: '缺少指纹' });
    hosts.trust(id, body.fingerprint);
    return hosts.probe(id);
  });

  // ----------------------------------------------------------------- projects

  app.get('/api/projects', async () => repo.listProjects());

  app.post('/api/projects', async (request, reply) => {
    const parsed = projectSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: '项目参数不合法', detail: parsed.error.message });
    const data = parsed.data;
    const machine = repo.getMachine(data.machineId);
    if (!machine) return reply.code(404).send({ error: '机器不存在' });
    try {
      const host = await hosts.get(machine.id);
      if (!(await isRepo(host, data.repoPath))) {
        return reply.code(400).send({
          error: `不是 git 仓库根目录：${data.repoPath}`,
          detail: '请填写仓库根目录（例如 git rev-parse --show-toplevel 的输出），不要填子目录。',
        });
      }
      const branches = await listBranches(host, data.repoPath);
      if (data.baseBranch && branches.length && !branches.includes(data.baseBranch)) {
        return reply.code(400).send({ error: `基线分支不存在：${data.baseBranch}`, detail: branches.join(', ') });
      }
    } catch (error) {
      return reply.code(409).send({ error: error instanceof HostError ? error.message : String(error), detail: error instanceof HostError ? error.detail : undefined });
    }
    const slugBase = path.basename(data.repoPath.replace(/[\\/]+$/, '')).toLowerCase().replace(/[^a-z0-9]+/g, '') || `project${Date.now() % 1000}`;
    const project = repo.createProject({
      name: data.name,
      slug: slugBase,
      icon: data.icon ?? '📁',
      machineId: data.machineId,
      repoPath: data.repoPath,
      remoteUrl: data.remoteUrl ?? null,
      baseBranch: data.baseBranch ?? 'main',
      mergeStrategy: data.mergeStrategy ?? 'merge',
      deleteBranchOnDone: data.deleteBranchOnDone ?? true,
      cliPlacement: data.cliPlacement ?? 'remote',
    });
    return project;
  });

  app.get('/api/projects/:id/rules', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!repo.getProject(id)) return reply.code(404).send({ error: '项目不存在' });
    return { content: repo.getProjectRules(id) };
  });

  app.put('/api/projects/:id/rules', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!repo.getProject(id)) return reply.code(404).send({ error: '项目不存在' });
    const { content } = (request.body ?? {}) as { content?: string };
    return { content: repo.saveProjectRules(id, String(content ?? '')) };
  });

  app.patch('/api/projects/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as Partial<Project>;
    const project = repo.getProject(id);
    if (!project) return reply.code(404).send({ error: '项目不存在' });
    return repo.updateProject(id, body);
  });

  app.get('/api/projects/:id/repos', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!repo.getProject(id)) return reply.code(404).send({ error: '项目不存在' });
    return { repos: repo.listProjectRepos(id) };
  });

  app.post('/api/projects/:id/repos', async (request, reply) => {
    const { id } = request.params as { id: string };
    const project = repo.getProject(id);
    if (!project) return reply.code(404).send({ error: '项目不存在' });
    const body = (request.body ?? {}) as { name?: string; repoPath?: string; baseBranch?: string; remoteUrl?: string };
    if (!body.repoPath?.trim()) return reply.code(400).send({ error: '仓库路径不能为空' });
    try {
      const host = await hosts.get(project.machineId);
      if (!(await isRepo(host, body.repoPath.trim()))) {
        return reply.code(400).send({ error: `不是 git 仓库根目录：${body.repoPath.trim()}` });
      }
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
    return repo.createProjectRepo({
      projectId: id,
      name: body.name?.trim() || body.repoPath.trim().split(/[\\/]/).pop() || 'repo',
      machineId: project.machineId,
      repoPath: body.repoPath.trim(),
      baseBranch: body.baseBranch?.trim() || project.baseBranch,
      remoteUrl: body.remoteUrl?.trim() || null,
    });
  });

  app.patch('/api/projects/:id/repos/:repoId', async (request, reply) => {
    const { repoId } = request.params as { id: string; repoId: string };
    const body = (request.body ?? {}) as { name?: string; repoPath?: string; baseBranch?: string; remoteUrl?: string | null };
    try {
      return repo.updateProjectRepo(repoId, {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.repoPath !== undefined ? { repoPath: body.repoPath } : {}),
        ...(body.baseBranch !== undefined ? { baseBranch: body.baseBranch } : {}),
        ...(body.remoteUrl !== undefined ? { remoteUrl: body.remoteUrl } : {}),
      });
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete('/api/projects/:id/repos/:repoId', async (request, reply) => {
    const { repoId } = request.params as { id: string; repoId: string };
    try {
      repo.deleteProjectRepo(repoId);
      return { ok: true };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete('/api/projects/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const force = String((request.query as { force?: string }).force ?? '') === '1';
    if (!repo.getProject(id)) return reply.code(404).send({ error: '项目不存在' });
    try {
      await orchestrator.deleteProject(id, force);
      return { ok: true };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get('/api/repo/info', async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    const machineId = query.machineId;
    const repoPath = query.path;
    if (!machineId || !repoPath) return reply.code(400).send({ error: '缺少 machineId 或 path' });
    try {
      const host = await hosts.get(machineId);
      const ok = await isRepo(host, repoPath);
      const branches = ok ? await listBranches(host, repoPath) : [];
      return { ok, branches };
    } catch (error) {
      return reply.code(409).send({
        error: error instanceof HostError ? error.message : String(error),
        detail: error instanceof HostError ? error.detail : undefined,
        ok: false,
        branches: [],
      });
    }
  });

  app.get('/api/projects/:id/branches', async (request, reply) => {
    const { id } = request.params as { id: string };
    const project = repo.getProject(id);
    if (!project) return reply.code(404).send({ error: '项目不存在' });
    try {
      const host = await hosts.get(project.machineId);
      return { branches: await listBranches(host, project.repoPath) };
    } catch (error) {
      return reply.code(409).send({ error: String(error) });
    }
  });

  // ---------------------------------------------------------------- providers

  const issueConfig = () => ({
    projectId: repo.getMeta('github_issue_project') ?? '',
    label: repo.getMeta('github_issue_label') ?? '',
    enabled: repo.getMeta('github_issue_enabled') === '1',
    tokenConfigured: Boolean(repo.getMeta('github_token')),
  });

  app.get('/api/github/issues/config', async () => issueConfig());

  app.put('/api/github/issues/config', async (request) => {
    const body = (request.body ?? {}) as { projectId?: string; label?: string; enabled?: boolean };
    if (body.projectId !== undefined) repo.setMeta('github_issue_project', String(body.projectId));
    if (body.label !== undefined) repo.setMeta('github_issue_label', String(body.label));
    if (body.enabled !== undefined) repo.setMeta('github_issue_enabled', body.enabled ? '1' : '0');
    return issueConfig();
  });

  app.post('/api/github/issues/sync', async (request, reply) => {
    try {
      const result = await syncGithubIssues(repo, ctx.secrets);
      for (const task of result.tasks) bus.publish({ type: 'task.update', taskId: task.id, payload: { githubIssue: true } });
      return result;
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get('/api/hooks/config', async () => ({ configured: Boolean(repo.getMeta('external_webhook_secret')) }));

  app.put('/api/hooks/config', async (request, reply) => {
    const body = (request.body ?? {}) as { secret?: string };
    const secret = (body.secret ?? '').trim();
    if (secret.length < 8) return reply.code(400).send({ error: 'Secret 至少 8 位' });
    repo.setMeta('external_webhook_secret', secret);
    return { configured: true };
  });

  app.post('/api/hooks/external', async (request, reply) => {
    const expected = repo.getMeta('external_webhook_secret');
    if (!expected) return reply.code(404).send({ error: '未配置外部入口' });
    if (String(request.headers['x-yfy-secret'] ?? '') !== expected) return reply.code(401).send({ error: 'unauthorized' });
    const body = (request.body ?? {}) as { projectId?: string; title?: string; spec?: string; origin?: string };
    const projectId = body.projectId || repo.getMeta('github_issue_project') || repo.listProjects()[0]?.id;
    const project = projectId ? repo.getProject(projectId) : null;
    const title = (body.title ?? '').trim();
    if (!project || !title) return reply.code(400).send({ error: 'projectId 与 title 必填' });
    const origin = body.origin?.trim() || `webhook:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    if (repo.findTaskByOrigin(origin)) return { ok: true, duplicate: true };
    const task = repo.createTask({ projectId: project.id, title, spec: body.spec ?? '', origin, createdBy: 'mcp' });
    bus.publish({ type: 'task.update', taskId: task.id, payload: { external: true } });
    return { ok: true, task };
  });

  const publicRemote = (item: { id: string; name: string; url: string; tokenCipher: string | null; createdAt: number }) => ({
    id: item.id,
    name: item.name,
    url: item.url,
    hasToken: Boolean(item.tokenCipher),
    createdAt: item.createdAt,
  });

  app.get('/api/remotes', async () => ({ servers: repo.remoteServers().map(publicRemote) }));

  app.post('/api/remotes', async (request, reply) => {
    const body = (request.body ?? {}) as { name?: string; url?: string; token?: string };
    if (!body.url?.trim()) return reply.code(400).send({ error: 'URL 不能为空' });
    const url = body.url.trim().replace(/\/+$/, '');
    const server = repo.createRemoteServer({
      name: body.name?.trim() || url,
      url,
      tokenCipher: body.token ? await ctx.secrets.encrypt(body.token) : null,
    });
    return publicRemote(server);
  });

  app.patch('/api/remotes/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { name?: string; url?: string; token?: string };
    try {
      const server = repo.updateRemoteServer(id, {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.url !== undefined ? { url: body.url.replace(/\/+$/, '') } : {}),
        ...(body.token !== undefined ? { tokenCipher: body.token ? await ctx.secrets.encrypt(body.token) : null } : {}),
      });
      return publicRemote(server);
    } catch (error) {
      return reply.code(404).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete('/api/remotes/:id', async (request) => {
    repo.deleteRemoteServer((request.params as { id: string }).id);
    return { ok: true };
  });

  app.get('/api/remotes/:id/browse', async (request, reply) => {
    const server = repo.remoteServers().find((item) => item.id === (request.params as { id: string }).id);
    if (!server) return reply.code(404).send({ error: '远程实例不存在' });
    const token = server.tokenCipher ? await ctx.secrets.decrypt(server.tokenCipher) : '';
    const headers = token ? { 'x-yfy-token': token } : {};
    try {
      const [bootstrapResponse, tasksResponse] = await Promise.all([
        fetch(`${server.url}/api/bootstrap${token ? `?t=${encodeURIComponent(token)}` : ''}`, { headers, signal: AbortSignal.timeout(10_000) }),
        fetch(`${server.url}/api/tasks${token ? `?t=${encodeURIComponent(token)}` : ''}`, { headers, signal: AbortSignal.timeout(10_000) }),
      ]);
      if (!bootstrapResponse.ok) return { ok: false, error: `HTTP ${bootstrapResponse.status}` };
      const bootstrap = (await bootstrapResponse.json()) as { projects?: { id: string; name: string }[] };
      const taskPayload = tasksResponse.ok ? ((await tasksResponse.json()) as { tasks?: unknown[] } | unknown[]) : [];
      const tasks = Array.isArray(taskPayload) ? taskPayload : (taskPayload.tasks ?? []);
      return {
        ok: true,
        projects: bootstrap.projects ?? [],
        tasks: (tasks as { id: string; seq: number; title: string; phase: string }[]).slice(0, 30),
      };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  app.get('/api/remotes/:id/go', async (request, reply) => {
    const server = repo.remoteServers().find((item) => item.id === (request.params as { id: string }).id);
    if (!server) return reply.code(404).send({ error: '远程实例不存在' });
    const path = (request.query as { path?: string }).path ?? '/';
    if (!path.startsWith('/')) return reply.code(400).send({ error: 'path 必须以 / 开头' });
    const token = server.tokenCipher ? await ctx.secrets.decrypt(server.tokenCipher) : '';
    const target = `${server.url}${path}${path.includes('?') ? '&' : '?'}${token ? `t=${encodeURIComponent(token)}` : ''}`;
    return reply.code(302).redirect(target);
  });

  app.post('/api/remotes/:id/check', async (request, reply) => {
    const server = repo.remoteServers().find((item) => item.id === (request.params as { id: string }).id);
    if (!server) return reply.code(404).send({ error: '远程实例不存在' });
    const token = server.tokenCipher ? await ctx.secrets.decrypt(server.tokenCipher) : '';
    try {
      const response = await fetch(`${server.url}/api/health${token ? `?t=${encodeURIComponent(token)}` : ''}`, {
        headers: token ? { 'x-yfy-token': token } : {},
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
      const health = (await response.json()) as { version?: string };
      return { ok: true, version: health.version ?? null };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  const OAUTH_PROVIDERS: Record<string, { name: string; authUrl: string; tokenUrl: string; scopes: string; style: 'body' | 'basic' }> = {
    linear: { name: 'Linear', authUrl: 'https://linear.app/oauth/authorize', tokenUrl: 'https://api.linear.app/oauth/token', scopes: 'read,write', style: 'body' },
    slack: { name: 'Slack', authUrl: 'https://slack.com/oauth/v2/authorize', tokenUrl: 'https://slack.com/api/oauth.v2.access', scopes: 'channels:history,channels:read,chat:write', style: 'body' },
    notion: { name: 'Notion', authUrl: 'https://api.notion.com/v1/oauth/authorize', tokenUrl: 'https://api.notion.com/v1/oauth/token', scopes: '', style: 'basic' },
    github: { name: 'GitHub', authUrl: 'https://github.com/login/oauth/authorize', tokenUrl: 'https://github.com/login/oauth/access_token', scopes: 'repo read:user', style: 'body' },
  };
  const oauthStates = new Map<string, { provider: string; redirectUri: string; createdAt: number }>();
  const oauthConfig = (provider: string) => {
    try {
      return JSON.parse(repo.getMeta(`oauth_app_${provider}`) ?? '{}') as { clientId?: string; authUrl?: string; tokenUrl?: string; redirectBase?: string; scopes?: string };
    } catch {
      return {};
    }
  };

  app.get('/api/computer/screen', async (request, reply) => {
    try {
      return await captureScreen();
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/computer/click', async (request, reply) => {
    const body = (request.body ?? {}) as { x?: number; y?: number; button?: 'left' | 'right' };
    try {
      await clickScreen(Number(body.x ?? 0), Number(body.y ?? 0), body.button === 'right' ? 'right' : 'left');
      return { ok: true };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/computer/type', async (request, reply) => {
    const body = (request.body ?? {}) as { text?: string };
    try {
      await typeText(String(body.text ?? ''));
      return { ok: true };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/computer/key', async (request, reply) => {
    const body = (request.body ?? {}) as { key?: string };
    try {
      await sendKey(String(body.key ?? ''));
      return { ok: true };
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get('/api/agents/:id/accounts', async (request) => ({ accounts: repo.listAgentAccounts((request.params as { id: string }).id) }));

  app.post('/api/agents/:id/accounts', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { label?: string; runtime?: string; providerId?: string; model?: string; thinking?: string; quotaRemaining?: number };
    if (!body.label?.trim()) return reply.code(400).send({ error: '账号名称不能为空' });
    if (!repo.getAgent(id)) return reply.code(404).send({ error: 'Agent 不存在' });
    const accountId = repo.addAgentAccount({
      agentId: id,
      label: body.label.trim(),
      runtime: body.runtime ?? null,
      providerId: body.providerId ?? null,
      model: body.model ?? null,
      thinking: body.thinking ?? null,
      quotaRemaining: typeof body.quotaRemaining === 'number' ? body.quotaRemaining : null,
    });
    return reply.code(201).send({ id: accountId });
  });

  app.post('/api/agent-accounts/:id/activate', async (request, reply) => {
    try {
      return { ok: true, agent: repo.activateAgentAccount((request.params as { id: string }).id) };
    } catch (error) {
      return reply.code(404).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete('/api/agent-accounts/:id', async (request) => {
    repo.deleteAgentAccount((request.params as { id: string }).id);
    return { ok: true };
  });

  app.get('/api/members', async () => ({ members: repo.listMembers() }));

  app.post('/api/members', async (request, reply) => {
    const body = (request.body ?? {}) as { name?: string; role?: string; username?: string; password?: string };
    const name = (body.name ?? '').trim();
    if (!name) return reply.code(400).send({ error: '成员名称不能为空' });
    const role: Role = isRole(body.role) ? body.role : 'member';
    const username = (body.username ?? '').trim().toLowerCase();
    if (username && !isValidUsername(username)) {
      return reply.code(400).send({ error: '用户名只能包含字母、数字、点、下划线和短横线（2–32 位）' });
    }
    if (username && repo.getCredential(username)) return reply.code(409).send({ error: '该用户名已被占用' });
    if (body.password && body.password.length < MIN_PASSWORD_LENGTH) {
      return reply.code(400).send({ error: `密码至少 ${MIN_PASSWORD_LENGTH} 位` });
    }
    const id = crypto.randomUUID();
    repo.addMember({ id, name, avatar: '', role, username: username || null });
    if (username && body.password) repo.setCredential(id, username, await hashPassword(body.password));
    return reply.code(201).send({ id });
  });

  /** Renames, re-roles and hands out (or resets) a member's sign-in. */
  app.patch('/api/members/:id', async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const member = repo.listMembers().find((item) => item.id === id);
    if (!member) return reply.code(404).send({ error: '成员不存在' });
    const body = (request.body ?? {}) as { name?: string; role?: string; username?: string | null; password?: string };
    if (body.name !== undefined) {
      const name = body.name.trim();
      if (!name) return reply.code(400).send({ error: '成员名称不能为空' });
      repo.renameMember(id, name);
    }
    if (body.role !== undefined) {
      if (!isRole(body.role)) return reply.code(400).send({ error: '角色只能是 admin / member / viewer' });
      // Never leave the team without an admin — that would lock everyone out.
      if (member.role === 'admin' && body.role !== 'admin') {
        const admins = repo.listMembers().filter((item) => item.role === 'admin');
        if (admins.length <= 1) return reply.code(409).send({ error: '至少要保留一名管理员' });
      }
      repo.setMemberRole(id, body.role);
    }
    if (body.username !== undefined) {
      const username = (body.username ?? '').trim().toLowerCase();
      if (username && !isValidUsername(username)) {
        return reply.code(400).send({ error: '用户名只能包含字母、数字、点、下划线和短横线（2–32 位）' });
      }
      if (username) {
        const taken = repo.getCredential(username);
        if (taken && taken.memberId !== id) return reply.code(409).send({ error: '该用户名已被占用' });
      }
      repo.setMemberUsername(id, username || null);
      if (!username) repo.deleteCredential(id);
      else if (body.password) repo.setCredential(id, username, await hashPassword(body.password));
    } else if (body.password) {
      if (!member.username) return reply.code(400).send({ error: '请先设置用户名' });
      if (body.password.length < MIN_PASSWORD_LENGTH) return reply.code(400).send({ error: `密码至少 ${MIN_PASSWORD_LENGTH} 位` });
      repo.setCredential(id, member.username, await hashPassword(body.password));
    }
    return { ok: true };
  });

  app.delete('/api/members/:id', async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const member = repo.listMembers().find((item) => item.id === id);
    if (!member) return { ok: true };
    if (member.role === 'admin' && repo.listMembers().filter((item) => item.role === 'admin').length <= 1) {
      return reply.code(409).send({ error: '至少要保留一名管理员' });
    }
    repo.deleteCredential(id);
    repo.deleteMember(id);
    return { ok: true };
  });

  app.get('/api/push/key', async () => {
    const keys = await ensureVapid(repo, ctx.secrets);
    return { publicKey: keys.publicKey, subscriptions: listSubscriptions(repo).length };
  });

  app.post('/api/push/subscribe', async (request, reply) => {
    const body = (request.body ?? {}) as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    if (!body.endpoint || !body.keys?.p256dh || !body.keys?.auth) return reply.code(400).send({ error: '推送订阅不完整' });
    saveSubscription(repo, { endpoint: body.endpoint, keys: { p256dh: body.keys.p256dh, auth: body.keys.auth } });
    return { ok: true, subscriptions: listSubscriptions(repo).length };
  });

  app.post('/api/push/unsubscribe', async (request) => {
    const body = (request.body ?? {}) as { endpoint?: string };
    if (body.endpoint) removeSubscription(repo, body.endpoint);
    return { ok: true, subscriptions: listSubscriptions(repo).length };
  });

  app.post('/api/push/test', async () => sendToAll(repo, ctx.secrets, { title: '易付云工作台', body: '推送连接成功', url: '/' }));

  app.get('/api/secrets', async () => ({
    secrets: repo.teamSecrets().map((item) => ({ key: item.key, note: item.note, updatedAt: item.updatedAt })),
  }));

  app.put('/api/secrets/:key', async (request, reply) => {
    const key = (request.params as { key: string }).key;
    const body = (request.body ?? {}) as { value?: string; note?: string };
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(key)) return reply.code(400).send({ error: 'Secret key 不合法' });
    if (!body.value) return reply.code(400).send({ error: 'Secret 值不能为空' });
    repo.saveTeamSecret(key, await ctx.secrets.encrypt(body.value), body.note ?? null);
    return { ok: true };
  });

  app.delete('/api/secrets/:key', async (request) => {
    repo.deleteTeamSecret((request.params as { key: string }).key);
    return { ok: true };
  });

  app.get('/api/daemons', async () => ({ workers: repo.daemonWorkers(), configured: Boolean(repo.getMeta('daemon_token_cipher')) }));

  app.post('/api/daemons/token', async () => {
    const token = crypto.randomBytes(24).toString('hex');
    repo.setMeta('daemon_token_cipher', await ctx.secrets.encrypt(token));
    return { token };
  });

  app.delete('/api/daemons/:id', async (request) => {
    repo.deleteDaemonWorker((request.params as { id: string }).id);
    return { ok: true };
  });

  app.post('/api/daemons/register', async (request, reply) => {
    const cipher = repo.getMeta('daemon_token_cipher');
    if (!cipher) return reply.code(404).send({ error: '未配置 daemon token' });
    const expected = await ctx.secrets.decrypt(cipher);
    if (String(request.headers['x-yfy-daemon-token'] ?? '') !== expected) return reply.code(401).send({ error: 'unauthorized' });
    const body = (request.body ?? {}) as { name?: string; hostname?: string; runtimes?: Record<string, string>; concurrency?: number };
    if (!body.hostname?.trim()) return reply.code(400).send({ error: 'hostname required' });
    repo.upsertDaemonWorker({ name: body.name?.trim() || body.hostname.trim(), hostname: body.hostname.trim(), runtimes: body.runtimes ?? {}, concurrency: Math.max(1, Math.min(32, Number(body.concurrency) || 1)) });
    return { ok: true };
  });

  app.get('/api/bots/config', async () => ({ configured: Boolean(repo.getMeta('bot_token_cipher')), endpoint: '/api/bots/message' }));

  app.post('/api/bots/token', async () => {
    const token = crypto.randomBytes(24).toString('hex');
    repo.setMeta('bot_token_cipher', await ctx.secrets.encrypt(token));
    return { token, endpoint: '/api/bots/message' };
  });

  app.delete('/api/bots/token', async () => {
    repo.setMeta('bot_token_cipher', '');
    return { ok: true };
  });

  app.post('/api/bots/message', async (request, reply) => {
    const cipher = repo.getMeta('bot_token_cipher');
    if (!cipher) return reply.code(404).send({ error: '未配置 Bot' });
    const expected = await ctx.secrets.decrypt(cipher);
    if (String(request.headers['x-yfy-bot-token'] ?? '') !== expected) return reply.code(401).send({ error: 'unauthorized' });
    const body = (request.body ?? {}) as { text?: string; topicId?: string };
    const text = (body.text ?? '').trim();
    if (!text) return reply.code(400).send({ error: '消息不能为空' });
    const topic = (body.topicId ? repo.getTopic(body.topicId) : repo.listTopics()[0]) ?? repo.createTopic('Bot');
    repo.addMessage({ scope: 'topic', topicId: topic.id, role: 'user', kind: 'text', content: text });
    repo.touchTopic(topic.id);
    if (!repo.listProjects().length) {
      const replyMessage = repo.addMessage({ scope: 'topic', topicId: topic.id, role: 'chief', kind: 'text', content: '还没有项目，请先在应用里创建项目。' });
      return { topicId: topic.id, reply: replyMessage, created: [] };
    }
    const chiefAgentId = repo.getSettings().chiefAgentId;
    const chiefAgent = chiefAgentId ? repo.getAgent(chiefAgentId) : null;
    const provider = await resolveProvider(repo, ctx.secrets, chiefAgent ?? null).catch(() => null);
    const outcome = await runChief({
      repo,
      orchestrator,
      project: repo.listProjects()[0] ?? null,
      agents: repo.listAgents(),
      text,
      taskIndex: repo.listTasks({}),
      provider,
      topicId: topic.id,
    });
    const replyMessage = repo.addMessage({ scope: 'topic', topicId: topic.id, role: 'chief', kind: 'text', content: outcome.reply });
    for (const task of outcome.created) {
      repo.addMessage({ scope: 'topic', topicId: topic.id, role: 'system', kind: 'plan-chip', content: 'plan.ready', meta: { taskId: task.id, seq: task.seq } });
    }
    return { topicId: topic.id, reply: replyMessage, created: outcome.created.map((task) => ({ id: task.id, seq: task.seq, title: task.title })) };
  });

  app.get('/api/oauth/providers', async () => {
    const connections = repo.oauthConnections();
    return {
      providers: Object.entries(OAUTH_PROVIDERS).map(([id, definition]) => {
        const config = oauthConfig(id);
        const connection = connections.find((item) => item.provider === id);
        return {
          id,
          name: definition.name,
          scopes: config.scopes ?? definition.scopes,
          configured: Boolean(config.clientId && repo.getMeta(`oauth_secret_${id}`)),
          connected: Boolean(connection),
          account: connection?.account ?? null,
          expiresAt: connection?.expiresAt ?? null,
          redirectBase: config.redirectBase ?? null,
        };
      }),
    };
  });

  app.put('/api/oauth/providers/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!OAUTH_PROVIDERS[id]) return reply.code(404).send({ error: '不支持的 OAuth 提供方' });
    const body = (request.body ?? {}) as { clientId?: string; clientSecret?: string; authUrl?: string; tokenUrl?: string; redirectBase?: string; scopes?: string };
    const current = oauthConfig(id);
    repo.setMeta(`oauth_app_${id}`, JSON.stringify({
      clientId: body.clientId?.trim() || current.clientId,
      authUrl: body.authUrl?.trim() || current.authUrl,
      tokenUrl: body.tokenUrl?.trim() || current.tokenUrl,
      redirectBase: body.redirectBase?.trim() || current.redirectBase,
      scopes: body.scopes?.trim() || current.scopes,
    }));
    if (body.clientSecret?.trim()) repo.setMeta(`oauth_secret_${id}`, await ctx.secrets.encrypt(body.clientSecret.trim()));
    return { ok: true };
  });

  app.get('/api/oauth/connections', async () => {
    return {
      connections: repo.oauthConnections().map((item) => ({
        id: item.id,
        provider: item.provider,
        account: item.account,
        expiresAt: item.expiresAt,
        scopes: item.scopes,
        updatedAt: item.updatedAt,
      })),
    };
  });

  app.delete('/api/oauth/connections/:provider', async (request) => {
    repo.deleteOAuthConnection((request.params as { provider: string }).provider);
    return { ok: true };
  });

  app.get('/api/oauth/:provider/start', async (request, reply) => {
    const { provider } = request.params as { provider: string };
    const definition = OAUTH_PROVIDERS[provider];
    if (!definition) return reply.code(404).send({ error: '不支持的 OAuth 提供方' });
    const config = oauthConfig(provider);
    if (!config.clientId) return reply.code(409).send({ error: '请先配置 Client ID' });
    const state = crypto.randomBytes(18).toString('hex');
    const host = String(request.headers.host ?? '127.0.0.1:8787');
    const base = config.redirectBase || repo.getSettings().appBaseUrl || `http://${host}`;
    const redirectUri = `${base.replace(/\/+$/, '')}/api/oauth/${provider}/callback`;
    oauthStates.set(state, { provider, redirectUri, createdAt: Date.now() });
    const authUrl = config.authUrl || definition.authUrl;
    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      state,
      ...(config.scopes || definition.scopes ? { scope: config.scopes || definition.scopes } : {}),
    });
    if (provider === 'notion') params.set('owner', 'user');
    return { url: `${authUrl}?${params.toString()}` };
  });

  app.get('/api/oauth/:provider/callback', async (request, reply) => {
    const { provider } = request.params as { provider: string };
    const definition = OAUTH_PROVIDERS[provider];
    const query = request.query as { code?: string; state?: string; error?: string };
    const html = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{font-family:system-ui;background:#0a0c0f;color:#e8ecf1;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}main{max-width:520px;padding:24px;border:1px solid #232a33;border-radius:16px;background:#11151a}h1{font-size:18px}p{color:#8a94a6;line-height:1.6}</style></head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;
    if (!definition) return reply.code(404).type('text/html').send(html('不支持的提供方', '请回到应用检查配置。'));
    if (query.error) return reply.type('text/html').send(html('授权被取消', String(query.error)));
    if (!query.code || !query.state) return reply.code(400).type('text/html').send(html('授权失败', '缺少 code 或 state。'));
    const pending = oauthStates.get(query.state);
    oauthStates.delete(query.state);
    if (!pending || pending.provider !== provider || Date.now() - pending.createdAt > 10 * 60_000) {
      return reply.code(400).type('text/html').send(html('授权失败', 'state 无效或已过期，请重新发起授权。'));
    }
    const config = oauthConfig(provider);
    if (!config.clientId) return reply.code(409).type('text/html').send(html('未配置', '缺少 Client ID。'));
    const secretCipher = repo.getMeta(`oauth_secret_${provider}`);
    const clientSecret = secretCipher ? await ctx.secrets.decrypt(secretCipher) : '';
    const tokenUrl = config.tokenUrl || definition.tokenUrl;
    try {
      const form = new URLSearchParams({ code: query.code, redirect_uri: pending.redirectUri, grant_type: 'authorization_code', client_id: config.clientId });
      if (definition.style === 'body') {
        if (clientSecret) form.set('client_secret', clientSecret);
      }
      const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
      if (definition.style === 'basic') headers.authorization = `Basic ${Buffer.from(`${config.clientId}:${clientSecret}`).toString('base64')}`;
      const response = await fetch(tokenUrl, { method: 'POST', headers, body: form.toString(), signal: AbortSignal.timeout(30_000) });
      const raw = await response.text();
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        payload = Object.fromEntries(new URLSearchParams(raw));
      }
      const accessToken = String(payload.access_token ?? '');
      if (!response.ok || !accessToken) {
        return reply.type('text/html').send(html('授权失败', String(payload.error_description ?? payload.error ?? `HTTP ${response.status}`)));
      }
      const refreshToken = payload.refresh_token ? String(payload.refresh_token) : null;
      const expiresIn = Number(payload.expires_in ?? 0);
      repo.saveOAuthConnection({
        provider,
        account: payload.team ? String((payload.team as { name?: string }).name ?? '') : null,
        accessCipher: await ctx.secrets.encrypt(accessToken),
        refreshCipher: refreshToken ? await ctx.secrets.encrypt(refreshToken) : null,
        expiresAt: expiresIn ? Date.now() + expiresIn * 1000 : null,
        scopes: payload.scope ? String(payload.scope) : null,
      });
      return reply.type('text/html').send(html('授权成功', '可以关闭此页面，回到易付云工作台继续。'));
    } catch (error) {
      return reply.type('text/html').send(html('授权失败', error instanceof Error ? error.message : String(error)));
    }
  });

  const connectorConfig = () => ({
    projectId: repo.getMeta('connector_project') ?? '',
    slack: { configured: Boolean(repo.getMeta('connector_slack_token')), channel: repo.getMeta('connector_slack_channel') ?? '' },
    linear: { configured: Boolean(repo.getMeta('connector_linear_key')), team: repo.getMeta('connector_linear_team') ?? '' },
    jira: {
      configured: Boolean(repo.getMeta('connector_jira_token')),
      domain: repo.getMeta('connector_jira_domain') ?? '',
      email: repo.getMeta('connector_jira_email') ?? '',
      jql: repo.getMeta('connector_jira_jql') ?? '',
    },
  });

  app.get('/api/connectors/config', async () => connectorConfig());

  app.put('/api/connectors/config', async (request) => {
    const body = (request.body ?? {}) as Record<string, string | undefined>;
    const secret = async (key: string, value?: string) => {
      if (value === undefined) return;
      repo.setMeta(key, value ? await ctx.secrets.encrypt(value) : '');
    };
    if (body.projectId !== undefined) repo.setMeta('connector_project', body.projectId);
    if (body.slackChannel !== undefined) repo.setMeta('connector_slack_channel', body.slackChannel);
    if (body.linearTeam !== undefined) repo.setMeta('connector_linear_team', body.linearTeam);
    if (body.jiraDomain !== undefined) repo.setMeta('connector_jira_domain', body.jiraDomain.replace(/^https?:\/\//, '').replace(/\/+$/, ''));
    if (body.jiraEmail !== undefined) repo.setMeta('connector_jira_email', body.jiraEmail);
    if (body.jiraJql !== undefined) repo.setMeta('connector_jira_jql', body.jiraJql);
    await secret('connector_slack_token', body.slackToken);
    await secret('connector_linear_key', body.linearKey);
    await secret('connector_jira_token', body.jiraToken);
    return connectorConfig();
  });

  app.get('/api/connectors/items', async (request, reply) => {
    const query = request.query as { provider?: string };
    const provider = query.provider ?? 'linear';
    if (!['linear', 'jira', 'slack'].includes(provider)) return reply.code(400).send({ error: '不支持的连接器' });
    try {
      return await listConnectorItems(repo, ctx.secrets, provider as 'linear' | 'jira' | 'slack');
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/connectors/sync', async (request, reply) => {
    try {
      const result = await syncConnectors(repo, ctx.secrets);
      for (const connector of Object.values(result)) {
        for (const task of connector.tasks) bus.publish({ type: 'task.update', taskId: task.id, payload: { connector: true } });
      }
      return result;
    } catch (error) {
      return reply.code(409).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get('/api/github/config', async () => ({ configured: Boolean(repo.getMeta('github_token')) }));

  app.put('/api/github/config', async (request, reply) => {
    const body = (request.body ?? {}) as { token?: string };
    const token = (body.token ?? '').trim();
    if (!token) return reply.code(400).send({ error: 'Token 不能为空' });
    repo.setMeta('github_token', await ctx.secrets.encrypt(token));
    return { configured: true };
  });

  app.delete('/api/github/config', async () => {
    repo.setMeta('github_token', '');
    return { configured: false };
  });

  app.get('/api/providers', async () => repo.listProviders());

  /** One-shot setup for the built-in Yunapi relay: key → decision model + multi-agent. */
  app.post('/api/providers/yunapi', async (request, reply) => {
    const body = (request.body ?? {}) as {
      apiKey?: string;
      model?: string;
      useAsDecision?: boolean;
      applyToAgents?: boolean;
      /** Optional per-agent model overrides (agentId → model id). */
      agentModels?: Record<string, string>;
      /** Probe the channel after saving (default true). */
      test?: boolean;
    };
    const model = body.model?.trim() || YUNAPI.defaultModel;
    const existing = findYunapiProvider(repo.listProviders());
    const apiKey = body.apiKey?.trim() ?? '';
    if (!apiKey && !(existing?.hasKey)) {
      return reply.code(400).send({ error: '请先填写 Yunapi API Key' });
    }

    const cipher = apiKey ? await ctx.secrets.encrypt(apiKey) : undefined;
    let provider;
    if (existing) {
      repo.updateProvider(existing.id, {
        name: YUNAPI.name,
        baseUrl: YUNAPI.baseUrl,
        model,
        ...(cipher !== undefined ? { apiKeyCipher: cipher } : {}),
      });
      provider = repo.listProviders().find((item) => item.id === existing.id)!;
    } else {
      provider = repo.upsertProvider({
        id: YUNAPI.id,
        name: YUNAPI.name,
        baseUrl: YUNAPI.baseUrl,
        model,
        apiKeyCipher: cipher ?? null,
      });
    }

    const useAsDecision = body.useAsDecision !== false;
    const applyToAgents = body.applyToAgents !== false;
    if (useAsDecision) {
      repo.saveSettings({ routerMode: 'llm', routerProviderId: provider.id });
    }

    let agentsUpdated = 0;
    if (applyToAgents) {
      for (const agent of repo.listAgents()) {
        // Keep CLI agents on their own runtimes; bind mock / API agents to Yunapi.
        const runtime = agent.runtime.startsWith('cli:') ? agent.runtime : 'api:openai';
        const override = body.agentModels?.[agent.id]?.trim();
        repo.updateAgent(agent.id, {
          runtime,
          providerId: provider.id,
          model: override || model,
        });
        agentsUpdated += 1;
      }
    }

    const shouldTest = body.test !== false;
    const test = shouldTest ? await testStoredProvider(repo, ctx.secrets, provider) : null;

    return {
      provider,
      settings: repo.getSettings(),
      agentsUpdated,
      agents: repo.listAgents(),
      test,
    };
  });

  const createTaskFromSchedule = (schedule: Schedule, createdBy: 'mcp' | 'human') => {
    const ts = Date.now();
    const task = repo.createTask({
      projectId: schedule.projectId,
      title: schedule.title,
      spec: schedule.spec,
      agentId: schedule.agentId,
      origin: `schedule:${schedule.id}:${ts}`,
      createdBy,
    });
    repo.markScheduleRun(schedule.id, ts);
    bus.publish({ type: 'task.update', taskId: task.id, payload: { schedule: true } });
    if (schedule.mode === 'run') {
      void orchestrator.start(task.id, { mode: 'run' }).catch(() => undefined);
    }
    return { scheduleId: schedule.id, taskId: task.id, title: task.title };
  };

  const runDueSchedules = async (force: boolean) => {
    const due = repo.dueSchedules(Date.now(), force);
    return { created: due.map((schedule) => createTaskFromSchedule(schedule, 'mcp')) };
  };

  app.get('/api/schedules', async () => {
    // Each generated run is a task whose origin is `schedule:<id>:<timestamp>`;
    // surface the newest one so the UI can link its run history.
    const latest = new Map<string, string>();
    for (const task of repo.listTasks({})) {
      const match = /^schedule:([^:]+):/.exec(task.origin ?? '');
      if (!match || latest.has(match[1])) continue;
      latest.set(match[1], task.id);
    }
    return { schedules: repo.listSchedules().map((schedule) => ({ ...schedule, lastTaskId: latest.get(schedule.id) ?? null })) };
  });

  app.post('/api/schedules', async (request, reply) => {
    const body = (request.body ?? {}) as { projectId?: string; title?: string; spec?: string; agentId?: string | null; mode?: 'plan' | 'run'; intervalMinutes?: number; dailyTime?: string };
    if (!body.projectId || !body.title?.trim()) return reply.code(400).send({ error: '项目与标题不能为空' });
    const dailyTime = body.dailyTime?.trim() ?? '';
    if (dailyTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(dailyTime)) return reply.code(400).send({ error: '时间格式应为 HH:MM' });
    if (!dailyTime && (!body.intervalMinutes || body.intervalMinutes < 1)) return reply.code(400).send({ error: '间隔至少 1 分钟，或设置每日时间' });
    const schedule = repo.createSchedule({
      projectId: body.projectId,
      title: body.title.trim(),
      spec: body.spec ?? '',
      agentId: body.agentId ?? null,
      mode: body.mode === 'run' ? 'run' : 'plan',
      intervalMinutes: body.intervalMinutes,
      dailyTime: dailyTime || null,
    });
    return schedule;
  });

  app.patch('/api/schedules/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return repo.updateSchedule(id, (request.body ?? {}) as never);
    } catch (error) {
      return reply.code(404).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete('/api/schedules/:id', async (request) => {
    const { id } = request.params as { id: string };
    repo.deleteSchedule(id);
    return { ok: true };
  });

  // Run one schedule right away, from the UI or a script, without waiting for
  // its next slot and without touching the other entries.
  app.post('/api/schedules/:id/run', async (request, reply) => {
    const { id } = request.params as { id: string };
    const schedule = repo.listSchedules().find((item) => item.id === id);
    if (!schedule) return reply.code(404).send({ error: '自动化任务不存在' });
    return { created: createTaskFromSchedule(schedule, 'human') };
  });

  app.post('/api/schedules/run-due', async (request) => {
    const force = (request.query as { force?: string }).force === '1';
    return runDueSchedules(force);
  });

  app.get('/api/network', async (request) => ({
    port: request.socket.localPort ?? null,
    addresses: Object.values(os.networkInterfaces())
      .flatMap((items) => items ?? [])
      .filter((item) => item.family === 'IPv4' && !item.internal)
      .map((item) => item.address),
  }));

  app.get('/api/runs', async (request) => {
    const query = request.query as { limit?: string; status?: string };
    const runs = repo.recentRuns(Math.min(500, Math.max(1, Number(query.limit) || 200)));
    return { runs: query.status ? runs.filter((run) => run.status === query.status) : runs };
  });

  app.get('/api/usage', async () => ({ ...summarizeUsage(repo), ...usageSnapshot() }));

  app.post('/api/providers', async (request, reply) => {
    const body = (request.body ?? {}) as { name?: string; baseUrl?: string; model?: string; apiKey?: string };
    if (!body.name || !body.baseUrl || !body.model) return reply.code(400).send({ error: '名称、地址与模型不能为空' });
    const cipher = body.apiKey ? await ctx.secrets.encrypt(body.apiKey) : null;
    return repo.createProvider({ name: body.name, baseUrl: body.baseUrl, model: body.model, apiKeyCipher: cipher });
  });

  app.patch('/api/providers/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { name?: string; baseUrl?: string; model?: string; apiKey?: string };
    const patch: Record<string, unknown> = { name: body.name, baseUrl: body.baseUrl, model: body.model };
    if (body.apiKey) patch.apiKeyCipher = await ctx.secrets.encrypt(body.apiKey);
    repo.updateProvider(id, patch);
    return repo.listProviders();
  });

  app.post('/api/providers/:id/test', async (request, reply) => {
    const { id } = request.params as { id: string };
    const provider = repo.listProviders().find((item) => item.id === id);
    if (!provider) return reply.code(404).send({ error: 'Provider 不存在' });
    const result = await testStoredProvider(repo, ctx.secrets, provider);
    if (!result.ok) return reply.code(409).send(result);
    return result;
  });

  app.delete('/api/providers/:id', async (request) => {
    const { id } = request.params as { id: string };
    repo.deleteProvider(id);
    return { ok: true };
  });

  // -------------------------------------------------------------------- tags

  app.get('/api/tags', async (request) => {
    const query = request.query as Record<string, string | undefined>;
    return repo.listTags(query.projectId);
  });

  app.post('/api/tags', async (request, reply) => {
    const body = (request.body ?? {}) as { projectId?: string; name?: string; color?: string };
    if (!body.projectId || !body.name) return reply.code(400).send({ error: '缺少项目或名称' });
    return repo.createTag(body.projectId, body.name, body.color);
  });

  app.delete('/api/topics/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!repo.getTopic(id)) return reply.code(404).send({ error: '话题不存在' });
    repo.deleteTopic(id);
    return { ok: true };
  });

  app.delete('/api/tags/:id', async (request) => {
    const { id } = request.params as { id: string };
    repo.deleteTag(id);
    return { ok: true };
  });

  app.post('/api/demo', async (_request, reply) => {
    if (repo.listProjects().length > 0) return reply.code(409).send({ error: '已有项目，示例数据只在空工作区加载' });
    const created = await seedDemo({ repo, hosts: ctx.hosts, dataDir: ctx.dataDir });
    if (!created) return reply.code(409).send({ error: '示例数据加载失败' });
    const project = repo.listProjects()[0] ?? null;
    return { ok: true, projectId: project?.id ?? null };
  });

  // --------------------------------------------------------------- runtimes

  app.get('/api/runtimes', async () => {
    const overrides = getRuntimeOverrides(repo);
    return {
      presets: effectivePresets(repo).map((preset) => ({
        id: preset.id,
        name: preset.name,
        binary: preset.binary,
        args: preset.args,
        promptMode: preset.promptMode,
        experimental: Boolean(preset.experimental),
        hint: preset.hint ?? null,
        overridden: Boolean(overrides[preset.id]),
      })),
    };
  });

  app.put('/api/runtimes/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!presetById(id)) return reply.code(400).send({ error: '未知的 CLI 执行器' });
    const body = (request.body ?? {}) as { args?: string[] | string; binary?: string; promptMode?: 'stdin' | 'arg'; reset?: boolean };
    if (body.reset) {
      saveRuntimeOverride(repo, id, null);
      return { ok: true };
    }
    const args = Array.isArray(body.args)
      ? body.args
      : typeof body.args === 'string'
        ? body.args.trim().length
          ? body.args.trim().split(/\s+/)
          : []
        : undefined;
    saveRuntimeOverride(repo, id, {
      args,
      binary: body.binary?.trim() || undefined,
      promptMode: body.promptMode,
    });
    return { ok: true };
  });

  // ---------------------------------------------------- export / compaction

  app.get('/api/topics/:id/export', async (request, reply) => {
    const { id } = request.params as { id: string };
    const topic = repo.getTopic(id);
    if (!topic) return reply.code(404).send({ error: '话题不存在' });
    const format = String((request.query as { format?: string }).format ?? 'md') === 'json' ? 'json' : 'md';
    const body = format === 'json' ? JSON.stringify(topicJson(repo, topic), null, 2) : topicMarkdown(repo, topic);
    const name = `topic-${topic.title.replace(/[^\w\u4e00-\u9fa5-]+/g, '-').slice(0, 40) || topic.id}.${format}`;
    return reply
      .type(format === 'json' ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8')
      .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(body);
  });

  app.get('/api/tasks/:id/export', async (request, reply) => {
    const { id } = request.params as { id: string };
    const task = repo.getTask(id);
    if (!task) return reply.code(404).send({ error: '任务不存在' });
    const format = String((request.query as { format?: string }).format ?? 'md') === 'json' ? 'json' : 'md';
    const body = format === 'json' ? JSON.stringify(taskJson(repo, task), null, 2) : taskMarkdown(repo, task);
    const name = `task-${task.seq}-${task.title.replace(/[^\w\u4e00-\u9fa5-]+/g, '-').slice(0, 40)}.${format}`;
    return reply
      .type(format === 'json' ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8')
      .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(body);
  });

  app.post('/api/topics/:id/compact', async (request, reply) => {
    const { id } = request.params as { id: string };
    const topic = repo.getTopic(id);
    if (!topic) return reply.code(404).send({ error: '话题不存在' });
    const body = (request.body ?? {}) as { keep?: number };
    const keep = Math.min(50, Math.max(4, Number(body.keep ?? 12) || 12));
    const chiefAgent = repo.getSettings().chiefAgentId ? repo.getAgent(repo.getSettings().chiefAgentId!) : null;
    const provider = await resolveProvider(repo, ctx.secrets, chiefAgent ?? null).catch(() => null);
    const summarize: Summarizer = async (messages) => {
      if (provider) {
        try {
          return { content: await llmSummary(provider, messages), source: 'model' };
        } catch {
          // fall through to a local CLI
        }
      }
      try {
        const viaCli = await cliSummarize(repo, ctx.hosts, messages);
        if (viaCli) return viaCli;
      } catch {
        // fall back to the rule summary
      }
      return null;
    };
    const result = await compactTopic(repo, id, summarize, keep);
    return result;
  });

  // ------------------------------------------------------- mcp connections

  app.get('/api/connections', async () => repo.listConnections());

  app.post('/api/connections', async (request, reply) => {
    const body = (request.body ?? {}) as { name?: string; url?: string; token?: string };
    if (!body.name?.trim() || !body.url?.trim()) return reply.code(400).send({ error: '名称与地址不能为空' });
    const cipher = body.token ? await ctx.secrets.encrypt(body.token) : null;
    return repo.createConnection({ name: body.name.trim(), url: body.url.trim(), tokenCipher: cipher });
  });

  app.patch('/api/connections/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { name?: string; url?: string; token?: string; enabled?: boolean };
    if (!repo.getConnection(id)) return reply.code(404).send({ error: '连接不存在' });
    return repo.updateConnection(id, {
      name: body.name?.trim(),
      url: body.url?.trim(),
      tokenCipher: body.token ? await ctx.secrets.encrypt(body.token) : undefined,
      enabled: body.enabled,
    });
  });

  app.delete('/api/connections/:id', async (request) => {
    const { id } = request.params as { id: string };
    repo.deleteConnection(id);
    return { ok: true };
  });

  app.post('/api/connections/:id/test', async (request, reply) => {
    const { id } = request.params as { id: string };
    const connection = repo.getConnection(id);
    if (!connection) return reply.code(404).send({ error: '连接不存在' });
    try {
      const tools = await listMcpTools(repo, ctx.secrets, connection);
      return { ok: true, tools: tools.map((tool) => ({ name: tool.name, description: tool.description ?? '' })) };
    } catch (error) {
      return reply.code(409).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  // ------------------------------------------------------------------ topics

  app.get('/api/topics', async (request) => {
    const query = request.query as Record<string, string | undefined>;
    return repo.listTopics(query.archived === '1');
  });

  app.post('/api/topics', async (request, reply) => {
    const body = (request.body ?? {}) as { title?: string };
    if (!body.title?.trim()) return reply.code(400).send({ error: '标题不能为空' });
    return repo.createTopic(body.title.trim());
  });

  app.patch('/api/topics/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { title?: string; pinned?: boolean; autopilot?: boolean; status?: 'active' | 'archived' };
    const topic = repo.getTopic(id);
    if (!topic) return reply.code(404).send({ error: '话题不存在' });
    return repo.updateTopic(id, body);
  });

  app.get('/api/topics/:id/messages', async (request) => {
    const { id } = request.params as { id: string };
    return repo.listMessages({ topicId: id, limit: 300 });
  });

  app.post('/api/chief/consult', async (request, reply) => {
    const body = (request.body ?? {}) as { topicId?: string; text?: string; agentIds?: string[] };
    const text = (body.text ?? '').trim();
    const agentIds = (body.agentIds ?? []).slice(0, 3);
    if (!text) return reply.code(400).send({ error: '消息不能为空' });
    if (!agentIds.length) return reply.code(400).send({ error: '至少选择一个 Agent' });
    const topic = (body.topicId ? repo.getTopic(body.topicId) : repo.listTopics()[0]) ?? repo.createTopic('新话题');
    repo.addMessage({ scope: 'topic', topicId: topic.id, role: 'user', kind: 'text', content: text });
    repo.touchTopic(topic.id);
    const agents = repo.listAgents().filter((agent) => agentIds.includes(agent.id));
    const skills = repo.listSkills().filter((skill) => skill.scope === 'team').map((skill) => `## ${skill.name}\n${skill.content}`).join('\n\n');
    const messages = [];
    for (const agent of agents) {
      const provider = await resolveProvider(repo, ctx.secrets, agent).catch(() => null);
      let content = `（${agent.name} 未配置模型，无法作答）`;
      if (provider) {
        try {
          const memory = repo.agentMemory(agent.id).content;
          const response = await fetch(`${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { authorization: `Bearer ${provider.apiKey}`, 'content-type': 'application/json' },
            body: JSON.stringify({
              model: provider.model,
              messages: [
                { role: 'system', content: `你是团队 Agent「${agent.name}」。角色：${agent.role || '工程师'}。请用中文简洁回答，最多 8 行。${memory ? `\n你的记忆：\n${memory}` : ''}${skills ? `\n团队技能：\n${skills}` : ''}` },
                { role: 'user', content: text },
              ],
              temperature: 0.3,
            }),
            signal: AbortSignal.timeout(45_000),
          });
          const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
          content = payload.choices?.[0]?.message?.content?.trim() || `（${agent.name} 没有返回内容）`;
        } catch (error) {
          content = `（${agent.name} 调用失败：${error instanceof Error ? error.message : String(error)}）`;
        }
      }
      messages.push(repo.addMessage({ scope: 'topic', topicId: topic.id, role: 'agent', kind: 'text', content, meta: { agentId: agent.id, agentName: agent.name, avatar: agent.avatar, color: agent.color } }));
    }
    return { messages };
  });

  app.post('/api/chief/messages', async (request, reply) => {
    const body = (request.body ?? {}) as { topicId?: string; text?: string };
    const text = (body.text ?? '').trim();
    if (!text) return reply.code(400).send({ error: '消息不能为空' });
    const topic =
      (body.topicId ? repo.getTopic(body.topicId) : repo.listTopics()[0]) ?? repo.createTopic('新话题');
    repo.addMessage({ scope: 'topic', topicId: topic.id, role: 'user', kind: 'text', content: text });
    repo.touchTopic(topic.id);
    if (repo.listProjects().length === 0) {
      const replyMessage = repo.addMessage({
        scope: 'topic',
        topicId: topic.id,
        role: 'chief',
        kind: 'text',
        content: '还没有项目。先在左侧「项目」里新建一个，或到欢迎页点「加载示例数据」，然后我们再开始拆任务。',
      });
      return { messages: repo.listMessages({ topicId: topic.id }), created: [], reply: replyMessage };
    }
    const chiefAgentId = repo.getSettings().chiefAgentId;
    const chiefAgent = chiefAgentId ? repo.getAgent(chiefAgentId) : null;
    const provider = await resolveProvider(repo, ctx.secrets, chiefAgent ?? null);
    const outcome = await runChief({
      repo,
      orchestrator,
      project: repo.listProjects()[0] ?? null,
      agents: repo.listAgents(),
      text,
      taskIndex: repo.listTasks({}),
      provider,
      topicId: topic.id,
    });
    const replyMessage = repo.addMessage({ scope: 'topic', topicId: topic.id, role: 'chief', kind: 'text', content: outcome.reply });
    for (const task of outcome.created) {
      repo.addMessage({
        scope: 'topic',
        topicId: topic.id,
        role: 'system',
        kind: 'todo-card',
        content: task.id,
        meta: { taskId: task.id, seq: task.seq, title: task.title, phase: task.phase, agentId: task.agentId },
      });
      bus.publish({ type: 'task.update', taskId: task.id, payload: { task } });
    }
    bus.publish({ type: 'chief.message', payload: { topicId: topic.id, message: replyMessage } });
    return { messages: repo.listMessages({ topicId: topic.id, limit: 60 }), created: outcome.created };
  });

  // ----------------------------------------------------------- notifications

  app.get('/api/notifications', async () => repo.listNotifications(100));

  app.post('/api/notifications/read', async (request) => {
    const body = (request.body ?? {}) as { id?: string };
    if (body.id) repo.markNotificationRead(body.id);
    else repo.markAllNotificationsRead();
    return { ok: true };
  });

  // ------------------------------------------------------------------ search

  app.get('/api/search', async (request) => {
    const query = request.query as Record<string, string | undefined>;
    const q = (query.q ?? '').trim().toLowerCase();
    if (!q) return { tasks: [], projects: [], agents: [], topics: [] };
    const tasks = repo
      .listTasks({})
      .filter((task) => task.title.toLowerCase().includes(q) || task.spec.toLowerCase().includes(q))
      .slice(0, 12);
    const projects = repo.listProjects().filter((project) => project.name.toLowerCase().includes(q));
    const agents = repo.listAgents().filter((agent) => agent.name.toLowerCase().includes(q) || agent.role.toLowerCase().includes(q));
    const topics = repo.listTopics().filter((topic) => topic.title.toLowerCase().includes(q));
    return { tasks, projects, agents, topics };
  });

  // --------------------------------------------------------------------- mcp

  app.get('/api/mcp', async (request) => {
    const token = mcpToken(repo);
    const host = request.headers.host ?? '127.0.0.1:8787';
    const url = `http://${host}/mcp`;
    const example = {
      mcpServers: {
        yifuyun: {
          type: 'http',
          url,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    };
    return { enabled: true, url, token, protocolVersion: '2025-06-18', example, tools: TOOLS.map((tool) => tool.name) };
  });

  app.post('/api/mcp/rotate', async () => ({ token: rotateMcpToken(repo) }));

  registerMcp(app, { repo, orchestrator, bus });

  // ------------------------------------------------------------------ static

  if (ctx.staticDir && fs.existsSync(ctx.staticDir)) {
    void app.register(fastifyStatic, { root: ctx.staticDir, wildcard: true });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/') || request.url.startsWith('/assets/')) {
        reply.code(404).send({ error: 'not found' });
        return;
      }
      reply.type('text/html').send(fs.readFileSync(path.join(ctx.staticDir!, 'index.html')));
    });
  }

  if (!process.env.VITEST) {
    const poll = () => {
      if (repo.getMeta('github_issue_enabled') === '1') {
        void syncGithubIssues(repo, ctx.secrets)
          .then((result) => {
            for (const task of result.tasks) bus.publish({ type: 'task.update', taskId: task.id, payload: { githubIssue: true } });
          })
          .catch(() => undefined);
      }
      void syncConnectors(repo, ctx.secrets)
        .then((result) => {
          for (const connector of Object.values(result)) {
            for (const task of connector.tasks) bus.publish({ type: 'task.update', taskId: task.id, payload: { connector: true } });
          }
        })
        .catch(() => undefined);
      void runDueSchedules(false).catch(() => undefined);
    };
    const timer = setInterval(poll, 120_000);
    timer.unref?.();
    app.addHook('onClose', async () => clearInterval(timer));
  }

  return app;
}

function taskDetail(repo: Repo, id: string) {
  const task = repo.getTask(id);
  if (!task) return null;
  return {
    task,
    project: repo.getProject(task.projectId),
    agent: task.agentId ? repo.getAgent(task.agentId) : null,
    machine: task.machineId ? repo.getMachine(task.machineId) : null,
    runs: repo.listRuns(id),
    messages: repo.listMessages({ taskId: id, limit: 400 }),
    plans: repo.listArtifacts(id, 'plan'),
    changes: repo.listArtifacts(id, 'changes'),
    verifications: repo.listArtifacts(id, 'verification'),
    conflicts: repo.listArtifacts(id, 'conflict'),
  };
}

export function jsonError(reply: FastifyReply, status: number, error: string, detail?: string) {
  return reply.code(status).send({ error, detail });
}

export type { Agent, Machine };
