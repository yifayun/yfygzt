import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Clock, Cpu, FileText, GitBranch, Maximize2, Minimize2, SlidersHorizontal, UserRound } from 'lucide-react';
import type { Agent, Project, Task } from '../../../shared/types';
import { useBootstrap, useConfirmTask, useDoneTask, useStartTask, useTasks } from '../../lib/hooks';
import { useAppStore } from '../../store/app';
import { useT } from '../../i18n';
import { COLUMNS, PHASE_META, columnOf, formatRelative, isWaitingOnYou } from '../../lib/format';
import { startDialogTarget } from '../../lib/dialog-bus';
import { Avatar, Badge, Button, Checkbox, Dropdown, DropdownContent, DropdownItem, DropdownLabel, DropdownSeparator, DropdownTrigger, EmptyState, IconButton, Tip, cn } from '../ui';

function Ring({ counts }: { counts: { backlog: number; progress: number; confirm: number; done: number } }) {
  const total = counts.backlog + counts.progress + counts.confirm + counts.done || 1;
  const segments = [
    { value: counts.backlog, color: '#5D6675' },
    { value: counts.progress, color: '#34D3B4' },
    { value: counts.confirm, color: '#F5A524' },
    { value: counts.done, color: '#3DDC97' },
  ];
  const radius = 7;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <circle cx="9" cy="9" r={radius} fill="none" stroke="var(--line)" strokeWidth="2.4" />
      {segments.map((segment, index) => {
        const length = Math.max(0, (segment.value / total) * (circumference - 3));
        const dash = `${length} ${circumference - length}`;
        const rotation = -90 + (offset / circumference) * 360;
        offset += length + 0.75;
        return (
          <circle
            key={index}
            cx="9"
            cy="9"
            r={radius}
            fill="none"
            stroke={segment.color}
            strokeWidth="2.4"
            strokeDasharray={dash}
            strokeDashoffset={0}
            transform={`rotate(${rotation} 9 9)`}
            strokeLinecap="round"
            opacity={segment.value ? 1 : 0.25}
          />
        );
      })}
    </svg>
  );
}

function TaskCard({
  task,
  agent,
  project,
  showProjectIcon,
  onOpen,
  onDragStart,
}: {
  task: Task;
  agent?: Agent;
  project?: Project;
  showProjectIcon: boolean;
  onOpen: () => void;
  onDragStart: (event: React.DragEvent) => void;
}) {
  const t = useT();
  const language = useAppStore((state) => state.language);
  const meta = PHASE_META[task.phase];
  const startTask = useStartTask();
  const confirmTask = useConfirmTask();
  const doneTask = useDoneTask();
  const waiting = isWaitingOnYou(task.phase);
  const failed = task.phase === 'failed';

  const openMenu = (
    <Dropdown>
      <DropdownTrigger asChild>
        <button
          type="button"
          className="absolute right-1.5 top-1.5 hidden rounded p-1 text-faint hover:bg-raised hover:text-ink group-hover:block"
          onClick={(event) => event.stopPropagation()}
          aria-label={t('common.more')}
        >
          ⋯
        </button>
      </DropdownTrigger>
      <DropdownContent>
        {task.phase === 'todo' ? (
          <DropdownItem onSelect={() => startDialogTarget.getState().open(task)}>{t('task.run')}…</DropdownItem>
        ) : null}
        {task.phase === 'confirm' ? (
          <DropdownItem onSelect={() => confirmTask.mutate(task.id)}>{t('task.confirmPlan')}</DropdownItem>
        ) : null}
        {task.phase === 'review' ? (
          <>
            <DropdownItem onSelect={() => doneTask.mutate({ id: task.id, merge: true })}>{t('task.markDone')}</DropdownItem>
            <DropdownItem onSelect={() => doneTask.mutate({ id: task.id, merge: false })}>{t('task.doneWithoutMerge')}</DropdownItem>
          </>
        ) : null}
        {task.phase === 'failed' ? (
          <DropdownItem
            onSelect={() => {
              void import('../../lib/api').then(({ api }) => api.post(`/api/tasks/${task.id}/retry`, {}));
            }}
          >
            {t('task.retry')}
          </DropdownItem>
        ) : null}
        {task.phase === 'planning' || task.phase === 'building' || task.phase === 'queued' ? (
          <DropdownItem onSelect={() => startTask.reset()}>{t('task.stop')}</DropdownItem>
        ) : null}
        <DropdownSeparator />
        <DropdownItem onSelect={onOpen}>{t('common.open')}</DropdownItem>
      </DropdownContent>
    </Dropdown>
  );

  return (
    <div
      draggable
      onDragStart={onDragStart}
      onClick={onOpen}
      className={cn(
        'group relative cursor-pointer rounded-xl border bg-surface p-[var(--density-card-pad)] pr-2 shadow-[var(--shadow-card)] transition-all duration-150 hover:-translate-y-[1px] hover:border-line-strong hover:shadow-[var(--shadow-pop)]',
        waiting ? 'border-waiting/35' : 'border-line',
        failed && 'border-danger/30',
      )}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-[12.5px] font-medium leading-[1.45] text-ink">{task.title}</div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {task.tags.slice(0, 3).map((tag) => (
              <span
                key={tag.id}
                className="rounded px-1.5 py-[1px] text-[9.5px]"
                style={{ background: `${tag.color}18`, color: tag.color }}
              >
                {tag.name}
              </span>
            ))}
          </div>
        </div>
        <span className="shrink-0 font-mono text-[10px] text-faint">#{task.seq}</span>
      </div>

      <div className="mt-2 flex items-center gap-1.5 text-[10px] text-faint">
        <Avatar name={agent?.name} emoji={agent?.avatar} color={agent?.color} size={16} />
        <span className="truncate">{agent?.name ?? '未指派'}</span>
        <span className="text-faint/60">·</span>
        <span className="shrink-0 inline-flex items-center gap-0.5">
          <Clock className="h-2.5 w-2.5" />
          {formatRelative(task.updatedAt, language)}
        </span>
        <span className="ml-auto flex items-center gap-1">
          {project && showProjectIcon ? <span title={project.name}>{project.icon}</span> : null}
          {task.phase === 'confirm' ? <FileText className="h-3 w-3 text-waiting/80" /> : null}
          {task.phase === 'review' ? <GitBranch className="h-3 w-3 text-review/80" /> : null}
          {task.machineId ? <Cpu className="h-3 w-3 text-faint/70" /> : null}
          {waiting ? (
            <Tip label={t('workspace.waitingOnYou')} side="top">
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-waiting/15 text-waiting">
                <UserRound className="h-2.5 w-2.5" />
              </span>
            </Tip>
          ) : null}
        </span>
      </div>
      {openMenu}
    </div>
  );
}

export function Board({ onToggleBoard }: { onToggleBoard: () => void }) {
  const t = useT();
  const language = useAppStore((state) => state.language);
  const { boardVisible, filters, setFilters, clearFilters } = useAppStore();
  const { data: tasks } = useTasks();
  const { data } = useBootstrap();
  const navigate = useNavigate();
  const startTask = useStartTask();
  const confirmTask = useConfirmTask();
  const doneTask = useDoneTask();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const agents = data?.agents ?? [];
  const projects = data?.projects ?? [];
  const all = tasks ?? [];

  const filtered = useMemo(
    () =>
      all.filter((task) => {
        if (task.parentId) return false;
        if (filters.waitingOnly && !isWaitingOnYou(task.phase)) return false;
        if (filters.agentId && task.agentId !== filters.agentId) return false;
        if (filters.projectId && task.projectId !== filters.projectId) return false;
        return true;
      }),
    [all, filters],
  );

  const columns = useMemo(() => {
    const grouped: Record<string, Task[]> = { backlog: [], progress: [], confirm: [], done: [] };
    for (const task of filtered) {
      if (task.phase === 'closed') continue;
      grouped[columnOf(task.phase)]!.push(task);
    }
    for (const key of Object.keys(grouped)) {
      grouped[key]!.sort((a, b) => {
        const rank = (task: Task) => (isWaitingOnYou(task.phase) ? 0 : task.phase === 'failed' ? 1 : 2);
        const diff = rank(a) - rank(b);
        return diff !== 0 ? diff : b.updatedAt - a.updatedAt;
      });
    }
    return grouped;
  }, [filtered]);

  const waiting = all.filter((task) => isWaitingOnYou(task.phase)).length;
  const running = all.filter((task) => ['queued', 'planning', 'building'].includes(task.phase)).length;
  const failed = all.filter((task) => task.phase === 'failed').length;

  const onDrop = (columnId: string, task: Task) => {
    setDropTarget(null);
    if (columnId === 'progress') {
      if (task.phase === 'todo' || task.phase === 'failed' || task.phase === 'closed' || task.phase === 'done') {
        startDialogTarget.getState().open(task);
      }
      return;
    }
    if (columnId === 'done') {
      if (task.phase === 'review') doneTask.mutate({ id: task.id, merge: true });
      else if (task.phase === 'confirm') confirmTask.mutate(task.id);
      else if (task.phase === 'todo') startTask.mutate({ id: task.id, mode: 'plan' });
      return;
    }
    if (columnId === 'confirm') {
      if (task.phase === 'confirm') confirmTask.mutate(task.id);
    }
  };

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-canvas">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <Ring counts={{ backlog: columns.backlog!.length, progress: columns.progress!.length, confirm: columns.confirm!.length, done: columns.done!.length }} />
        <span className="text-[12.5px] font-medium text-ink">{t('workspace.board')}</span>
        <span className="text-[11px] text-faint">{filtered.length}</span>
        {waiting ? (
          <button
            type="button"
            onClick={() => setFilters({ waitingOnly: !filters.waitingOnly })}
            className={cn(
              'ml-1 inline-flex items-center gap-1 rounded-full border px-2 py-[1px] text-[10.5px]',
              filters.waitingOnly ? 'border-waiting/40 bg-waiting/15 text-waiting' : 'border-line text-waiting/90 hover:bg-waiting/10',
            )}
          >
            <UserRound className="h-2.5 w-2.5" />
            {waiting}
          </button>
        ) : null}
        {running ? <Badge tone="brand">{running} {t('workspace.runningNow')}</Badge> : null}
        {failed ? <Badge tone="danger">{failed} {t('workspace.failed')}</Badge> : null}

        <div className="ml-auto flex items-center gap-1">
          <Dropdown>
            <DropdownTrigger asChild>
              <IconButton aria-label={t('workspace.filters')} title={t('workspace.filters')}>
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </IconButton>
            </DropdownTrigger>
            <DropdownContent align="end">
              <DropdownLabel>{t('workspace.filters')}</DropdownLabel>
              <div className="px-2 py-1.5">
                <Checkbox checked={filters.waitingOnly} onChange={(value) => setFilters({ waitingOnly: value })} label={t('workspace.onlyWaiting')} />
              </div>
              <DropdownSeparator />
              <DropdownLabel>{t('workspace.filterAgent')}</DropdownLabel>
              {agents.map((agent) => (
                <DropdownItem
                  key={agent.id}
                  onSelect={() => setFilters({ agentId: filters.agentId === agent.id ? null : agent.id })}
                >
                  <Avatar name={agent.name} emoji={agent.avatar} color={agent.color} size={16} />
                  {agent.name}
                  {filters.agentId === agent.id ? <span className="ml-auto text-brand">✓</span> : null}
                </DropdownItem>
              ))}
              <DropdownSeparator />
              <DropdownLabel>{t('workspace.filterProject')}</DropdownLabel>
              {projects.map((project) => (
                <DropdownItem
                  key={project.id}
                  onSelect={() => setFilters({ projectId: filters.projectId === project.id ? null : project.id })}
                >
                  <span>{project.icon}</span>
                  {project.name}
                  {filters.projectId === project.id ? <span className="ml-auto text-brand">✓</span> : null}
                </DropdownItem>
              ))}
              <DropdownSeparator />
              <DropdownItem onSelect={clearFilters}>{t('workspace.clearFilters')}</DropdownItem>
            </DropdownContent>
          </Dropdown>
          <IconButton onClick={onToggleBoard} title={boardVisible ? t('workspace.foldBoard') : t('workspace.unfoldBoard')}>
            {boardVisible ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </IconButton>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 gap-2 overflow-x-auto p-2 scroll-thin">
        {COLUMNS.map((column) => {
          const items = columns[column.id] ?? [];
          const isCollapsed = collapsed[column.id] && column.id !== 'progress';
          if (isCollapsed) {
            return (
              <button
                key={column.id}
                type="button"
                onClick={() => setCollapsed((state) => ({ ...state, [column.id]: false }))}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  const id = event.dataTransfer.getData('text/task-id');
                  const task = all.find((item) => item.id === id);
                  if (task) onDrop(column.id, task);
                }}
                className="flex w-10 shrink-0 flex-col items-center gap-2 rounded-xl border border-line bg-raised/40 py-3 text-faint hover:text-muted"
              >
                <span className={cn('h-1.5 w-1.5 rounded-full', PHASE_META[column.id === 'backlog' ? 'todo' : column.id === 'confirm' ? 'confirm' : 'done'].dot)} />
                <span className="text-[10.5px]">{items.length}</span>
                <span className="mt-1 [writing-mode:vertical-rl] text-[11px] tracking-wide">{t(column.titleKey)}</span>
                <ChevronRight className="mt-auto h-3 w-3" />
              </button>
            );
          }
          return (
            <div
              key={column.id}
              onDragOver={(event) => {
                event.preventDefault();
                setDropTarget(column.id);
              }}
              onDragLeave={() => setDropTarget((current) => (current === column.id ? null : current))}
              onDrop={(event) => {
                const id = event.dataTransfer.getData('text/task-id');
                const task = all.find((item) => item.id === id);
                if (task) onDrop(column.id, task);
              }}
              className={cn(
                'flex min-w-[260px] flex-1 basis-0 flex-col rounded-2xl border bg-raised/30 transition-colors',
                dropTarget === column.id ? 'border-brand/40 bg-brand/[0.04]' : 'border-line/70',
              )}
            >
              <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line/60 px-3">
                <span className={cn('h-1.5 w-1.5 rounded-full', PHASE_META[column.id === 'backlog' ? 'todo' : column.id === 'confirm' ? 'confirm' : column.id === 'progress' ? 'building' : 'done'].dot)} />
                <span className="text-[12px] font-medium text-ink">{t(column.titleKey)}</span>
                <span className="text-[10.5px] text-faint">{items.length}</span>
                {column.id === 'done' ? <span className="ml-auto text-[9.5px] text-faint">{t('workspace.last7days')}</span> : null}
                {column.id !== 'progress' ? (
                  <button
                    type="button"
                    className={cn('ml-auto rounded p-0.5 text-faint hover:bg-raised hover:text-muted', column.id === 'done' && 'ml-1')}
                    onClick={() => setCollapsed((state) => ({ ...state, [column.id]: !state[column.id] }))}
                    title={t('nav.collapse')}
                  >
                    <ChevronLeft className="h-3 w-3" />
                  </button>
                ) : null}
              </div>
              <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-[var(--density-card-gap)] overflow-y-auto p-[var(--density-card-gap)] scroll-thin">
                {items.map((task) => (
                  <TaskCard
                    key={task.id}
                    task={task}
                    agent={agents.find((agent) => agent.id === task.agentId)}
                    project={projects.find((project) => project.id === task.projectId)}
                    showProjectIcon={projects.length > 1}
                    onOpen={() => navigate(`/t/${task.id}`)}
                    onDragStart={(event) => {
                      event.dataTransfer.setData('text/task-id', task.id);
                      event.dataTransfer.effectAllowed = 'move';
                    }}
                  />
                ))}
                {!items.length ? (
                  <EmptyState title={t(column.emptyKey)} />
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
