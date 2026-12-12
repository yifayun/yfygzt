import type { Repo } from '../db/repo';
import type { SecretCodec } from './crypto';

export interface GithubIssue {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  labels?: { name?: string }[];
  pull_request?: unknown;
}

/** Parse owner/repo from common GitHub remote forms. */
export function parseGithubRemote(remote: string | null | undefined): { owner: string; repo: string } | null {
  if (!remote) return null;
  const ssh = remote.match(/^git@github\.com:([^/]+)\/(.+?)(?:\.git)?$/);
  if (ssh) return { owner: ssh[1]!, repo: ssh[2]!.replace(/\.git$/, '') };
  const https = remote.match(/github\.com[/:]([^/]+)\/(.+?)(?:\.git)?$/);
  if (https) return { owner: https[1]!, repo: https[2]!.replace(/\.git$/, '').replace(/\/$/, '') };
  return null;
}

export interface GithubSyncResult {
  created: number;
  skipped: number;
  error?: string;
  tasks: { id: string; title: string }[];
}

/**
 * Poll open GitHub issues and create tasks for new ones. We poll instead of
 * accepting webhooks so the desktop app works without a public URL.
 */
export async function syncGithubIssues(repo: Repo, secrets: SecretCodec, apiBase = process.env.GITHUB_API_BASE ?? 'https://api.github.com'): Promise<GithubSyncResult> {
  const projectId = repo.getMeta('github_issue_project');
  if (!projectId) return { created: 0, skipped: 0, error: '请先选择 GitHub Issue 对应的项目', tasks: [] };
  const project = repo.getProject(projectId);
  if (!project) return { created: 0, skipped: 0, error: '项目不存在', tasks: [] };
  const remote = parseGithubRemote(project.remoteUrl);
  if (!remote) return { created: 0, skipped: 0, error: '项目没有 GitHub remoteUrl', tasks: [] };
  const cipher = repo.getMeta('github_token');
  if (!cipher) return { created: 0, skipped: 0, error: '请先在设置里填写 GitHub Token', tasks: [] };
  const token = await secrets.decrypt(cipher);
  const label = repo.getMeta('github_issue_label') ?? '';
  const query = new URLSearchParams({ state: 'open', per_page: '50' });
  if (label) query.set('labels', label);
  const response = await fetch(`${apiBase.replace(/\/+$/, '')}/repos/${remote.owner}/${remote.repo}/issues?${query.toString()}`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'yifuyun-workspace',
    },
    signal: AbortSignal.timeout(20_000),
  }).catch((error: unknown) => ({ ok: false, status: 0, text: async () => String(error) }) as Response);
  if (!response.ok) {
    return { created: 0, skipped: 0, error: `GitHub ${response.status}：${(await response.text()).slice(0, 300)}`, tasks: [] };
  }
  const issues = (await response.json()) as GithubIssue[];
  const created: { id: string; title: string }[] = [];
  let skipped = 0;
  for (const issue of issues) {
    if (issue.pull_request) continue;
    const origin = `github:${issue.html_url}`;
    if (repo.findTaskByOrigin(origin)) {
      skipped += 1;
      continue;
    }
    const labels = (issue.labels ?? []).map((item) => item?.name).filter(Boolean).join(', ');
    const task = repo.createTask({
      projectId,
      title: issue.title,
      spec: `${issue.body ?? ''}\n\n来源：${issue.html_url}${labels ? `\n标签：${labels}` : ''}`.trim(),
      origin,
      createdBy: 'mcp',
    });
    created.push({ id: task.id, title: task.title });
  }
  return { created: created.length, skipped, tasks: created };
}
