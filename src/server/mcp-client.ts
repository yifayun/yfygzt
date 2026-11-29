import type { Connection } from '../shared/types';
import type { Repo } from '../db/repo';
import type { SecretCodec } from './crypto';
import type { Toolbox } from '../engine/types';

export interface McpToolDef {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export type McpToolbox = Toolbox;

interface RpcResponse {
  result?: Record<string, unknown>;
  error?: { message?: string };
  sessionId?: string;
  status: number;
}

function slug(value: string): string {
  const ascii = value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  return ascii || 'mcp';
}

function parseBody(contentType: string, text: string): Record<string, unknown> | null {
  if (contentType.includes('text/event-stream')) {
    let last: Record<string, unknown> | null = null;
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        last = JSON.parse(payload) as Record<string, unknown>;
      } catch {
        // ignore malformed frames
      }
    }
    return last;
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function rpc(
  connection: Connection,
  token: string | null,
  body: Record<string, unknown>,
  sessionId?: string,
): Promise<RpcResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(connection.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    const parsed = parseBody(response.headers.get('content-type') ?? '', text);
    return {
      result: (parsed?.result as Record<string, unknown> | undefined) ?? undefined,
      error: parsed?.error as { message?: string } | undefined,
      sessionId: response.headers.get('mcp-session-id') ?? sessionId,
      status: response.status,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function openSession(repo: Repo, secrets: SecretCodec, connection: Connection): Promise<{ token: string | null; sessionId?: string }> {
  const cipher = repo.getConnectionSecret(connection.id);
  const token = cipher ? await secrets.decrypt(cipher) : null;
  const init = await rpc(connection, token, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'yifuyun-workspace', version: '0.1.0' },
    },
  });
  if (init.error) throw new Error(init.error.message ?? 'initialize failed');
  if (init.sessionId) {
    await rpc(
      connection,
      token,
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      init.sessionId,
    ).catch(() => undefined);
  }
  return { token, sessionId: init.sessionId };
}

export async function listMcpTools(repo: Repo, secrets: SecretCodec, connection: Connection): Promise<McpToolDef[]> {
  const { token, sessionId } = await openSession(repo, secrets, connection);
  const listed = await rpc(connection, token, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, sessionId);
  if (listed.error) throw new Error(listed.error.message ?? 'tools/list failed');
  const tools = (listed.result?.tools ?? []) as McpToolDef[];
  return tools.filter((tool) => typeof tool?.name === 'string');
}

export async function callMcpTool(
  repo: Repo,
  secrets: SecretCodec,
  connection: Connection,
  toolName: string,
  args: Record<string, unknown>,
): Promise<string> {
  const { token, sessionId } = await openSession(repo, secrets, connection);
  const called = await rpc(
    connection,
    token,
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: toolName, arguments: args } },
    sessionId,
  );
  if (called.error) throw new Error(called.error.message ?? 'tools/call failed');
  const content = (called.result?.content ?? []) as { type?: string; text?: string }[];
  const text = content
    .map((item) => (item.type === 'text' ? (item.text ?? '') : JSON.stringify(item)))
    .join('\n')
    .trim();
  return text || JSON.stringify(called.result ?? {});
}

/** Collects tools from every enabled connection; null when there is nothing to expose. */
export async function buildMcpToolbox(repo: Repo, secrets: SecretCodec): Promise<McpToolbox | null> {
  const connections = repo.listConnections().filter((connection) => connection.enabled);
  if (!connections.length) return null;
  const tools: McpToolbox['tools'] = [];
  const routes = new Map<string, { connection: Connection; tool: string }>();
  for (const connection of connections) {
    try {
      const available = await listMcpTools(repo, secrets, connection);
      for (const tool of available) {
        const name = `mcp__${slug(connection.name)}__${tool.name}`.slice(0, 64);
        tools.push({
          type: 'function',
          function: {
            name,
            description: tool.description ?? `${connection.name}: ${tool.name}`,
            parameters: tool.inputSchema ?? { type: 'object', properties: {} },
          },
        });
        routes.set(name, { connection, tool: tool.name });
      }
    } catch {
      // a broken connection must not block the run
    }
  }
  if (!tools.length) return null;
  return {
    tools,
    call: async (name, args) => {
      const route = routes.get(name);
      if (!route) throw new Error(`未知的 MCP 工具：${name}`);
      return callMcpTool(repo, secrets, route.connection, route.tool, args);
    },
  };
}
