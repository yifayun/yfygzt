import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Clock,
  Cpu,
  FileText,
  GitBranch,
  Globe,
  History,
  Loader2,
  MoreHorizontal,
  PanelRight,
  RotateCcw,
  Sparkles,
  GitPullRequest,
  ShieldCheck,
  Swords,
  TerminalSquare,
  Square,
  XCircle,
} from 'lucide-react';
import type { Artifact, Run, Task } from '../../shared/types';
import {
  useChooseRace,
  useCheckpoints,
  useConfirmTask,
  useCreateCheckpoint,
  useDeleteTask,
  useBootstrap,
  useDoneTask,
  useRestoreCheckpoint,
  useReviewTask,
  useRewindTask,
  useSendTaskMessage,
  useTask,
  useTaskChildren,
  useTaskAction,
  type TaskDetail,
} from '../lib/hooks';
import { useAppStore } from '../store/app';
import { useLiveStore } from '../store/events';
import { useT } from '../i18n';
import { PHASE_META, formatDuration, formatRelative, formatTokens, isWaitingOnYou } from '../lib/format';
import { Avatar, Badge, Button, Checkbox, Dialog, DialogContent, Dropdown, DropdownContent, DropdownItem, DropdownLabel, DropdownSeparator, DropdownTrigger, EmptyState, IconButton, Input, Spinner, Tip, cn } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { DocPanel } from '../components/task/DocPanel';
import { RaceDialog } from '../components/dialogs/RaceDialog';
import { TaskBrowser } from '../components/task/TaskBrowser';
import { RunTerminal } from '../components/task/RunTerminal';
import { GithubPanel } from '../components/task/GithubPanel';
import { StartDialog } from '../components/dialogs/StartDialog';
import { toast } from 'sonner';
import { downloadFile } from '../lib/download';

function SystemMessage({ content, meta, onOpenPlan }: { content: string; meta: Record<string, unknown> | null; onOpenPlan: () => void }) {
  const t = useT();
  const labels: Record<string, string> = {
    'plan.ready': t('chat.planReady'),
    'changes.ready': t('chat.changesReady'),
    'plan.confirmed': t('chat.planConfirmed'),
    'task.done': t('chat.taskDone'),
    'run.failed': t('chat.runFailed'),
    'run.stopped': t('chat.runStopped'),
    'merge.failed': t('chat.mergeFailed'),
    'review.ready': t('chat.reviewReady'),
    'review.failed': t('chat.reviewFailed'),
  };
  if (content === 'plan.ready' || content === 'changes.ready') {
    return (
      <button
        type="button"
        onClick={onOpenPlan}
        className="flex w-full items-center gap-2 rounded-lg border border-brand/25 bg-brand/[0.06] px-2.5 py-2 text-left hover:bg-brand/10"
      >
        {content === 'plan.ready' ? <FileText className="h-3.5 w-3.5 text-brand" /> : <GitBranch className="h-3.5 w-3.5 text-brand" />}
        <span className="text-[12px] text-ink">{labels[content]}</span>
        <span className="ml-auto text-[10.5px] text-brand">{t('common.view')} →</span>
      </button>
    );
  }
  if (content === 'run.failed' || content === 'merge.failed') {
    return (
      <div className="rounded-lg border border-danger/30 bg-danger/[0.06] px-3 py-2 text-[11.5px] text-danger">
        {labels[content]}
        {meta?.message ? <div className="mt-0.5 font-mono text-[10.5px] text-danger/80">{String(meta.message)}</div> : null}
      </div>
    );
  }
  return (
    <div className="flex justify-center py-1">
      <span className="rounded-full border border-line bg-raised px-2.5 py-[2px] text-[10.5px] text-faint">{labels[content] ?? content}</span>
    </div>
  );
}

function LiveRun({ events }: { events: { type: string; payload: Record<string, unknown> }[] }) {
  const t = useT();
  if (!events.length) return null;
  return (
    <div className="rounded-xl border border-brand/25 bg-brand/[0.04] px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-brand">
        <Loader2 className="h-3 w-3 animate-spin" />
        {t('workspace.runningNow')}
      </div>
      <div className="mt-1.5 space-y-1.5">
        {events.slice(-14).map((event, index) => {
          if (event.type === 'run.thinking') {
            return (
              <div key={index} className="text-[11.5px] italic text-muted">
                {String(event.payload.text ?? '')}
              </div>
            );
          }
          if (event.type === 'run.text') {
            return (
              <div key={index} className="text-[12px] leading-5 text-ink">
                {String(event.payload.text ?? '')}
              </div>
            );
          }
          if (event.type === 'run.tool') {
            return (
              <div key={index} className="flex items-center gap-1.5 font-mono text-[10.5px] text-muted">
                <span className="rounded bg-raised px-1 py-[1px] text-brand">{String(event.payload.tool ?? 'tool')}</span>
                <span className="truncate text-faint">{String(event.payload.detail ?? '')}</span>
              </div>
            );
          }
          if (event.type === 'run.log') {
            return (
              <div key={index} className="font-mono text-[10.5px] text-faint">
                {String(event.payload.text ?? '')}
              </div>
            );
          }
          return null;
        })}
      </div>
    </div>
  );
}

function DoneDialog({ task, open, onOpenChange, onDone }: { task: Task; open: boolean; onOpenChange: (open: boolean) => void; onDone: (merge: boolean) => void }) {
  const t = useT();
  const [merge, setMerge] = useState(true);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('task.markDone')}
        description={`#${task.seq} ${task.title}`}
        width="w-[460px]"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" size="sm" onClick={() => onDone(merge)}>
              {t('common.done')}
            </Button>
          </>
        }
      >
        <div className="space-y-2.5">
          <Checkbox checked={merge} onChange={setMerge} label={t('task.mergeOnDone')} />
          <p className="text-[11.5px] leading-5 text-muted">
            勾选后会把 <span className="font-mono text-ink">yfw/</span> 分支合并进基线分支；取消则只标记完成、保留分支。
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RunHistory({ runs }: { runs: Run[] }) {
  const t = useT();
  const language = useAppStore((state) => state.language);
  if (!runs.length) return <div className="px-2 py-2 text-[11px] text-faint">{t('task.noRuns')}</div>;
  return (
    <div className="max-h-[280px] overflow-y-auto">
      {runs.map((run) => (
        <div key={run.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[11.5px] hover:bg-raised/60">
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              run.status === 'done' ? 'bg-success' : run.status === 'failed' ? 'bg-danger' : run.status === 'stopped' ? 'bg-warning' : 'bg-brand',
            )}
          />
          <span className="text-ink">{run.kind}</span>
          <span className="text-faint">{run.executor}</span>
          <span className="ml-auto text-[10.5px] text-faint">{formatRelative(run.startedAt, language)}</span>
          {run.usage ? <span className="font-mono text-[10px] text-faint">{formatTokens(run.usage.tokens)}</span> : null}
        </div>
      ))}
    </div>
  );
}

function CheckpointDialog({ task, open, onOpenChange }: { task: Task; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const language = useAppStore((state) => state.language);
  const checkpoints = useCheckpoints(task.id, open);
  const createCheckpoint = useCreateCheckpoint();
  const restoreCheckpoint = useRestoreCheckpoint();
  const rewindTask = useRewindTask();
  const [message, setMessage] = useState('');

  const create = () => {
    createCheckpoint.mutate(
      { id: task.id, message: message.trim() || t('task.checkpoints') },
      {
        onSuccess: () => {
          setMessage('');
          toast.success(t('task.checkpointCreated'));
        },
        onError: (error: Error) => toast.error(error.message),
      },
    );
  };

  const restore = (checkpointId: string) => {
    restoreCheckpoint.mutate(
      { id: task.id, checkpointId },
      {
        onSuccess: () => {
          toast.success(t('task.checkpointRestored'));
          onOpenChange(false);
        },
        onError: (error: Error) => toast.error(error.message),
      },
    );
  };

  const rewind = () => {
    rewindTask.mutate(
      { id: task.id },
      {
        onSuccess: () => {
          toast.success(t('task.rewound'));
          onOpenChange(false);
        },
        onError: (error: Error) => toast.error(error.message),
      },
    );
  };

  const list = checkpoints.data?.checkpoints ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('task.checkpoints')}
        description={`#${task.seq} ${task.title}`}
        width="w-[520px]"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={rewind} disabled={rewindTask.isPending}>
              <RotateCcw className="h-3 w-3" />
              {t('task.rewind')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-[11.5px] leading-5 text-muted">{t('task.checkpointHint')}</p>
          <div className="flex items-center gap-2">
            <Input
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder={t('task.checkpointPlaceholder')}
              onKeyDown={(event) => {
                if (event.key === 'Enter') create();
              }}
            />
            <Button variant="secondary" size="sm" onClick={create} disabled={createCheckpoint.isPending}>
              {createCheckpoint.isPending ? <Spinner /> : null}
              {t('task.createCheckpoint')}
            </Button>
          </div>

          {checkpoints.isError ? (
            <div className="rounded-md border border-danger/30 bg-danger/5 px-2 py-1.5 text-[11.5px] text-danger">
              {(checkpoints.error as Error).message}
            </div>
          ) : list.length ? (
            <div className="max-h-[300px] space-y-1 overflow-y-auto scroll-thin">
              {list.map((checkpoint) => (
                <div
                  key={checkpoint.id}
                  className="flex items-center gap-2 rounded-md border border-line bg-raised/40 px-2 py-1.5 text-[11.5px]"
                >
                  <span className="font-mono text-[10.5px] text-brand">{checkpoint.sha.slice(0, 7)}</span>
                  <span className="min-w-0 flex-1 truncate text-ink">{checkpoint.message || '—'}</span>
                  <span className="shrink-0 text-[10.5px] text-faint">{formatRelative(checkpoint.createdAt, language)}</span>
                  <Button variant="ghost" size="xs" onClick={() => restore(checkpoint.id)} disabled={restoreCheckpoint.isPending}>
                    {t('task.restoreCheckpoint')}
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={<RotateCcw className="h-5 w-5" />} title={t('task.noCheckpoints')} hint={t('task.checkpointHint')} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function loadTaskUi(taskId: string): { panelOpen?: boolean; terminalOpen?: boolean; browserOpen?: boolean } {
  try {
    return JSON.parse(localStorage.getItem(`yfy.task.${taskId}.ui`) ?? '{}') as { panelOpen?: boolean; terminalOpen?: boolean; browserOpen?: boolean };
  } catch {
    return {};
  }
}

export function TaskPage() {
  const { id } = useParams<{ id: string }>();
  const t = useT();
  const navigate = useNavigate();
  const language = useAppStore((state) => state.language);
  const { data: detail, isLoading, refetch } = useTask(id);
  const confirmTask = useConfirmTask();
  const doneTask = useDoneTask();
  const sendMessage = useSendTaskMessage();
  const reviewTask = useReviewTask();
  const chooseRace = useChooseRace();
  const { data: bootstrap } = useBootstrap();
  const taskAction = useTaskAction();
  const deleteTask = useDeleteTask();
  const [doneOpen, setDoneOpen] = useState(false);
  const [startOpen, setStartOpen] = useState(false);
  const savedUi = loadTaskUi(id ?? '');
  const [panelOpen, setPanelOpen] = useState(savedUi.panelOpen ?? true);
  const [terminalOpen, setTerminalOpen] = useState(savedUi.terminalOpen ?? false);
  const [raceOpen, setRaceOpen] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(savedUi.browserOpen ?? false);
  const [githubOpen, setGithubOpen] = useState(false);
  const [checkpointOpen, setCheckpointOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [infoOpen, setInfoOpen] = useState(false);
  const live = useLiveStore((state) => state.byRun);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!id) return;
    try {
      localStorage.setItem(`yfy.task.${id}.ui`, JSON.stringify({ panelOpen, terminalOpen, browserOpen }));
    } catch {
      // storage unavailable
    }
  }, [id, panelOpen, terminalOpen, browserOpen]);

  const task = detail?.task;
  const children = useTaskChildren(task?.id ?? '');
  const runningRun = detail?.runs.find((run) => run.status === 'running');
  const events = runningRun ? (live[runningRun.id] ?? []) : [];
  const displayRun = runningRun ?? detail?.runs[0] ?? null;
  const terminalEvents = displayRun ? (live[displayRun.id] ?? []) : [];
  const buildRun = [...(detail?.runs ?? [])].reverse().find((run) => run.kind === 'build');
  const projectMachine = bootstrap?.machines.find((machine) => machine.id === detail?.project?.machineId);
  const shellCwd =
    detail?.project && (projectMachine?.kind === 'local' || detail?.project?.cliPlacement === 'local')
      ? buildRun?.worktree ?? detail.project.repoPath
      : null;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [detail?.messages.length, events.length]);

  useEffect(() => {
    if (task?.phase === 'review') setPanelOpen(true);
  }, [task?.phase]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key === '`') {
        event.preventDefault();
        setTerminalOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (isLoading || !detail || !task) {
    return (
      <div className="flex h-full items-center justify-center text-muted">
        <Spinner size={18} />
      </div>
    );
  }

  const meta = PHASE_META[task.phase];
  const project = detail.project;
  const agent = detail.agent;
  const waiting = isWaitingOnYou(task.phase);
  const running = ['queued', 'planning', 'building'].includes(task.phase);

  const primary = () => {
    if (task.phase === 'confirm') confirmTask.mutate(task.id);
    else if (task.phase === 'review') setDoneOpen(true);
    else if (task.phase === 'todo' || task.phase === 'failed' || task.phase === 'closed') setStartOpen(true);
  };

  const primaryLabel =
    task.phase === 'confirm'
      ? t('task.confirmPlan')
      : task.phase === 'review'
        ? t('task.markDone')
        : task.phase === 'todo' || task.phase === 'closed'
          ? t('common.start')
          : t('task.retry');

  const send = () => {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    sendMessage.mutate({ id: task.id, text }, { onSuccess: () => void refetch() });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 overflow-x-auto border-b border-line bg-surface/60 px-3 backdrop-blur scroll-thin">
        <IconButton onClick={() => navigate('/')} aria-label={t('common.back')}>
          <ArrowLeft className="h-4 w-4" />
        </IconButton>
        <Tip label={agent?.name ?? t('task.agent')} side="bottom">
          <span>
            <Avatar name={agent?.name} emoji={agent?.avatar} color={agent?.color} size={22} />
          </span>
        </Tip>
        <span className="text-[13px] text-muted">{project?.icon}</span>
        <span className="font-mono text-[11px] text-faint">#{task.seq}</span>
        <Badge tone={meta.tone as never} className={cn(waiting && 'animate-pulse')}>
          {t(meta.key)}
        </Badge>
        {task.raceGroup ? (
          <Badge tone="review">
            {t('task.raceBadge')} {task.raceLabel ?? ''}
          </Badge>
        ) : null}
        <button type="button" onClick={() => setInfoOpen((open) => !open)} className="min-w-0 flex-1 truncate text-left text-[13px] font-medium text-ink hover:underline">
          {task.title}
        </button>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {!task.raceGroup && ['todo', 'failed', 'closed'].includes(task.phase) ? (
            <Button variant="ghost" size="sm" onClick={() => setRaceOpen(true)}>
              <Swords className="h-3.5 w-3.5" />
              {t('task.race')}
            </Button>
          ) : null}
          {task.raceGroup && (task.phase === 'confirm' || task.phase === 'review') ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={chooseRace.isPending}
              onClick={() =>
                chooseRace.mutate(task.id, {
                  onSuccess: () => toast.success(t('task.raceChosen')),
                  onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                })
              }
            >
              {t('task.raceChoose')}
            </Button>
          ) : null}
          {task.reviewing ? (
            <Badge tone="review" className="animate-pulse">
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              {t('task.reviewing')}
            </Badge>
          ) : task.phase === 'confirm' || task.phase === 'review' ? (
            <Dropdown>
              <DropdownTrigger asChild>
                <Button variant="ghost" size="sm">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {t('task.review')}
                </Button>
              </DropdownTrigger>
              <DropdownContent>
                <DropdownLabel>{t('task.chooseReviewer')}</DropdownLabel>
                {(bootstrap?.agents ?? [])
                  .filter((agent) => agent.id !== task.agentId)
                  .map((agent) => (
                    <DropdownItem key={agent.id} onSelect={() => reviewTask.mutate({ id: task.id, reviewerAgentId: agent.id })}>
                      <Avatar name={agent.name} emoji={agent.avatar} color={agent.color} size={16} />
                      {agent.name}
                    </DropdownItem>
                  ))}
                <DropdownSeparator />
                <DropdownItem onSelect={() => reviewTask.mutate({ id: task.id, autoRevise: true })}>{t('task.reviewAuto')}</DropdownItem>
              </DropdownContent>
            </Dropdown>
          ) : null}
          {task.tokens ? (
            <Tip label={`${task.tokens} tokens`} side="bottom">
              <span className="hidden items-center gap-1 text-[10.5px] text-faint md:flex">
                <span className="h-3 w-[2px] rounded-full bg-brand/60" />
                {formatTokens(task.tokens)}
              </span>
            </Tip>
          ) : null}
          <Tip label={t('task.github')} side="bottom">
            <IconButton aria-label={t('task.github')} title={t('task.github')} onClick={() => setGithubOpen(true)}>
              <GitPullRequest className="h-3.5 w-3.5" />
            </IconButton>
          </Tip>
          <Tip label={t('task.browser')} side="bottom">
            <IconButton aria-label={t('task.browser')} title={t('task.browser')} onClick={() => setBrowserOpen((open) => !open)}>
              <Globe className={browserOpen ? 'h-3.5 w-3.5 text-brand' : 'h-3.5 w-3.5'} />
            </IconButton>
          </Tip>
          <Tip label={t('task.terminal')} side="bottom">
            <IconButton aria-label={t('task.terminal')} title={t('task.terminal')} onClick={() => setTerminalOpen((open) => !open)}>
              <TerminalSquare className={terminalOpen ? 'h-3.5 w-3.5 text-brand' : 'h-3.5 w-3.5'} />
            </IconButton>
          </Tip>
          <Dropdown>
            <DropdownTrigger asChild>
              <IconButton aria-label={t('task.runs')} title={t('task.runs')}>
                <History className="h-3.5 w-3.5" />
              </IconButton>
            </DropdownTrigger>
            <DropdownContent>
              <DropdownLabel>{t('task.runs')}</DropdownLabel>
              <RunHistory runs={detail.runs} />
            </DropdownContent>
          </Dropdown>

          <Dropdown>
            <DropdownTrigger asChild>
              <IconButton aria-label={t('common.more')}>
                <MoreHorizontal className="h-4 w-4" />
              </IconButton>
            </DropdownTrigger>
            <DropdownContent>
              {task.phase === 'failed' ? <DropdownItem onSelect={() => taskAction.mutate({ id: task.id, action: 'retry' })}>{t('task.retry')}</DropdownItem> : null}
              {task.phase === 'failed'
                ? (bootstrap?.machines ?? [])
                    .filter((item) => item.id !== task.machineId)
                    .map((item) => (
                      <DropdownItem key={item.id} onSelect={() => taskAction.mutate({ id: task.id, action: 'retry', machineId: item.id })}>
                        {t('task.retryOnMachine', { machine: item.name })}
                      </DropdownItem>
                    ))
                : null}
              {running ? <DropdownItem onSelect={() => taskAction.mutate({ id: task.id, action: 'stop' })}>{t('task.stop')}</DropdownItem> : null}
            {running ? <DropdownItem onSelect={() => taskAction.mutate({ id: task.id, action: 'hibernate' })}>{t('task.hibernate')}</DropdownItem> : null}
              {task.phase === 'done' || task.phase === 'closed' ? (
                <DropdownItem onSelect={() => taskAction.mutate({ id: task.id, action: 'reopen' })}>{t('task.reopen')}</DropdownItem>
              ) : null}
              {!running && task.phase !== 'closed' ? (
                <DropdownItem onSelect={() => taskAction.mutate({ id: task.id, action: 'close' })}>{t('task.close')}</DropdownItem>
              ) : null}
              <DropdownSeparator />
              <DropdownItem onSelect={() => setCheckpointOpen(true)}>
                <RotateCcw className="mr-1 h-3 w-3" />
                {t('task.checkpoints')}
              </DropdownItem>
              <DropdownSeparator />
              <DropdownItem
                onSelect={() =>
                  void downloadFile(`/api/tasks/${task.id}/export?format=md`).catch((error: Error) => toast.error(error.message))
                }
              >
                {t('export.markdown')}
              </DropdownItem>
              <DropdownItem
                onSelect={() =>
                  void downloadFile(`/api/tasks/${task.id}/export?format=json`).catch((error: Error) => toast.error(error.message))
                }
              >
                {t('export.json')}
              </DropdownItem>
              <DropdownSeparator />
              <DropdownItem
                danger
                onSelect={() => {
                  deleteTask.mutate(task.id, { onSuccess: () => navigate('/') });
                }}
              >
                {t('common.delete')}
              </DropdownItem>
            </DropdownContent>
          </Dropdown>

          <IconButton onClick={() => setPanelOpen((open) => !open)} title={t('task.plan')}>
            <PanelRight className={cn('h-4 w-4', panelOpen && 'text-brand')} />
          </IconButton>

          {running ? (
            <Button variant="danger" size="sm" onClick={() => taskAction.mutate({ id: task.id, action: 'stop' })}>
              <Square className="h-3 w-3" />
              {t('task.stop')}
            </Button>
          ) : (
            <Button variant={waiting ? 'primary' : 'secondary'} size="sm" onClick={primary}>
              {task.phase === 'confirm' ? <CheckCircle2 className="h-3.5 w-3.5" /> : null}
              {task.phase === 'review' ? <GitBranch className="h-3.5 w-3.5" /> : null}
              {task.phase === 'failed' ? <RotateCcw className="h-3.5 w-3.5" /> : null}
              {task.phase === 'todo' || task.phase === 'closed' ? <Sparkles className="h-3.5 w-3.5" /> : null}
              {primaryLabel}
            </Button>
          )}
        </div>
      </header>

      {infoOpen ? (
        <div className="border-b border-line bg-raised/40 px-4 py-3">
          <div className="grid grid-cols-2 gap-4 text-[11.5px] md:grid-cols-4">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-faint">{t('task.route')}</div>
              <div className="mt-0.5 text-ink">
                {task.route ? `${task.route.tier} · ${task.route.runtime}${task.route.model ? ` · ${task.route.model}` : ''}` : '—'}
              </div>
              {task.route?.reason ? <div className="mt-0.5 text-[10.5px] text-muted">{task.route.reason}</div> : null}
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-faint">{t('task.machine')}</div>
              <div className="mt-0.5 flex items-center gap-1 text-ink">
                <Cpu className="h-3 w-3 text-faint" />
                {detail.machine?.name ?? '—'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-faint">{t('task.startedAt')}</div>
              <div className="mt-0.5 flex items-center gap-1 text-ink">
                <Clock className="h-3 w-3 text-faint" />
                {formatRelative(task.createdAt, language)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider text-faint">{t('task.lastError')}</div>
              <div className={cn('mt-0.5 truncate', task.lastError ? 'text-danger' : 'text-faint')}>{task.lastError ?? '—'}</div>
            </div>
          </div>
          <div className="mt-3 border-t border-line pt-3">
            <div className="text-[10px] uppercase tracking-wider text-faint">{t('task.spec')}</div>
            <div className="mt-1 whitespace-pre-wrap text-[12px] leading-6 text-muted">{task.spec || '—'}</div>
          </div>
        </div>
      ) : null}

      {children.data?.children.length ? (
        <div className="flex h-9 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line bg-raised/30 px-3 text-[10.5px] scroll-thin">
          <span className="shrink-0 text-faint">{t('task.subtasks')}</span>
          {children.data.children.map((child) => (
            <button
              key={child.id}
              type="button"
              onClick={() => navigate(`/t/${child.id}`)}
              className="shrink-0 rounded-md border border-line bg-surface px-1.5 py-0.5 text-muted hover:border-line-strong hover:text-ink"
            >
              #{child.seq} · {child.title.split(' · ').slice(-1)[0]} · {t(PHASE_META[child.phase].key)}
            </button>
          ))}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 scroll-thin">
            <div className="mx-auto max-w-[760px] space-y-[var(--density-message-gap)]">
              {!detail.messages.length && !events.length ? (
                <EmptyState
                  icon={<Sparkles className="h-5 w-5" />}
                  title={task.phase === 'todo' ? t('newTask.planFirst') : t('common.empty')}
                  hint={task.phase === 'todo' ? t('newTask.planFirstHint') : undefined}
                  action={
                    task.phase === 'todo' || task.phase === 'failed' ? (
                      <Button variant="primary" size="sm" onClick={() => setStartOpen(true)}>
                        {t('common.start')}
                      </Button>
                    ) : undefined
                  }
                />
              ) : null}

              {detail.messages.map((message) => {
                if (message.role === 'system') {
                  return <SystemMessage key={message.id} content={message.content} meta={message.meta} onOpenPlan={() => setPanelOpen(true)} />;
                }
                const isUser = message.role === 'user';
                return (
                  <div key={message.id} className="flex gap-2.5">
                    <Avatar
                      name={isUser ? 'You' : agent?.name}
                      emoji={isUser ? undefined : agent?.avatar}
                      color={isUser ? '#6EA8FE' : agent?.color}
                      size={22}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="mb-0.5 flex items-center gap-1.5 text-[10px] text-faint">
                        <span>{isUser ? t('chat.you') : agent?.name ?? 'Agent'}</span>
                        <span>·</span>
                        <span>{formatRelative(message.createdAt, language)}</span>
                      </div>
                      <div
                        className={cn(
                          'rounded-xl border px-3 py-2 text-[12.5px] leading-6',
                          isUser ? 'border-info/25 bg-info/[0.06] text-ink' : 'border-line bg-surface text-ink',
                        )}
                      >
                        {isUser ? <div className="whitespace-pre-wrap">{message.content}</div> : <Markdown content={message.content} />}
                      </div>
                    </div>
                  </div>
                );
              })}

              <LiveRun events={events} />
              <div ref={bottomRef} />
            </div>
          </div>

          <div className="shrink-0 border-t border-line px-3 py-2.5">
            {task.phase === 'confirm' ? (
              <div className="mb-1.5 text-[10.5px] text-waiting">{t('workspace.waitingOnYou')} · {t('task.confirmPlan')}</div>
            ) : null}
            {task.phase === 'review' ? (
              <div className="mb-1.5 text-[10.5px] text-review">{t('workspace.waitingOnYou')} · {t('task.markDone')}</div>
            ) : null}
            <div className="rounded-xl border border-line bg-surface px-3 py-2 focus-within:border-line-strong">
              <div className="flex items-end gap-2">
                <textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      send();
                    }
                  }}
                  rows={1}
                  placeholder={t('task.agentPlaceholder')}
                  className="block max-h-[140px] min-h-[24px] w-full resize-none bg-transparent text-[13px] leading-6 text-ink placeholder:text-faint focus:outline-none"
                />
                <Button variant="primary" size="icon" className="h-7 w-7" disabled={!draft.trim() || sendMessage.isPending} onClick={send} aria-label={t('workspace.send')}>
                  {sendMessage.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowUp className="h-3.5 w-3.5" />}
                </Button>
              </div>
            </div>
          </div>
        </div>

        {panelOpen ? <DocPanel task={task} detail={detail} onClose={() => setPanelOpen(false)} onSendFeedback={(text) => sendMessage.mutate({ id: task.id, text })} /> : null}
      </div>

      <RunTerminal
        open={terminalOpen}
        onClose={() => setTerminalOpen(false)}
        events={terminalEvents}
        run={displayRun}
        task={task}
        shellCwd={shellCwd}
      />

      {doneOpen ? <DoneDialog task={task} open={doneOpen} onOpenChange={setDoneOpen} onDone={(merge) => doneTask.mutate({ id: task.id, merge }, { onSuccess: () => setDoneOpen(false) })} /> : null}
      <StartDialog task={task} open={startOpen} onOpenChange={setStartOpen} />
      <RaceDialog task={task} open={raceOpen} onOpenChange={setRaceOpen} />
      <CheckpointDialog task={task} open={checkpointOpen} onOpenChange={setCheckpointOpen} />
      <TaskBrowser
        task={task}
        open={browserOpen}
        onClose={() => setBrowserOpen(false)}
        onSend={(text) => sendMessage.mutate({ id: task.id, text })}
      />
    </div>
  );
}

function MetaChip({ run }: { run: Run }) {
  const language = useAppStore((state) => state.language);
  return (
    <span className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-[1px] text-[10px] text-muted">
      {run.kind} · {run.status} · {run.endedAt ? formatDuration(run.endedAt - run.startedAt, language) : '…'}
    </span>
  );
}

export type { TaskDetail, Artifact };

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const t = useT();
  return (
    <div className="flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/[0.06] px-3 py-2 text-[11.5px] text-danger">
      <XCircle className="h-3.5 w-3.5" />
      <span className="min-w-0 flex-1 truncate">{message}</span>
      {onRetry ? (
        <Button variant="ghost" size="xs" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      ) : null}
    </div>
  );
}

export { MetaChip };
