import type { Repo } from '../db/repo';
import type { SecretCodec } from './crypto';

export interface ConnectorResult {
  created: number;
  skipped: number;
  error?: string;
  tasks: { id: string; title: string }[];
}

export interface ConnectorSummary {
  slack: ConnectorResult;
  linear: ConnectorResult;
  jira: ConnectorResult;
}

const empty = (): ConnectorResult => ({ created: 0, skipped: 0, tasks: [] });

async function readSecret(repo: Repo, secrets: SecretCodec, key: string): Promise<string> {
  const cipher = repo.getMeta(key);
  return cipher ? secrets.decrypt(cipher) : '';
}

async function oauthAccess(repo: Repo, secrets: SecretCodec, provider: string): Promise<string> {
  const connection = repo.getOAuthConnection(provider);
  if (!connection) return '';
  if (connection.expiresAt && connection.expiresAt < Date.now()) return '';
  return secrets.decrypt(connection.accessCipher).catch(() => '');
}

function slackBase(): string {
  return (process.env.SLACK_API_BASE ?? 'https://slack.com/api').replace(/\/+$/, '');
}
function linearBase(): string {
  return process.env.LINEAR_API_BASE ?? 'https://api.linear.app/graphql';
}
function jiraBase(domain: string): string {
  return (process.env.JIRA_API_BASE ?? `https://${domain}`).replace(/\/+$/, '');
}

export interface ConnectorItem {
  id: string;
  title: string;
  description: string;
  url: string | null;
  source: 'linear' | 'jira' | 'slack';
}

export async function listConnectorItems(repo: Repo, secrets: SecretCodec, provider: 'linear' | 'jira' | 'slack'): Promise<{ items: ConnectorItem[]; error?: string }> {
  const items: ConnectorItem[] = [];
  if (provider === 'linear') {
    const key = (await readSecret(repo, secrets, 'connector_linear_key')) || (await oauthAccess(repo, secrets, 'linear'));
    if (!key) return { items, error: '未配置 Linear API Key' };
    const response = await fetch(linearBase(), {
      method: 'POST',
      headers: { authorization: key, 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'query { issues(first: 50) { nodes { identifier title description url } } }' }),
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await response.json()) as {
      errors?: { message?: string }[];
      data?: { issues?: { nodes?: { identifier?: string; title?: string; description?: string; url?: string }[] } };
    };
    if (!response.ok || data.errors?.length) return { items, error: `Linear：${data.errors?.[0]?.message ?? `HTTP ${response.status}`}` };
    for (const issue of data.data?.issues?.nodes ?? []) {
      if (!issue.identifier || !issue.title) continue;
      items.push({ id: issue.identifier, title: issue.title, description: issue.description ?? '', url: issue.url ?? null, source: 'linear' });
    }
    return { items };
  }
  if (provider === 'jira') {
    const domain = repo.getMeta('connector_jira_domain') ?? '';
    const email = repo.getMeta('connector_jira_email') ?? '';
    const token = await readSecret(repo, secrets, 'connector_jira_token');
    if (!domain || !email || !token) return { items, error: '未配置 Jira 域名/邮箱/Token' };
    const jql = repo.getMeta('connector_jira_jql') ?? 'order by created DESC';
    const basic = Buffer.from(`${email}:${token}`).toString('base64');
    const response = await fetch(`${jiraBase(domain)}/rest/api/3/search?jql=${encodeURIComponent(jql)}&maxResults=30`, {
      headers: { authorization: `Basic ${basic}`, accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await response.json()) as {
      errorMessages?: string[];
      issues?: { key?: string; fields?: { summary?: string; description?: unknown } }[];
    };
    if (!response.ok || data.errorMessages?.length) return { items, error: `Jira：${data.errorMessages?.[0] ?? `HTTP ${response.status}`}` };
    for (const issue of data.issues ?? []) {
      if (!issue.key || !issue.fields?.summary) continue;
      const description = typeof issue.fields.description === 'string' ? issue.fields.description : JSON.stringify(issue.fields.description ?? '').slice(0, 2000);
      items.push({ id: issue.key, title: issue.fields.summary, description, url: `https://${domain}/browse/${issue.key}`, source: 'jira' });
    }
    return { items };
  }
  return { items, error: '暂不支持' };
}

/** Poll Slack/Linear/Jira for new items and create tasks (deduplicated by origin). */
export async function syncConnectors(repo: Repo, secrets: SecretCodec): Promise<ConnectorSummary> {
  const projectId = repo.getMeta('connector_project');
  const project = projectId ? repo.getProject(projectId) : null;
  const summary: ConnectorSummary = { slack: empty(), linear: empty(), jira: empty() };
  if (!project) {
    const error = '请先选择连接器任务归属项目';
    return { slack: { ...empty(), error }, linear: { ...empty(), error }, jira: { ...empty(), error } };
  }

  const create = (connector: keyof ConnectorSummary, origin: string, title: string, body: string, result: ConnectorResult) => {
    if (!title.trim()) return;
    if (repo.findTaskByOrigin(origin)) {
      result.skipped += 1;
      return;
    }
    const task = repo.createTask({
      projectId: project.id,
      title: title.trim().slice(0, 180),
      spec: body.trim(),
      origin,
      createdBy: 'mcp',
    });
    result.created += 1;
    result.tasks.push({ id: task.id, title: task.title });
    void connector;
  };

  // Slack: bot token + channel history
  try {
    const token = (await readSecret(repo, secrets, 'connector_slack_token')) || (await oauthAccess(repo, secrets, 'slack'));
    const channel = repo.getMeta('connector_slack_channel') ?? '';
    if (token && channel) {
      const response = await fetch(`${slackBase()}/conversations.history?channel=${encodeURIComponent(channel)}&limit=20`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20_000),
      });
      const data = (await response.json()) as { ok?: boolean; error?: string; messages?: { ts?: string; text?: string; subtype?: string }[] };
      if (!response.ok || data.ok === false) {
        summary.slack.error = `Slack：${data.error ?? `HTTP ${response.status}`}`;
      } else {
        for (const message of data.messages ?? []) {
          if (!message.text || !message.ts) continue;
          const title = message.text.split('\n')[0] ?? message.text;
          create(
            'slack',
            `slack:${channel}:${message.ts}`,
            title,
            `${message.text}\n\n来源：Slack #${channel} · ${message.ts}`,
            summary.slack,
          );
        }
      }
    }
  } catch (error) {
    summary.slack.error = error instanceof Error ? error.message : String(error);
  }

  // Linear: GraphQL issues
  try {
    const key = (await readSecret(repo, secrets, 'connector_linear_key')) || (await oauthAccess(repo, secrets, 'linear'));
    if (key) {
      const response = await fetch(linearBase(), {
        method: 'POST',
        headers: { authorization: key, 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'query { issues(first: 50) { nodes { identifier title description url } } }' }),
        signal: AbortSignal.timeout(20_000),
      });
      const data = (await response.json()) as {
        errors?: { message?: string }[];
        data?: { issues?: { nodes?: { identifier?: string; title?: string; description?: string; url?: string }[] } };
      };
      if (!response.ok || data.errors?.length) {
        summary.linear.error = `Linear：${data.errors?.[0]?.message ?? `HTTP ${response.status}`}`;
      } else {
        for (const issue of data.data?.issues?.nodes ?? []) {
          if (!issue.identifier || !issue.title) continue;
          create(
            'linear',
            `linear:${issue.identifier}`,
            issue.title,
            `${issue.description ?? ''}\n\n来源：Linear ${issue.identifier}${issue.url ? ` · ${issue.url}` : ''}`,
            summary.linear,
          );
        }
      }
    }
  } catch (error) {
    summary.linear.error = error instanceof Error ? error.message : String(error);
  }

  // Jira: REST search
  try {
    const domain = repo.getMeta('connector_jira_domain') ?? '';
    const email = repo.getMeta('connector_jira_email') ?? '';
    const token = await readSecret(repo, secrets, 'connector_jira_token');
    const jql = repo.getMeta('connector_jira_jql') ?? 'order by created DESC';
    if (domain && email && token) {
      const basic = Buffer.from(`${email}:${token}`).toString('base64');
      const response = await fetch(`${jiraBase(domain)}/rest/api/3/search?jql=${encodeURIComponent(jql)}&maxResults=20`, {
        headers: { authorization: `Basic ${basic}`, accept: 'application/json' },
        signal: AbortSignal.timeout(20_000),
      });
      const data = (await response.json()) as {
        errorMessages?: string[];
        issues?: { key?: string; fields?: { summary?: string; description?: unknown } }[];
      };
      if (!response.ok || data.errorMessages?.length) {
        summary.jira.error = `Jira：${data.errorMessages?.[0] ?? `HTTP ${response.status}`}`;
      } else {
        for (const issue of data.issues ?? []) {
          if (!issue.key || !issue.fields?.summary) continue;
          const description = typeof issue.fields.description === 'string' ? issue.fields.description : JSON.stringify(issue.fields.description ?? '').slice(0, 2000);
          create(
            'jira',
            `jira:${issue.key}`,
            issue.fields.summary,
            `${description}\n\n来源：Jira ${issue.key} · https://${domain}/browse/${issue.key}`,
            summary.jira,
          );
        }
      }
    }
  } catch (error) {
    summary.jira.error = error instanceof Error ? error.message : String(error);
  }

  return summary;
}
