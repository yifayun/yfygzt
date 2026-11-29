import type { Agent, ChangesMeta, Project, Task } from '../shared/types';
import { truncate } from '../shared/utils';
import type { ApiProvider } from '../engine';

export interface ReviewFinding {
  severity: 'blocker' | 'major' | 'minor' | 'nit';
  title: string;
  detail: string;
}

export interface ReviewResult {
  verdict: 'pass' | 'revise';
  summary: string;
  findings: ReviewFinding[];
  source: 'mock' | 'llm';
  reviewer: string;
}

const SEVERITY_LABEL: Record<ReviewFinding['severity'], string> = {
  blocker: '阻断',
  major: '重要',
  minor: '一般',
  nit: '细节',
};

/** Deterministic reviewer used when no model provider is configured. */
export function mockReview(input: {
  task: Task;
  gate: 'plan' | 'changes';
  plan: string | null;
  changes: ChangesMeta | null;
  patch: string | null;
  reviewer: Agent | null;
}): ReviewResult {
  const findings: ReviewFinding[] = [];
  const { task, gate, plan, changes, patch } = input;

  if (gate === 'plan') {
    const text = plan ?? '';
    if (!/##\s*(验收|验收标准)/.test(text)) {
      findings.push({
        severity: 'major',
        title: '计划缺少验收标准',
        detail: '没有可勾选的验收条目，确认后很难判断“做完”是什么样。建议补一段验收清单。',
      });
    }
    if (!/##\s*(风险|回滚)/.test(text)) {
      findings.push({
        severity: 'minor',
        title: '计划缺少风险与回滚',
        detail: '跨模块改动应说明失败时的回滚方式；至少写清影响面。',
      });
    }
    if (text.length < 400) {
      findings.push({
        severity: 'minor',
        title: '计划偏薄',
        detail: `计划正文只有 ${text.length} 字，可能没有覆盖现状与涉及文件。`,
      });
    }
    if (!/\.(html|css|md|tsx?|jsx?|vue|py|go|rs|java|php|sql|json|ya?ml)\b/i.test(text)) {
      findings.push({
        severity: 'minor',
        title: '计划没有列出具体文件',
        detail: '看不到将要改哪些文件，确认后执行 Agent 容易跑偏。建议至少列出涉及的关键文件。',
      });
    }
    const asciiTerms = Array.from(new Set((task.spec.match(/[A-Za-z][A-Za-z0-9_-]{3,}/g) ?? []).map((term) => term.toLowerCase())));
    const missingTerms = asciiTerms.filter((term) => !text.toLowerCase().includes(term)).slice(0, 4);
    if (missingTerms.length >= 2) {
      findings.push({
        severity: 'minor',
        title: '计划可能漏掉需求中的技术要点',
        detail: `需求里提到的这些标识在计划中没有出现：${missingTerms.join('、')}。`,
      });
    }
  } else {
    const files = changes?.files ?? [];
    const testFiles = files.filter((file) => /(^|\/)(test|tests|__tests__|spec)\//.test(file.path) || /\.(test|spec)\.[a-z]+$/i.test(file.path));
    const docOnly = files.length > 0 && files.every((file) => /\.(md|txt|mdx)$/i.test(file.path));
    if (files.length >= 25) {
      findings.push({
        severity: 'major',
        title: '变更面偏大',
        detail: `本次改动涉及 ${files.length} 个文件（+${changes?.additions ?? 0} −${changes?.deletions ?? 0}），一次验收成本很高，建议拆小或分批合并。`,
      });
    }
    if (!testFiles.length && files.some((file) => /\.(ts|tsx|js|jsx|py|go|rs|java)$/i.test(file.path))) {
      findings.push({
        severity: 'major',
        title: '没有测试改动',
        detail: '代码有变更但没有新增或修改测试，回归风险由人工验收承担。',
      });
    }
    if (docOnly) {
      findings.push({
        severity: 'nit',
        title: '只有文档变更',
        detail: '本次改动只涉及文档，如果任务预期包含功能实现，请确认是否漏了代码。',
      });
    }
    if (!patch || patch.trim().length === 0) {
      findings.push({
        severity: 'blocker',
        title: '读不到 diff',
        detail: '变更快照为空，可能是分支已被删除或提交不可达；确认前请先修复。',
      });
    }
    if ((changes?.deletions ?? 0) > 200) {
      findings.push({
        severity: 'minor',
        title: '删除行数较多',
        detail: `本次删除 ${changes?.deletions} 行，确认没有误删既有能力。`,
      });
    }
  }

  const verdict: ReviewResult['verdict'] = findings.some((finding) => finding.severity === 'blocker' || finding.severity === 'major')
    ? 'revise'
    : 'pass';

  return {
    verdict,
    summary:
      verdict === 'pass'
        ? '没有发现阻断性问题，可以进入你的确认。'
        : `发现 ${findings.length} 条需关注的问题，建议回到对话里让执行 Agent 处理后再确认。`,
    findings,
    source: 'mock',
    reviewer: input.reviewer?.name ?? '评审官',
  };
}

/** One-shot model review over the plan or the diff, no tools. */
export async function llmReview(input: {
  task: Task;
  project: Project;
  gate: 'plan' | 'changes';
  plan: string | null;
  changes: ChangesMeta | null;
  patch: string | null;
  reviewer: Agent | null;
  provider: ApiProvider;
}): Promise<ReviewResult> {
  const { task, project, gate, plan, changes, patch, reviewer, provider } = input;
  const subject =
    gate === 'plan'
      ? `计划：\n${truncate(plan ?? '', 12_000)}`
      : `变更文件：\n${(changes?.files ?? []).map((file) => `- ${file.path} (+${file.additions} −${file.deletions})`).join('\n')}\n\nDiff（截断）：\n${truncate(patch ?? '', 18_000)}`;

  const response = await fetch(`${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
    body: JSON.stringify({
      model: provider.model,
      temperature: 0.1,
      max_tokens: 1200,
      messages: [
        {
          role: 'system',
          content: `你是「易付云工作台」的独立评审官。你的职责是在人类确认之前挑出真正会影响交付的问题，不做风格挑剔。只输出 JSON：
{"verdict":"pass|revise","summary":"一句话结论","findings":[{"severity":"blocker|major|minor|nit","title":"...","detail":"..."}]}`,
        },
        {
          role: 'user',
          content: `项目：${project.name}\n任务：${task.title}\n需求：\n${truncate(task.spec, 4000)}\n\n评审对象（${gate === 'plan' ? '计划闸门' : '变更闸门'}）：\n${subject}`,
        },
      ],
    }),
  });
  if (!response.ok) {
    throw new Error(`评审模型返回 ${response.status}`);
  }
  const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const content = payload.choices?.[0]?.message?.content ?? '';
  const match = content.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('评审模型没有返回 JSON');
  const parsed = JSON.parse(match[0]) as {
    verdict?: string;
    summary?: string;
    findings?: { severity?: string; title?: string; detail?: string }[];
  };
  const findings: ReviewFinding[] = (parsed.findings ?? []).slice(0, 8).map((finding) => ({
    severity: (['blocker', 'major', 'minor', 'nit'].includes(finding.severity ?? '') ? finding.severity : 'minor') as ReviewFinding['severity'],
    title: String(finding.title ?? '问题'),
    detail: String(finding.detail ?? ''),
  }));
  return {
    verdict: parsed.verdict === 'pass' ? 'pass' : 'revise',
    summary: String(parsed.summary ?? ''),
    findings,
    source: 'llm',
    reviewer: reviewer?.name ?? '评审官',
  };
}

export function renderReview(result: ReviewResult, context: { task: Task; gate: 'plan' | 'changes'; at: number }): string {
  const lines = [
    `# 独立评审 · #${context.task.seq} ${context.task.title}`,
    '',
    `- 评审人：${result.reviewer}（${result.source === 'llm' ? '模型评审' : '规则评审'}）`,
    `- 闸门：${context.gate === 'plan' ? '计划确认前' : '变更验收前'}`,
    `- 结论：**${result.verdict === 'pass' ? '可以确认' : '建议先修改'}**`,
    '',
    result.summary,
    '',
    '## 发现',
    '',
  ];
  if (!result.findings.length) {
    lines.push('没有发现需要处理的问题。');
  } else {
    for (const finding of result.findings) {
      lines.push(`### [${SEVERITY_LABEL[finding.severity]}] ${finding.title}`, '', finding.detail, '');
    }
  }
  lines.push('---', '> 独立评审只提供参考，最终确认仍由你决定。');
  return lines.join('\n');
}
