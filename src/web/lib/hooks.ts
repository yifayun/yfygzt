import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Agent,
  AppSettings,
  Artifact,
  Bootstrap,
  ChangesMeta,
  Machine,
  Message,
  Connection,
  Notification,
  Project,
  Provider,
  Route,
  Run,
  Task,
  Topic,
} from '../../shared/types';
import { api } from './api';
import { useLiveStore } from '../store/events';
import type { RunEvent } from '../../shared/types';

export interface TaskDetail {
  task: Task;
  project: Project | null;
  agent: Agent | null;
  machine: Machine | null;
  runs: Run[];
  messages: Message[];
  plans: Artifact[];
  changes: Artifact[];
  verifications: Artifact[];
  conflicts: Artifact[];
}

const POLL = 4000;

export function useBootstrap() {
  return useQuery({
    queryKey: ['bootstrap'],
    queryFn: () => api.get<Bootstrap & { notifications: Notification[] }>('/api/bootstrap'),
    refetchInterval: POLL,
  });
}

export function useTasks() {
  return useQuery({
    queryKey: ['tasks'],
    queryFn: () => api.get<Task[]>('/api/tasks'),
    refetchInterval: POLL,
  });
}

export function useTask(id: string | undefined) {
  return useQuery({
    queryKey: ['task', id],
    queryFn: () => api.get<TaskDetail>(`/api/tasks/${id}`),
    enabled: Boolean(id),
    refetchInterval: (query) => {
      const data = query.state.data as TaskDetail | undefined;
      if (!data) return POLL;
      return ['queued', 'planning', 'building'].includes(data.task.phase) ? 1200 : POLL;
    },
  });
}

export function useCompactTopic() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (topicId: string) =>
      api.post<{ compacted: boolean; hidden: number; kept: number; source: 'model' | 'rules' }>(
        `/api/topics/${topicId}/compact`,
        {},
      ),
    onSuccess: (_result, topicId) => {
      void client.invalidateQueries({ queryKey: ['topic', topicId] });
      void client.invalidateQueries({ queryKey: ['bootstrap'] });
    },
  });
}

export function useTopicMessages(topicId: string | null) {
  return useQuery({
    queryKey: ['topic', topicId],
    queryFn: () => api.get<Message[]>(`/api/topics/${topicId}/messages`),
    enabled: Boolean(topicId),
    refetchInterval: POLL,
  });
}

export function useNotifications() {
  return useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<Notification[]>('/api/notifications'),
    refetchInterval: POLL * 2,
  });
}

export function useSearch(query: string) {
  return useQuery({
    queryKey: ['search', query],
    queryFn: () =>
      api.get<{ tasks: Task[]; projects: Project[]; agents: Agent[]; topics: Topic[] }>(
        `/api/search?q=${encodeURIComponent(query)}`,
      ),
    enabled: query.trim().length > 0,
  });
}

// ------------------------------------------------------------------ mutations

function useInvalidate() {
  const client = useQueryClient();
  return (...keys: string[][]) => {
    for (const key of keys) void client.invalidateQueries({ queryKey: key });
  };
}

export function useCreateTask() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: { projectId: string; title: string; spec?: string; tagIds?: string[]; agentId?: string | null; repoId?: string | null; repoIds?: string[] }) =>
      api.post<Task>('/api/tasks', body),
    onSuccess: () => invalidate(['tasks'], ['bootstrap']),
  });
}

export function useUpdateTask() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) => api.patch<Task>(`/api/tasks/${id}`, patch),
    onSuccess: (task) => invalidate(['tasks'], ['task', task.id], ['bootstrap']),
  });
}

export function useDeleteTask() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.del(`/api/tasks/${id}`),
    onSuccess: () => invalidate(['tasks'], ['bootstrap']),
  });
}

export function useStartTask() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, mode, route, agentId, machineId }: { id: string; mode: 'plan' | 'run'; route?: Route | null; agentId?: string | null; machineId?: string | null }) =>
      api.post<Task>(`/api/tasks/${id}/start`, { mode, route: route ?? null, agentId, machineId }),
    onSuccess: (task) => invalidate(['tasks'], ['task', task.id], ['bootstrap']),
  });
}

export function useConfirmTask() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.post<Task>(`/api/tasks/${id}/confirm`, {}),
    onSuccess: (task) => invalidate(['tasks'], ['task', task.id], ['bootstrap']),
  });
}

export function useDoneTask() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, merge }: { id: string; merge: boolean }) => api.post<Task>(`/api/tasks/${id}/done`, { merge }),
    onSuccess: (task) => invalidate(['tasks'], ['task', task.id], ['bootstrap'], ['notifications']),
  });
}

export function useReviewTask() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, reviewerAgentId, autoRevise }: { id: string; reviewerAgentId?: string | null; autoRevise?: boolean }) =>
      api.post<Task>(`/api/tasks/${id}/review`, { reviewerAgentId: reviewerAgentId ?? null, autoRevise: Boolean(autoRevise) }),
    onSuccess: (task) => invalidate(['task', task.id], ['tasks'], ['bootstrap'], ['notifications']),
  });
}

export function useTaskAction() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, action, machineId }: { id: string; action: 'retry' | 'stop' | 'hibernate' | 'close' | 'reopen'; machineId?: string }) =>
      api.post<Task>(`/api/tasks/${id}/${action}`, machineId ? { machineId } : {}),
    onSuccess: (task) => invalidate(['tasks'], ['task', task.id], ['bootstrap']),
  });
}

export function useSendTaskMessage() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) => api.post<{ task: Task }>(`/api/tasks/${id}/messages`, { text }),
    onSuccess: (_data, variables) => invalidate(['task', variables.id], ['tasks'], ['bootstrap']),
  });
}

export function useRoutePreview() {
  return useMutation({
    mutationFn: ({ id, machineId, agentId }: { id: string; machineId?: string | null; agentId?: string | null }) =>
      api.post<Route>(`/api/tasks/${id}/route`, { machineId: machineId ?? null, agentId: agentId ?? null }),
  });
}

export function useChiefSend() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ topicId, text }: { topicId: string; text: string }) =>
      api.post<{ messages: Message[]; created: Task[] }>('/api/chief/messages', { topicId, text }),
    onSuccess: (_data, variables) =>
      invalidate(['topic', variables.topicId], ['tasks'], ['bootstrap'], ['notifications']),
  });
}

export function useCreateTopic() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (title: string) => api.post<Topic>('/api/topics', { title }),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export function useCreateMachine() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<{ machine: Machine }>('/api/machines', body),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export function useUpdateMachine() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) => api.patch<Machine>(`/api/machines/${id}`, patch),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export function useDeleteMachine() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.del(`/api/machines/${id}`),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export function useProbeMachine() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.post<{ ok: boolean; steps: { key: string; ok: boolean; detail: string }[]; trustRequired?: { fingerprint: string } }>(`/api/machines/${id}/probe`, {}),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export function useTrustMachine() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, fingerprint }: { id: string; fingerprint: string }) => api.post(`/api/machines/${id}/trust`, { fingerprint }),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export function useVerifyCli() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, runtime }: { id: string; runtime: string }) =>
      api.post<{ ok: boolean; detail: string }>(`/api/machines/${id}/verify`, { runtime }),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export function useCreateAgent() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<Agent>('/api/agents', body),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export function useUpdateAgent() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) => api.patch<Agent>(`/api/agents/${id}`, patch),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export function useDeleteAgent() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.del(`/api/agents/${id}`),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export interface MemoryEntry {
  id: string;
  content: string;
  source: string | null;
  createdAt: number;
}

export function useMemories(agentId: string | undefined) {
  return useQuery({
    queryKey: ['memories', agentId],
    queryFn: () => api.get<MemoryEntry[]>(`/api/agents/${agentId}/memories`),
    enabled: Boolean(agentId),
  });
}

export function useAddMemory() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ agentId, content }: { agentId: string; content: string }) =>
      api.post<MemoryEntry[]>(`/api/agents/${agentId}/memories`, { content }),
    onSuccess: (_data, variables) => invalidate(['memories', variables.agentId], ['bootstrap']),
  });
}

export function useDeleteMemory() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ agentId, memoryId }: { agentId: string; memoryId: string }) =>
      api.del(`/api/agents/${agentId}/memories/${memoryId}`),
    onSuccess: (_data, variables) => invalidate(['memories', variables.agentId], ['bootstrap']),
  });
}

export function useCreateProject() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<Project>('/api/projects', body),
    onSuccess: () => invalidate(['bootstrap'], ['tasks']),
  });
}

export function useUpdateProject() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) => api.patch<Project>(`/api/projects/${id}`, patch),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export function useRepoInfo(machineId: string | null, repoPath: string) {
  return useQuery({
    queryKey: ['repo-info', machineId, repoPath],
    queryFn: () =>
      api.get<{ ok: boolean; branches: string[] }>(
        `/api/repo/info?machineId=${encodeURIComponent(machineId ?? '')}&path=${encodeURIComponent(repoPath)}`,
      ),
    enabled: Boolean(machineId && repoPath.trim().length > 1),
    retry: false,
    staleTime: 10_000,
  });
}

export function useCreateProvider() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<Provider>('/api/providers', body),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export function useConfigureYunapi() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: {
      apiKey?: string;
      model: string;
      useAsDecision?: boolean;
      applyToAgents?: boolean;
      agentModels?: Record<string, string>;
      test?: boolean;
    }) =>
      api.post<{
        provider: Provider;
        agentsUpdated: number;
        settings: AppSettings;
        test: { ok: boolean; model?: string; error?: string } | null;
      }>('/api/providers/yunapi', body),
    onSuccess: () => invalidate(['bootstrap', 'usage']),
  });
}

export function useUsageSummary() {
  return useQuery({
    queryKey: ['usage'],
    queryFn: () =>
      api.get<{
        totalTokens: number;
        taskCount: number;
        runCount: number;
        byAgent: { id: string; name: string; tokens: number }[];
        today: { tokens: number; runs: number };
        month: { tokens: number; runs: number };
        quota: { enabled: boolean; daily: number; monthly: number };
        blocked: boolean;
      }>('/api/usage'),
    staleTime: 15_000,
  });
}

export function useUpdateProvider() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) => api.patch(`/api/providers/${id}`, patch),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export function useDeleteProvider() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.del(`/api/providers/${id}`),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export interface McpConfig {
  enabled: boolean;
  url: string;
  token: string;
  protocolVersion: string;
  example: unknown;
  tools: string[];
}

export function useMcpConfig() {
  return useQuery({
    queryKey: ['mcp'],
    queryFn: () => api.get<McpConfig>('/api/mcp'),
  });
}

export function useRotateMcp() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.post<{ token: string }>('/api/mcp/rotate', {}),
    onSuccess: () => invalidate(['mcp']),
  });
}

export interface RuntimePresetInfo {
  id: string;
  name: string;
  binary: string;
  args: string[];
  promptMode: 'stdin' | 'arg';
  experimental: boolean;
  hint: string | null;
  overridden: boolean;
}

export function useRuntimes() {
  return useQuery({
    queryKey: ['runtimes'],
    queryFn: () => api.get<{ presets: RuntimePresetInfo[] }>('/api/runtimes'),
  });
}

export function useSaveRuntime() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) => api.put(`/api/runtimes/${id}`, patch),
    onSuccess: () => invalidate(['runtimes'], ['bootstrap']),
  });
}

export function useDeleteProject() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: string | { id: string; force?: boolean }) => {
      const id = typeof input === 'string' ? input : input.id;
      const force = typeof input === 'string' ? false : Boolean(input.force);
      return api.del(`/api/projects/${id}${force ? '?force=1' : ''}`);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['bootstrap'] });
      void client.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}

export function useDeleteTopic() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/api/topics/${id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: ['bootstrap'] }),
  });
}

export interface SshSuggestions {
  hostsPath: string;
  sshConfigPath: string;
  hosts: { name: string; address: string }[];
  knownHosts: { host: string; port: number }[];
  configs: { alias: string; hostname: string | null; user: string | null; port: number | null; identityFile: string | null }[];
}

export interface BrowseResult {
  path: string;
  parent: string | null;
  home: string;
  separator: '/' | '\\';
  isRepo: boolean;
  dirs: { name: string; path: string }[];
}

export function useBrowseDir(machineId: string | null, target: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['browse', machineId, target],
    queryFn: () =>
      api.get<BrowseResult>(`/api/machines/${machineId}/browse?path=${encodeURIComponent(target ?? '')}`),
    enabled: enabled && Boolean(machineId),
    retry: false,
  });
}

export function useSshSuggestions(enabled: boolean) {
  return useQuery({
    queryKey: ['ssh-suggestions'],
    queryFn: () => api.get<SshSuggestions>('/api/ssh/suggestions'),
    enabled,
    staleTime: 60_000,
  });
}

export function useTestProvider() {
  return useMutation({
    mutationFn: (id: string) => api.post<{ ok: boolean; model?: string; detail?: string; error?: string }>(`/api/providers/${id}/test`, {}),
  });
}

export function useLoadDemo() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.post<{ ok: boolean; projectId: string | null }>('/api/demo', {}),
    onSuccess: () => invalidate(['bootstrap'], ['tasks'], ['topics'], ['notifications']),
  });
}

export function useCreateConnection() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: { name: string; url: string; token?: string }) => api.post<Connection>('/api/connections', body),
    onSuccess: () => invalidate(['bootstrap'], ['connections']),
  });
}

export function useDeleteConnection() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.del(`/api/connections/${id}`),
    onSuccess: () => invalidate(['bootstrap'], ['connections']),
  });
}

export function useTestConnection() {
  return useMutation({
    mutationFn: (id: string) =>
      api.post<{ ok: boolean; tools: { name: string; description: string }[] }>(`/api/connections/${id}/test`, {}),
  });
}

export function useSaveSettings() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (patch: Partial<AppSettings>) => api.patch<AppSettings>('/api/settings', patch),
    onSuccess: () => invalidate(['bootstrap']),
  });
}

export function useMarkNotificationsRead() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id?: string) => api.post('/api/notifications/read', id ? { id } : {}),
    onSuccess: () => invalidate(['notifications'], ['bootstrap']),
  });
}

export function useDiff(taskId: string, artifactId: string | null, file: string | null, repo: string | null = null) {
  return useQuery({
    queryKey: ['diff', taskId, artifactId, file, repo],
    queryFn: () =>
      api.get<{ patch: string; truncated: boolean; meta: ChangesMeta; file: string | null }>(
        `/api/tasks/${taskId}/diff?${new URLSearchParams({
          ...(artifactId ? { artifactId } : {}),
          ...(file ? { file } : {}),
          ...(repo ? { repo } : {}),
        }).toString()}`,
      ),
    enabled: Boolean(taskId && artifactId),
  });
}

// ------------------------------------------------------------------- SSE feed

export function useEventStream(enabled: boolean): void {
  const client = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    const url = `/api/events${api.token ? `?token=${api.token}` : ''}`;
    const source = new EventSource(url);
    let timer: number | null = null;
    const pending = new Set<string>();

    const schedule = (keys: string[][]) => {
      for (const key of keys) pending.add(JSON.stringify(key));
      if (timer) return;
      timer = window.setTimeout(() => {
        timer = null;
        for (const raw of pending) {
          void client.invalidateQueries({ queryKey: JSON.parse(raw) as string[] });
        }
        pending.clear();
      }, 180);
    };

    source.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as { type: RunEvent['type']; runId?: string; taskId?: string; payload: Record<string, unknown>; at: number };
        if (parsed.type.startsWith('run.')) {
          useLiveStore.getState().push({
            type: parsed.type,
            runId: parsed.runId,
            taskId: parsed.taskId,
            at: parsed.at,
            payload: parsed.payload,
          });
        }
        if (parsed.type === 'task.update' || parsed.type === 'run.end' || parsed.type === 'run.start') {
          schedule([['tasks'], ['bootstrap'], ...(parsed.taskId ? [['task', parsed.taskId]] : [])]);
        }
        if (parsed.type === 'notification') schedule([['notifications'], ['bootstrap'], ['inbox']]);
        if (parsed.type === 'machine.status') schedule([['bootstrap']]);
        if (parsed.type === 'chief.message') schedule([['topic', String(parsed.payload.topicId ?? '')]]);
      } catch {
        // ignore malformed events
      }
    };
    source.onerror = () => {
      // EventSource retries on its own; nothing to do.
    };
    return () => {
      source.close();
      if (timer) clearTimeout(timer);
    };
  }, [client, enabled]);
}

export type { Provider };

export function usePushTaskBranch() {
  return useMutation({
    mutationFn: (id: string) => api.post<{ ok: boolean; branch: string; output: string }>(`/api/tasks/${id}/push`),
  });
}

export function useStartRace() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, agentIds, mode }: { id: string; agentIds: string[]; mode: 'plan' | 'run' }) =>
      api.post<{ group: string; tasks: Task[]; errors: string[] }>(`/api/tasks/${id}/race`, { agentIds, mode }),
    onSuccess: () => invalidate(['tasks'], ['bootstrap']),
  });
}

export function useChooseRace() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.post<{ ok: boolean; closed: string[] }>(`/api/tasks/${id}/race/choose`, {}),
    onSuccess: () => invalidate(['tasks'], ['bootstrap', 'task']),
  });
}

export function useGithubConfig() {
  return useQuery({ queryKey: ['github-config'], queryFn: () => api.get<{ configured: boolean }>('/api/github/config') });
}

export function useSaveGithubToken() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (token: string) => api.put<{ configured: boolean }>('/api/github/config', { token }),
    onSuccess: () => invalidate(['github-config']),
  });
}

export function useAmendCommit() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, message }: { id: string; message: string }) =>
      api.post<{ ok: boolean; headSha: string; branch: string }>(`/api/tasks/${id}/commit-message`, { message }),
    onSuccess: (_data, variables) => invalidate(['task', variables.id], ['diff']),
  });
}

export function useCreatePr() {
  return useMutation({
    mutationFn: ({ id, title, body }: { id: string; title: string; body: string }) =>
      api.post<{ ok: boolean; url: string; number: number; branch: string }>(`/api/tasks/${id}/pr`, { title, body }),
  });
}

export function useCheckpoints(taskId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['checkpoints', taskId],
    queryFn: () => api.get<{ checkpoints: { id: string; sha: string; message: string; createdAt: number; repos?: string[] }[] }>(`/api/tasks/${taskId}/checkpoints`),
    enabled,
  });
}

export function useCheckpointDiff(taskId: string, checkpointId: string | null, file: string | null, repo: string | null) {
  return useQuery({
    queryKey: ['checkpoint-diff', taskId, checkpointId, file, repo],
    queryFn: () => {
      const params = new URLSearchParams();
      if (file) params.set('file', file);
      if (repo) params.set('repo', repo);
      const suffix = params.toString();
      return api.get<{ patch: string; truncated: boolean; meta: ChangesMeta; file: string | null }>(
        `/api/tasks/${taskId}/checkpoints/${checkpointId}/diff${suffix ? `?${suffix}` : ''}`,
      );
    },
    enabled: Boolean(taskId && checkpointId),
  });
}

export function useRestoreCheckpointFile() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, checkpointId, file }: { id: string; checkpointId: string; file: string }) =>
      api.post<{ ok: boolean; path: string; action: 'restored' | 'removed' }>(`/api/tasks/${id}/checkpoints/${checkpointId}/restore-file`, { file }),
    onSuccess: (_data, variables) =>
      invalidate(['checkpoint-diff', variables.id], ['checkpoints', variables.id], ['tree', variables.id], ['diff', variables.id]),
  });
}

export function useCreateCheckpoint() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, message }: { id: string; message: string }) =>
      api.post<{ ok: boolean; checkpoint: { id: string; sha: string; message: string } }>(`/api/tasks/${id}/checkpoints`, { message }),
    onSuccess: (_data, variables) => invalidate(['checkpoints', variables.id]),
  });
}

export function useRestoreCheckpoint() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, checkpointId }: { id: string; checkpointId: string }) =>
      api.post<{ ok: boolean; headSha: string }>(`/api/tasks/${id}/checkpoints/${checkpointId}/restore`, {}),
    onSuccess: (_data, variables) => invalidate(['checkpoints', variables.id], ['task', variables.id], ['diff']),
  });
}

export function useGithubIssueConfig() {
  return useQuery({
    queryKey: ['github-issue-config'],
    queryFn: () => api.get<{ projectId: string; label: string; enabled: boolean; tokenConfigured: boolean }>('/api/github/issues/config'),
  });
}

export function useSaveGithubIssueConfig() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (patch: { projectId?: string; label?: string; enabled?: boolean }) =>
      api.put<{ projectId: string; label: string; enabled: boolean }>('/api/github/issues/config', patch),
    onSuccess: () => invalidate(['github-issue-config']),
  });
}

export function useSyncGithubIssues() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.post<{ created: number; skipped: number; error?: string; tasks: { id: string; title: string }[] }>('/api/github/issues/sync', {}),
    onSuccess: () => invalidate(['tasks'], ['bootstrap']),
  });
}

export function useProjectRepos(projectId: string | null) {
  return useQuery({
    queryKey: ['project-repos', projectId],
    queryFn: () => api.get<{ repos: { id: string; name: string; repoPath: string; baseBranch: string; isPrimary: boolean; remoteUrl: string | null }[] }>(`/api/projects/${projectId}/repos`),
    enabled: Boolean(projectId),
  });
}

export function useCreateProjectRepo() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ projectId, name, repoPath, baseBranch }: { projectId: string; name: string; repoPath: string; baseBranch: string }) =>
      api.post(`/api/projects/${projectId}/repos`, { name, repoPath, baseBranch }),
    onSuccess: (_data, variables) => invalidate(['project-repos', variables.projectId]),
  });
}

export function useDeleteProjectRepo() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ projectId, repoId }: { projectId: string; repoId: string }) => api.del(`/api/projects/${projectId}/repos/${repoId}`),
    onSuccess: (_data, variables) => invalidate(['project-repos', variables.projectId]),
  });
}

export interface WorktreeFilePayload {
  path: string;
  content: string;
  base64: boolean;
  truncated: boolean;
  size: number;
  mime: string;
}

export function useWorktreeFiles(taskId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['worktree-files', taskId],
    queryFn: () => api.get<{ worktree: string; files: string[] }>(`/api/tasks/${taskId}/tree`),
    enabled,
  });
}

export function useWorktreeFile(taskId: string, path: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['worktree-file', taskId, path],
    queryFn: () => api.get<WorktreeFilePayload>(`/api/tasks/${taskId}/file?path=${encodeURIComponent(path ?? '')}`),
    enabled: enabled && Boolean(path),
  });
}

export function useSaveWorktreeFile() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ taskId, path, content }: { taskId: string; path: string; content: string }) =>
      api.put<{ ok: boolean; path: string; size: number }>(`/api/tasks/${taskId}/file`, { path, content }),
    onSuccess: (_data, variables) => invalidate(['worktree-file', variables.taskId], ['worktree-files', variables.taskId]),
  });
}

export interface ConnectorConfig {
  projectId: string;
  slack: { configured: boolean; channel: string };
  linear: { configured: boolean; team: string };
  jira: { configured: boolean; domain: string; email: string; jql: string };
}

export function useConnectorConfig() {
  return useQuery({ queryKey: ['connector-config'], queryFn: () => api.get<ConnectorConfig>('/api/connectors/config') });
}

export function useSaveConnectorConfig() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: Record<string, string | undefined>) => api.put<ConnectorConfig>('/api/connectors/config', body),
    onSuccess: () => invalidate(['connector-config']),
  });
}

export function useSyncConnectors() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.post<{ slack: { created: number; skipped: number; error?: string }; linear: { created: number; skipped: number; error?: string }; jira: { created: number; skipped: number; error?: string } }>('/api/connectors/sync', {}),
    onSuccess: () => invalidate(['tasks']),
  });
}

export function useTaskChildren(taskId: string) {
  return useQuery({
    queryKey: ['task-children', taskId],
    queryFn: () => api.get<{ children: Task[] }>(`/api/tasks/${taskId}/children`),
  });
}

export interface ScheduleItem {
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
  lastTaskId?: string | null;
  nextRunAt: number;
  createdAt: number;
}

export function useSchedules() {
  return useQuery({ queryKey: ['schedules'], queryFn: () => api.get<{ schedules: ScheduleItem[] }>('/api/schedules') });
}

export function useCreateSchedule() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: { projectId: string; title: string; spec?: string; agentId?: string | null; intervalMinutes?: number; dailyTime?: string | null; mode?: 'plan' | 'run' }) =>
      api.post<ScheduleItem>('/api/schedules', body),
    onSuccess: () => invalidate(['schedules']),
  });
}

export function useUpdateSchedule() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: { enabled?: boolean; title?: string; spec?: string; agentId?: string | null; mode?: 'plan' | 'run'; intervalMinutes?: number; dailyTime?: string | null };
    }) =>
      api.patch<ScheduleItem>(`/api/schedules/${id}`, patch),
    onSuccess: () => invalidate(['schedules']),
  });
}

export function useDeleteSchedule() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.del(`/api/schedules/${id}`),
    onSuccess: () => invalidate(['schedules']),
  });
}

export function useRunDueSchedules() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.post<{ created: { scheduleId: string; taskId: string }[] }>('/api/schedules/run-due?force=1', {}),
    onSuccess: () => invalidate(['tasks'], ['schedules']),
  });
}

export function useRunSchedule() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.post<{ created: { scheduleId: string; taskId: string; title: string } }>(`/api/schedules/${id}/run`, {}),
    onSuccess: () => invalidate(['tasks'], ['schedules']),
  });
}

export function useNetwork() {
  return useQuery({
    queryKey: ['network'],
    queryFn: () => api.get<{ port: number | null; addresses: string[] }>('/api/network'),
    staleTime: 30_000,
  });
}

export interface PluginItem {
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  enabled?: boolean;
  builtin?: boolean;
  templates?: { id: string; name: string; title: string; spec: string; description?: string }[];
}

export function usePlugins() {
  return useQuery({ queryKey: ['plugins'], queryFn: () => api.get<{ installed: PluginItem[]; catalog: PluginItem[] }>('/api/plugins') });
}

export interface PluginCatalogItem extends PluginItem {
  category: string;
  tags: string[];
  featured: boolean;
  changelog: { version: string; notes: string }[];
  installedVersion: string | null;
  updateAvailable: boolean;
}

export interface PluginUpdate {
  id: string;
  name: string;
  installedVersion: string;
  latestVersion: string;
}

export function usePluginMarket() {
  return useQuery({
    queryKey: ['plugin-market'],
    queryFn: () => api.get<{ plugins: PluginCatalogItem[]; index: { id: string }[] }>('/api/plugins/market'),
  });
}

export function usePluginUpdates() {
  return useQuery({
    queryKey: ['plugin-updates'],
    queryFn: () => api.get<{ updates: PluginUpdate[] }>('/api/plugins/updates'),
  });
}

export function useUpdatePlugin() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.post<PluginItem>('/api/plugins/update', { id }),
    onSuccess: () => invalidate(['plugins'], ['plugin-market'], ['plugin-updates'], ['plugin-templates']),
  });
}

export function useUpdateAllPlugins() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.post<{ updated: PluginItem[]; skipped: string[] }>('/api/plugins/update', { all: true }),
    onSuccess: () => invalidate(['plugins'], ['plugin-market'], ['plugin-updates'], ['plugin-templates']),
  });
}

export function useInstallPlugin() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.post<PluginItem>('/api/plugins/install', { id }),
    onSuccess: () => invalidate(['plugins'], ['plugin-templates']),
  });
}

export function useSetPluginEnabled() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => api.patch<PluginItem>(`/api/plugins/${id}`, { enabled }),
    onSuccess: () => invalidate(['plugins'], ['plugin-templates']),
  });
}

export function useUninstallPlugin() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.del(`/api/plugins/${id}`),
    onSuccess: () => invalidate(['plugins'], ['plugin-templates']),
  });
}

export function usePluginTemplates() {
  return useQuery({
    queryKey: ['plugin-templates'],
    queryFn: () => api.get<{ templates: { id: string; name: string; title: string; spec: string; description?: string }[] }>('/api/plugins/templates'),
  });
}

export interface RemoteInstance {
  id: string;
  name: string;
  url: string;
  hasToken: boolean;
  createdAt: number;
}

export function useRemotes() {
  return useQuery({ queryKey: ['remotes'], queryFn: () => api.get<{ servers: RemoteInstance[] }>('/api/remotes') });
}

export function useAddRemote() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: { name: string; url: string; token?: string }) => api.post<RemoteInstance>('/api/remotes', body),
    onSuccess: () => invalidate(['remotes']),
  });
}

export function useDeleteRemote() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.del(`/api/remotes/${id}`),
    onSuccess: () => invalidate(['remotes']),
  });
}

export function useCheckRemote() {
  return useMutation({
    mutationFn: (id: string) => api.post<{ ok: boolean; version?: string; error?: string }>(`/api/remotes/${id}/check`, {}),
  });
}

export function usePluginRegistry() {
  return useMutation({
    mutationFn: (url: string) => api.get<{ plugins: PluginItem[] }>(`/api/plugins/registry?url=${encodeURIComponent(url)}`),
  });
}

export function useInstallManifest() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (manifest: PluginItem) => api.post<PluginItem>('/api/plugins/install-manifest', { manifest }),
    onSuccess: () => invalidate(['plugins'], ['plugin-templates']),
  });
}

export function useBrowseRemote() {
  return useMutation({
    mutationFn: (id: string) =>
      api.get<{ ok: boolean; error?: string; projects: { id: string; name: string }[]; tasks: { id: string; seq: number; title: string; phase: string }[] }>(`/api/remotes/${id}/browse`),
  });
}

export interface SkillItem {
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

export function useSkills(filter: { scope?: string; projectId?: string; agentId?: string } = {}) {
  const params = new URLSearchParams(Object.entries(filter).filter((entry): entry is [string, string] => Boolean(entry[1])));
  return useQuery({ queryKey: ['skills', params.toString()], queryFn: () => api.get<{ skills: SkillItem[] }>(`/api/skills?${params.toString()}`) });
}

export function useCreateSkill() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: { name: string; description?: string; content: string; scope?: string; projectId?: string; agentId?: string }) => api.post<SkillItem>('/api/skills', body),
    onSuccess: () => invalidate(['skills']),
  });
}

export function useUpdateSkill() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { name?: string; description?: string; content?: string } }) => api.patch<SkillItem>(`/api/skills/${id}`, patch),
    onSuccess: () => invalidate(['skills']),
  });
}

export function useDeleteSkill() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: string) => api.del(`/api/skills/${id}`), onSuccess: () => invalidate(['skills']) });
}

export function useSkillVersions(skillId: string | null) {
  return useQuery({
    queryKey: ['skill-versions', skillId],
    queryFn: () => api.get<{ versions: { id: string; version: number; content: string; createdAt: number }[] }>(`/api/skills/${skillId}/versions`),
    enabled: Boolean(skillId),
  });
}

export function useRollbackSkill() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) => api.post<SkillItem>(`/api/skills/${id}/rollback`, { version }),
    onSuccess: () => invalidate(['skills'], ['skill-versions']),
  });
}

export interface SkillImportItem {
  file: string;
  name: string;
  description: string;
  content: string;
  exists: boolean;
}

export interface SkillImportPreview {
  dir: string;
  truncated: boolean;
  items: SkillImportItem[];
}

export interface SkillImportResult {
  dir: string;
  truncated: boolean;
  imported: number;
  updated: number;
  skipped: number;
  items: { file: string; name: string; action: 'created' | 'updated' | 'skipped' }[];
}

export function useScanSkillDir() {
  return useMutation({
    mutationFn: (body: { dir: string; machineId?: string | null }) => api.post<SkillImportPreview>('/api/skills/scan', body),
  });
}

export function useImportSkills() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: { dir: string; machineId?: string | null; scope?: string; projectId?: string; agentId?: string; overwrite?: boolean }) =>
      api.post<SkillImportResult>('/api/skills/import', body),
    onSuccess: () => invalidate(['skills']),
  });
}

export function useAgentMemory(agentId: string) {
  return useQuery({ queryKey: ['agent-memory', agentId], queryFn: () => api.get<{ agentId: string; content: string; updatedAt: number }>(`/api/agents/${agentId}/memory`), enabled: Boolean(agentId) });
}

export function useSaveAgentMemory() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ agentId, content }: { agentId: string; content: string }) => api.put<{ content: string }>(`/api/agents/${agentId}/memory`, { content }),
    onSuccess: (_data, variables) => invalidate(['agent-memory', variables.agentId]),
  });
}

export interface KnowledgeItem {
  id: string;
  scope: 'team' | 'project';
  projectId: string | null;
  title: string;
  content: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

export function useKnowledge(filter: { scope?: string; projectId?: string } = {}) {
  const params = new URLSearchParams(Object.entries(filter).filter((entry): entry is [string, string] => Boolean(entry[1])));
  return useQuery({ queryKey: ['knowledge', params.toString()], queryFn: () => api.get<{ entries: KnowledgeItem[] }>(`/api/knowledge?${params.toString()}`) });
}

export function useCreateKnowledge() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: { title: string; content: string; scope?: 'team' | 'project'; projectId?: string; tags?: string[] }) => api.post<KnowledgeItem>('/api/knowledge', body),
    onSuccess: () => invalidate(['knowledge']),
  });
}

export function useUpdateKnowledge() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { title?: string; content?: string; tags?: string[] } }) => api.patch<KnowledgeItem>(`/api/knowledge/${id}`, patch),
    onSuccess: () => invalidate(['knowledge']),
  });
}

export interface KnowledgeImportItem {
  file: string;
  title: string;
  tags: string[];
  content: string;
  exists: boolean;
}

export interface KnowledgeImportPreview {
  dir: string;
  truncated: boolean;
  items: KnowledgeImportItem[];
}

export interface KnowledgeImportResult {
  dir: string;
  truncated: boolean;
  imported: number;
  updated: number;
  skipped: number;
  items: { file: string; title: string; action: 'created' | 'updated' | 'skipped' }[];
}

export function useScanKnowledgeDir() {
  return useMutation({
    mutationFn: (body: { dir: string; machineId?: string | null }) => api.post<KnowledgeImportPreview>('/api/knowledge/scan', body),
  });
}

export function useImportKnowledge() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: { dir: string; machineId?: string | null; scope?: 'team' | 'project'; projectId?: string; overwrite?: boolean }) =>
      api.post<KnowledgeImportResult>('/api/knowledge/import', body),
    onSuccess: () => invalidate(['knowledge']),
  });
}

export function useDeleteKnowledge() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: string) => api.del(`/api/knowledge/${id}`), onSuccess: () => invalidate(['knowledge']) });
}

export interface AgentAccount {
  id: string;
  agentId: string;
  label: string;
  runtime: string | null;
  providerId: string | null;
  model: string | null;
  thinking: string | null;
  quotaRemaining: number | null;
  createdAt: number;
}

export function useAgentAccounts(agentId: string) {
  return useQuery({
    queryKey: ['agent-accounts', agentId],
    queryFn: () => api.get<{ accounts: AgentAccount[] }>(`/api/agents/${agentId}/accounts`),
    enabled: Boolean(agentId),
  });
}

export function useAddAgentAccount() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ agentId, ...body }: { agentId: string; label: string; model?: string | null; quotaRemaining?: number | null }) =>
      api.post<{ id: string }>(`/api/agents/${agentId}/accounts`, body),
    onSuccess: (_data, variables) => invalidate(['agent-accounts', variables.agentId]),
  });
}

export function useActivateAgentAccount() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ accountId }: { accountId: string; agentId: string }) =>
      api.post<{ agent: unknown }>(`/api/agent-accounts/${accountId}/activate`, {}),
    onSuccess: (_data, variables) => {
      invalidate(['agent-accounts', variables.agentId]);
      invalidate(['bootstrap']);
    },
  });
}

export function useDeleteAgentAccount() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ accountId }: { accountId: string; agentId: string }) => api.del<{ ok: boolean }>(`/api/agent-accounts/${accountId}`),
    onSuccess: (_data, variables) => invalidate(['agent-accounts', variables.agentId]),
  });
}

export function useSetTopicAutopilot() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ topicId, autopilot }: { topicId: string; autopilot: boolean }) =>
      api.patch<{ id: string; autopilot: boolean }>(`/api/topics/${topicId}`, { autopilot }),
    onSuccess: () => invalidate(['bootstrap'], ['topic']),
  });
}

export function useConsultAgents() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: { topicId: string; text: string; agentIds: string[] }) => api.post<{ messages: Message[] }>('/api/chief/consult', body),
    onSuccess: (_data, variables) => invalidate(['topic', variables.topicId], ['bootstrap']),
  });
}

export interface DriveItem {
  id: string;
  parentId: string | null;
  name: string;
  kind: 'file' | 'folder';
  mime: string | null;
  size: number;
  trashed: boolean;
  createdAt: number;
  updatedAt: number;
}

export function useDriveItems(parentId: string | null, trash: boolean) {
  return useQuery({
    queryKey: ['drive', parentId, trash],
    queryFn: () => api.get<{ items: DriveItem[] }>(`/api/drive?${parentId ? `parentId=${encodeURIComponent(parentId)}&` : ''}${trash ? 'trash=1' : ''}`),
  });
}

export function useDriveContent(id: string | null) {
  return useQuery({
    queryKey: ['drive-content', id],
    queryFn: () => api.get<{ id: string; name: string; mime: string; size: number; base64: string }>(`/api/drive/${id}/content`),
    enabled: Boolean(id),
  });
}

export function useCreateDriveFolder() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: { name: string; parentId: string | null }) => api.post<{ id: string }>('/api/drive/folder', body),
    onSuccess: () => invalidate(['drive']),
  });
}

export function useUploadDriveFile() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: { name: string; parentId: string | null; mime: string; dataBase64: string }) => api.post<{ id: string }>('/api/drive/upload', body),
    onSuccess: () => invalidate(['drive']),
  });
}

export function useTrashDriveItem() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, forever }: { id: string; forever?: boolean }) => api.del(`/api/drive/${id}${forever ? '?forever=1' : ''}`),
    onSuccess: () => invalidate(['drive']),
  });
}

export function useRestoreDriveItem() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: string) => api.post(`/api/drive/${id}/restore`, {}), onSuccess: () => invalidate(['drive']) });
}

export function useRenameDriveItem() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api.patch(`/api/drive/${id}`, { name }),
    onSuccess: () => invalidate(['drive']),
  });
}

export interface OAuthProvider {
  id: string;
  name: string;
  scopes: string;
  configured: boolean;
  connected: boolean;
  account: string | null;
  expiresAt: number | null;
  redirectBase: string | null;
}

export function useOAuthProviders() {
  return useQuery({ queryKey: ['oauth-providers'], queryFn: () => api.get<{ providers: OAuthProvider[] }>('/api/oauth/providers') });
}

export function useSaveOAuthProvider() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ provider, body }: { provider: string; body: { clientId?: string; clientSecret?: string; redirectBase?: string } }) =>
      api.put(`/api/oauth/providers/${provider}`, body),
    onSuccess: () => invalidate(['oauth-providers']),
  });
}

export function useStartOAuth() {
  return useMutation({ mutationFn: (provider: string) => api.get<{ url: string }>(`/api/oauth/${provider}/start`) });
}

export function useDisconnectOAuth() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (provider: string) => api.del(`/api/oauth/connections/${provider}`),
    onSuccess: () => invalidate(['oauth-providers']),
  });
}

export interface RunHistoryItem {
  id: string;
  taskId: string;
  taskTitle: string;
  taskSeq: number;
  projectName: string;
  kind: string;
  status: string;
  runtime: string;
  executor: string;
  model: string | null;
  tokens: number | null;
  error: string | null;
  startedAt: number;
  endedAt: number | null;
}

export function useRecentRuns(status = '') {
  return useQuery({
    queryKey: ['runs', status],
    queryFn: () => api.get<{ runs: (RunHistoryItem & { usage: { tokens: number } | null })[] }>(`/api/runs?${status ? `status=${encodeURIComponent(status)}` : ''}`),
    refetchInterval: 15_000,
  });
}

export function useRetryTask() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, agentId, machineId, mode }: { id: string; agentId?: string | null; machineId?: string | null; mode?: 'plan' | 'run' }) =>
      api.post<Task>(`/api/tasks/${id}/retry`, { agentId, machineId, mode }),
    onSuccess: (task) => invalidate(['tasks'], ['task', task.id], ['runs'], ['bootstrap']),
  });
}

export function useBotConfig() {
  return useQuery({ queryKey: ['bot-config'], queryFn: () => api.get<{ configured: boolean; endpoint: string }>('/api/bots/config') });
}

export function useCreateBotToken() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: () => api.post<{ token: string; endpoint: string }>('/api/bots/token', {}), onSuccess: () => invalidate(['bot-config']) });
}

export function useDeleteBotToken() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: () => api.del('/api/bots/token'), onSuccess: () => invalidate(['bot-config']) });
}

export interface GithubStatus {
  configured: boolean;
  repo?: string;
  branch?: string | null;
  error?: string;
  pull?: { number: number; title: string; url: string; state: string; mergeable: boolean | null; headSha: string | null } | null;
  reviews?: { id: number; state: string; body: string; submittedAt: string | null; user: string | null }[];
  checks?: { name: string; status: string; conclusion: string | null }[];
  actions?: { id: number; name: string; status: string; conclusion: string | null; url: string | null }[];
}

export function useTaskGithub(taskId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['task-github', taskId],
    queryFn: () => api.get<GithubStatus>(`/api/tasks/${taskId}/github`),
    enabled,
    refetchInterval: enabled ? 30_000 : false,
  });
}

export function useSubmitGithubReview() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ taskId, event, body }: { taskId: string; event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT'; body: string }) =>
      api.post<{ ok: boolean }>(`/api/tasks/${taskId}/github/review`, { event, body }),
    onSuccess: (_data, variables) => invalidate(['task-github', variables.taskId]),
  });
}

export interface ConnectorItem {
  id: string;
  title: string;
  description: string;
  url: string | null;
  source: 'linear' | 'jira' | 'slack';
}

export function useConnectorItems(provider: 'linear' | 'jira' | 'slack', enabled: boolean) {
  return useQuery({
    queryKey: ['connector-items', provider],
    queryFn: () => api.get<{ items: ConnectorItem[]; error?: string }>(`/api/connectors/items?provider=${provider}`),
    enabled,
    staleTime: 60_000,
  });
}

export interface DaemonWorker {
  id: string;
  name: string;
  hostname: string;
  runtimes: Record<string, string>;
  concurrency: number;
  status: string;
  lastSeen: number;
  createdAt: number;
}

export function useDaemons() {
  return useQuery({ queryKey: ['daemons'], queryFn: () => api.get<{ workers: DaemonWorker[]; configured: boolean }>('/api/daemons'), refetchInterval: 15_000 });
}

export function useCreateDaemonToken() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: () => api.post<{ token: string }>('/api/daemons/token', {}), onSuccess: () => invalidate(['daemons']) });
}

export function useDeleteDaemon() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: string) => api.del(`/api/daemons/${id}`), onSuccess: () => invalidate(['daemons']) });
}

export function useComputerScreen() {
  return useQuery({
    queryKey: ['computer-screen'],
    queryFn: () => api.get<{ width: number; height: number; base64: string }>('/api/computer/screen'),
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

export function useComputerClick() {
  return useMutation({ mutationFn: (body: { x: number; y: number; button?: 'left' | 'right' }) => api.post<{ ok: boolean }>('/api/computer/click', body) });
}

export function useComputerType() {
  return useMutation({ mutationFn: (body: { text: string }) => api.post<{ ok: boolean }>('/api/computer/type', body) });
}

export function useComputerKey() {
  return useMutation({ mutationFn: (body: { key: string }) => api.post<{ ok: boolean }>('/api/computer/key', body) });
}

export interface TeamSecretMeta {
  key: string;
  note: string | null;
  updatedAt: number;
}

export function useSecrets() {
  return useQuery({ queryKey: ['secrets'], queryFn: () => api.get<{ secrets: TeamSecretMeta[] }>('/api/secrets') });
}

export function useSaveSecret() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ key, value, note }: { key: string; value: string; note?: string }) => api.put(`/api/secrets/${encodeURIComponent(key)}`, { value, note }),
    onSuccess: () => invalidate(['secrets']),
  });
}

export function useDeleteSecret() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (key: string) => api.del(`/api/secrets/${encodeURIComponent(key)}`), onSuccess: () => invalidate(['secrets']) });
}

export interface TeamMember {
  id: string;
  name: string;
  avatar: string;
  role: string;
  username?: string | null;
  lastLoginAt?: number | null;
}

export function useMembers() {
  return useQuery({ queryKey: ['members'], queryFn: () => api.get<{ members: TeamMember[] }>('/api/members') });
}

export interface SessionIdentity {
  name: string;
  role: string;
  owner: boolean;
}

/**
 * Who the current tab is signed in as. The desktop shell reports `owner`;
 * a browser session reports the member and its role, which is what decides
 * whether write buttons are shown at all.
 */
export function useSession() {
  return useQuery({
    queryKey: ['session'],
    queryFn: () => api.get<{ identity: SessionIdentity | null; signedIn: boolean }>('/api/auth/session'),
    staleTime: 60_000,
  });
}

export function useAddMember() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { name: string; role: string; username?: string; password?: string }) =>
      api.post<{ id: string }>('/api/members', input),
    onSuccess: () => invalidate(['members']),
  });
}

export function useUpdateMember() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string; name?: string; role?: string; username?: string | null; password?: string }) =>
      api.patch<{ ok: boolean }>(`/api/members/${id}`, input),
    onSuccess: () => invalidate(['members']),
  });
}

export function useDeleteMember() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: string) => api.del(`/api/members/${id}`), onSuccess: () => invalidate(['members']) });
}

export function useRewindTask() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, checkpointId }: { id: string; checkpointId?: string }) =>
      api.post<{ ok: boolean; task: unknown }>(`/api/tasks/${id}/rewind`, { checkpointId }),
    onSuccess: (_data, variables) => invalidate(['task', variables.id], ['checkpoints', variables.id], ['diff'], ['tasks']),
  });
}
