/** Core domain types shared by the server, the desktop shell and the web UI. */

export type Phase =
  | 'todo'
  | 'queued'
  | 'planning'
  | 'confirm'
  | 'building'
  | 'review'
  | 'done'
  | 'failed'
  | 'closed';

export type Gate = 'plan' | 'changes';

export type ExecutorKind = 'mock' | 'cli' | 'api';

/** `mock` | `api:openai` | `cli:<preset>` — see shared/runtimes.ts. */
export type RuntimeId = string;

export type ThinkingLevel = 'low' | 'medium' | 'high';

export type Tier = 'light' | 'standard' | 'heavy';

export type MachineKind = 'local' | 'ssh' | 'cloud' | 'wsl';

export type MachineStatus = 'online' | 'offline' | 'checking' | 'error' | 'unknown';

export type AuthKind = 'password' | 'key';

export type RunKind = 'plan' | 'build' | 'merge' | 'review' | 'update';

export type RunStatus = 'running' | 'done' | 'failed' | 'stopped';

export type MessageRole = 'user' | 'chief' | 'agent' | 'system';

export type MessageKind =
  | 'text'
  | 'todo-card'
  | 'proposal'
  | 'question'
  | 'notice'
  | 'plan-chip'
  | 'error'
  | 'summary'
  | 'digest';

export type ArtifactKind = 'plan' | 'changes' | 'verification' | 'conflict';

export interface RouteSignal {
  key: string;
  weight: number;
  value: number;
  hint: string;
}

export interface Route {
  tier: Tier;
  executor: ExecutorKind;
  runtime: RuntimeId;
  model: string | null;
  thinking: ThinkingLevel;
  splitPlanBuild: boolean;
  aiReview: boolean;
  reason: string;
  reasonCode?: string;
  signals: RouteSignal[];
  score: number;
  decidedBy: 'heuristic' | 'llm' | 'user';
}

export interface MachineCapabilities {
  os?: string;
  arch?: string;
  git?: string;
  node?: string;
  claude?: string;
  codex?: string;
  claudeVerified?: boolean;
  codexVerified?: boolean;
  /** Detected CLI runtimes: runtime id → executable path. */
  runtimes?: Record<string, string>;
  /** Runtimes that answered the verification prompt. */
  verifiedRuntimes?: string[];
  diskFreeGb?: number;
  workRootWritable?: boolean;
  gitVersion?: string;
}

export interface Machine {
  id: string;
  name: string;
  kind: MachineKind;
  host: string | null;
  port: number | null;
  user: string | null;
  authKind: AuthKind | null;
  keyPath: string | null;
  workRoot: string;
  status: MachineStatus;
  statusDetail: string | null;
  lastSeen: number | null;
  capabilities: MachineCapabilities;
  concurrency: number;
  hasSecret: boolean;
  fingerprint: string | null;
  createdAt: number;
}

export interface Agent {
  id: string;
  name: string;
  role: string;
  avatar: string;
  color: string;
  runtime: RuntimeId;
  providerId: string | null;
  model: string | null;
  thinking: ThinkingLevel;
  permissions: {
    push: boolean;
    merge: boolean;
    remoteShell: boolean;
  };
  quotaRemaining?: number | null;
  quotaResetAt?: number | null;
  quotaNote?: string | null;
  accountLabel?: string | null;
  createdAt: number;
}

export interface Provider {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  createdAt: number;
}

/** Outbound MCP server an agent can call tools on. */
export interface Connection {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  hasToken: boolean;
  createdAt: number;
}

export interface Project {
  id: string;
  name: string;
  slug: string;
  icon: string;
  machineId: string;
  repoPath: string;
  remoteUrl: string | null;
  baseBranch: string;
  mergeStrategy: 'merge' | 'squash';
  deleteBranchOnDone: boolean;
  cliPlacement: 'remote' | 'local';
  createdAt: number;
}

export interface Skill {
  id: string;
  scope: 'team' | 'project' | 'agent';
  projectId: string | null;
  agentId: string | null;
  name: string;
  description: string;
  content: string;
  version: number;
  source: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface SkillVersion {
  id: string;
  skillId: string;
  version: number;
  content: string;
  createdAt: number;
}

export interface AgentMemory {
  agentId: string;
  content: string;
  updatedAt: number;
}

export interface KnowledgeEntry {
  id: string;
  scope: 'team' | 'project';
  projectId: string | null;
  title: string;
  content: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

export interface Schedule {
  id: string;
  projectId: string;
  title: string;
  spec: string;
  agentId: string | null;
  mode: 'plan' | 'run';
  intervalMinutes: number;
  dailyTime?: string | null;
  enabled: boolean;
  lastRunAt: number | null;
  nextRunAt: number;
  createdAt: number;
}

export interface ProjectRepo {
  id: string;
  projectId: string;
  name: string;
  machineId: string;
  repoPath: string;
  remoteUrl: string | null;
  baseBranch: string;
  isPrimary: boolean;
  createdAt: number;
}

export interface Tag {
  id: string;
  projectId: string;
  name: string;
  color: string;
}

export interface Task {
  id: string;
  projectId: string;
  seq: number;
  title: string;
  spec: string;
  phase: Phase;
  gate: Gate | null;
  reviewing: boolean;
  agentId: string | null;
  machineId: string | null;
  route: Route | null;
  ownerId: string;
  createdBy: 'human' | 'chief' | 'agent' | 'mcp';
  origin: string;
  tokens: number;
  lastError?: string | null;
  tags: Tag[];
  createdAt: number;
  updatedAt: number;
  gateSince: number | null;
  archivedAt: number | null;
  raceGroup?: string | null;
  raceLabel?: string | null;
  repoId?: string | null;
  parentId?: string | null;
  repoIds?: string[] | null;
  topicId?: string | null;
}

export interface RunRepo {
  repoId: string;
  name: string;
  repoPath: string;
  worktree: string;
  branch: string;
  baseSha: string;
  headSha: string;
}

export interface Run {
  id: string;
  taskId: string;
  kind: RunKind;
  status: RunStatus;
  executor: ExecutorKind;
  runtime: RuntimeId;
  model: string | null;
  machineId: string;
  branch: string | null;
  worktree: string | null;
  baseSha: string | null;
  headSha: string | null;
  error: string | null;
  usage: { tokens: number; steps: number } | null;
  repos?: RunRepo[] | null;
  startedAt: number;
  endedAt: number | null;
}

export interface ChangeFile {
  path: string;
  oldPath: string | null;
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'binary';
  additions: number;
  deletions: number;
}

export interface ChangesMeta {
  baseSha: string;
  repos?: {
    repoId: string;
    name: string;
    baseSha: string;
    headSha: string;
    files: ChangeFile[];
    additions: number;
    deletions: number;
  }[];
  headSha: string;
  files: ChangeFile[];
  additions: number;
  deletions: number;
  truncated: boolean;
}

export interface Artifact {
  id: string;
  taskId: string;
  runId: string;
  kind: ArtifactKind;
  version: number;
  title: string | null;
  content: string;
  meta: ChangesMeta | Record<string, unknown> | null;
  createdAt: number;
}

export interface Message {
  id: string;
  scope: 'topic' | 'task';
  topicId: string | null;
  taskId: string | null;
  runId: string | null;
  role: MessageRole;
  kind: MessageKind;
  content: string;
  meta: Record<string, unknown> | null;
  hidden?: boolean;
  createdAt: number;
}

export interface Topic {
  id: string;
  title: string;
  brief: TopicBrief | null;
  status: 'active' | 'archived';
  pinned: boolean;
  autopilot?: boolean;
  createdAt: number;
  lastActiveAt: number;
  unread: number;
}

export interface TopicBrief {
  goal: string;
  progress: string;
  next: string;
  waiting: number;
}

export interface Notification {
  id: string;
  kind: 'gate' | 'failed' | 'done' | 'info';
  title: string;
  body: string;
  taskId: string | null;
  read: boolean;
  createdAt: number;
}

export interface AppSettings {
  theme: 'dark' | 'light' | 'blue' | 'system';
  tourCompleted?: boolean;
  language: 'zh-CN' | 'en-US';
  chiefAgentId: string | null;
  routerMode: 'heuristic' | 'llm';
  routerProviderId?: string | null;
  dataDir: string;
  version: string;
  restoreSession?: boolean;
  uiDensity?: 'comfortable' | 'compact';
  usageQuotaEnabled?: boolean;
  usageDailyTokens?: number;
  usageMonthlyTokens?: number;
  telemetryEnabled?: boolean;
  appBaseUrl?: string | null;
}

export interface Team {
  id: string;
  name: string;
  charter: string;
}

export interface Bootstrap {
  team: Team;
  members: { id: string; name: string; avatar: string }[];
  agents: Agent[];
  machines: Machine[];
  projects: Project[];
  providers: Provider[];
  connections: Connection[];
  topics: Topic[];
  tags: Tag[];
  settings: AppSettings;
  counts: {
    waitingOnYou: number;
    running: number;
    failed: number;
    inboxUnread: number;
  };
}

export interface RunEvent {
  type:
    | 'run.start'
    | 'run.thinking'
    | 'run.tool'
    | 'run.text'
    | 'run.plan'
    | 'run.changes'
    | 'run.diff'
    | 'run.log'
    | 'run.usage'
    | 'run.error'
    | 'run.end'
    | 'task.update'
    | 'notification'
    | 'machine.status'
    | 'chief.message';
  runId?: string;
  taskId?: string;
  seq: number;
  at: number;
  payload: Record<string, unknown>;
}
