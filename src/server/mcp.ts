import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ChangesMeta, Task } from '../shared/types';
import type { Repo } from '../db/repo';
import type { Orchestrator } from './orchestrator';
import type { EventBus } from './events';

const PROTOCOL_VERSION = '2025-06-18';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpDeps {
  repo: Repo;
  orchestrator: Orchestrator;
  bus: EventBus;
}

export function mcpToken(repo: Repo): string {
  const existing = repo.getMeta('mcp.token');
  if (existing) return existing;
  const token = `mcp_${crypto.randomBytes(24).toString('hex')}`;
  repo.setMeta('mcp.token', token);
  return token;
}

export function rotateMcpToken(repo: Repo): string {
  const token = `mcp_${crypto.randomBytes(24).toString('hex')}`;
  repo.setMeta('mcp.token', token);
  return token;
}

export const TOOLS = [
  {
    name: 'board_list',
    description: 'List tasks on the board with id, seq, project, phase, agent and gate state.',
    inputSchema: { type: 'object', properties: { projectId: { type: 'string' } } },
  },
  {
    name: 'task_get',
    description: 'Read one task, including the latest plan excerpt and changed files.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, seq: { type: 'number' } },
    },
  },
  {
    name: 'task_create',
    description: 'Create a task in the backlog. Returns the new task id and number.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        spec: { type: 'string' },
        projectId: { type: 'string' },
        agentId: { type: 'string' },
      },
      required: ['title'],
    },
  },
  {
    name: 'task_start',
    description: 'Start a task: mode "plan" pauses at the confirm gate, mode "run" builds directly.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, mode: { type: 'string', enum: ['plan', 'run'] } },
      required: ['id'],
    },
  },
  {
    name: 'task_confirm',
    description: 'Confirm a plan that is waiting at the confirm gate and start building.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'task_complete',
    description: 'Complete a task at the review gate, optionally merging its branch into the base branch.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, merge: { type: 'boolean' } },
      required: ['id'],
    },
  },
];

/** Minimal stateless MCP server over Streamable HTTP (JSON responses). */
export function registerMcp(app: FastifyInstance, deps: McpDeps): void {
  app.get('/mcp', async (_request, reply) => {
    reply.code(405).send({ error: 'use POST with JSON-RPC' });
  });

  app.post('/mcp', async (request, reply) => {
    const token = mcpToken(deps.repo);
    const header = request.headers.authorization ?? '';
    const provided = header.startsWith('Bearer ') ? header.slice(7) : String((request.query as Record<string, unknown> | undefined)?.token ?? '');
    if (provided !== token) {
      reply.code(401).send({ error: 'invalid mcp token' });
      return;
    }

    const body = (request.body ?? {}) as JsonRpcRequest | JsonRpcRequest[];
    if (Array.isArray(body)) {
      const results = await Promise.all(body.map((item) => handle(deps, item)));
      reply.send(results);
      return;
    }
    const response = await handle(deps, body);
    if (response === null) {
      reply.code(202).send();
      return;
    }
    reply.send(response);
  });
}

async function handle(deps: McpDeps, request: JsonRpcRequest): Promise<unknown> {
  const id = request.id ?? null;
  const method = request.method ?? '';
  const params = request.params ?? {};

  if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
    return null;
  }

  try {
    switch (method) {
      case 'initialize':
        return ok(id, {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'yifuyun-workspace', version: '0.1.0' },
          instructions:
            '易付云工作台的任务看板。用 board_list 看看板上有什么，task_create 建任务，task_start 启动，task_confirm 确认计划，task_complete 完成。',
        });
      case 'ping':
        return ok(id, {});
      case 'tools/list':
        return ok(id, { tools: TOOLS });
      case 'tools/call': {
        const name = String(params.name ?? '');
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        const text = await callTool(deps, name, args);
        return ok(id, { content: [{ type: 'text', text }] });
      }
      default:
        return error(id, -32601, `unknown method: ${method}`);
    }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return {
      jsonrpc: '2.0',
      id,
      result: { content: [{ type: 'text', text: `Error: ${message}` }], isError: true },
    };
  }
}

async function callTool(deps: McpDeps, name: string, args: Record<string, unknown>): Promise<string> {
  const { repo, orchestrator } = deps;
  switch (name) {
    case 'board_list': {
      const projectId = typeof args.projectId === 'string' ? args.projectId : undefined;
      const tasks = repo.listTasks({ projectId });
      const projects = new Map(repo.listProjects().map((project) => [project.id, project.name]));
      const agents = new Map(repo.listAgents().map((agent) => [agent.id, agent.name]));
      const rows = tasks.map((task) => ({
        id: task.id,
        seq: task.seq,
        title: task.title,
        phase: task.phase,
        project: projects.get(task.projectId) ?? null,
        agent: task.agentId ? (agents.get(task.agentId) ?? null) : null,
        gateWaitingOnYou: task.phase === 'confirm' || task.phase === 'review',
        updatedAt: new Date(task.updatedAt).toISOString(),
      }));
      return JSON.stringify({ total: rows.length, tasks: rows }, null, 2);
    }
    case 'task_get': {
      const task = findTask(repo, args);
      if (!task) return 'Task not found.';
      const plan = repo.latestArtifact(task.id, 'plan');
      const changes = repo.latestArtifact(task.id, 'changes');
      const meta = (changes?.meta ?? null) as ChangesMeta | null;
      return JSON.stringify(
        {
          id: task.id,
          seq: task.seq,
          title: task.title,
          phase: task.phase,
          spec: task.spec,
          agentId: task.agentId,
          route: task.route ? { tier: task.route.tier, runtime: task.route.runtime, reason: task.route.reason } : null,
          plan: plan ? plan.content.slice(0, 4000) : null,
          changes: meta
            ? { files: meta.files.map((file) => file.path), additions: meta.additions, deletions: meta.deletions }
            : null,
          runs: repo.listRuns(task.id).map((run) => ({ kind: run.kind, status: run.status, error: run.error })),
        },
        null,
        2,
      );
    }
    case 'task_create': {
      const title = String(args.title ?? '').trim();
      if (!title) throw new Error('title is required');
      const projectId = typeof args.projectId === 'string' ? args.projectId : repo.listProjects()[0]?.id;
      if (!projectId) throw new Error('no project available');
      const task = repo.createTask({
        projectId,
        title,
        spec: typeof args.spec === 'string' ? args.spec : '',
        agentId: typeof args.agentId === 'string' ? args.agentId : null,
        createdBy: 'mcp',
        origin: 'mcp',
      });
      deps.bus.publish({ type: 'task.update', taskId: task.id, payload: { task } });
      return JSON.stringify({ id: task.id, seq: task.seq, title: task.title, phase: task.phase }, null, 2);
    }
    case 'task_start': {
      const task = requireTask(repo, args);
      const mode = args.mode === 'run' ? 'run' : 'plan';
      const updated = await orchestrator.start(task.id, { mode });
      return JSON.stringify({ id: updated.id, phase: updated.phase, note: 'use board_list to follow progress' }, null, 2);
    }
    case 'task_confirm': {
      const task = requireTask(repo, args);
      const updated = await orchestrator.confirm(task.id);
      return JSON.stringify({ id: updated.id, phase: updated.phase }, null, 2);
    }
    case 'task_complete': {
      const task = requireTask(repo, args);
      const updated = await orchestrator.complete(task.id, { merge: args.merge !== false });
      return JSON.stringify({ id: updated.id, phase: updated.phase }, null, 2);
    }
    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

function findTask(repo: Repo, args: Record<string, unknown>): Task | null {
  if (typeof args.id === 'string') return repo.getTask(args.id);
  if (typeof args.seq === 'number') return repo.listTasks({}).find((task) => task.seq === args.seq) ?? null;
  return null;
}

function requireTask(repo: Repo, args: Record<string, unknown>): Task {
  const task = findTask(repo, args);
  if (!task) throw new Error('task not found');
  return task;
}

function ok(id: string | number | null, result: unknown) {
  return { jsonrpc: '2.0', id, result };
}

function error(id: string | number | null, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

export type { FastifyReply, FastifyRequest };
