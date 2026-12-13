import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { History, RotateCcw, Search } from 'lucide-react';
import { useBootstrap, useRecentRuns, useRetryTask, useTasks } from '../lib/hooks';
import { useAppStore } from '../store/app';
import { useT } from '../i18n';
import { Badge, Button, Dialog, DialogContent, EmptyState, Field, Input, Select, Spinner, cn } from '../components/ui';
import { formatRelative, formatTokens } from '../lib/format';
import { toast } from 'sonner';

const STATUSES = ['', 'running', 'done', 'failed', 'stopped'] as const;

export function RunsPage() {
  const t = useT();
  const navigate = useNavigate();
  const language = useAppStore((state) => state.language);
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const runs = useRecentRuns(status);
  const bootstrap = useBootstrap();
  const { data: tasks } = useTasks();
  const retry = useRetryTask();
  const [retryFor, setRetryFor] = useState<{ taskId: string; title: string } | null>(null);
  const [agentId, setAgentId] = useState('');
  const [machineId, setMachineId] = useState('');
  const [mode, setMode] = useState<'plan' | 'run'>('run');

  const list = (runs.data?.runs ?? []).filter((run) => {
    if (!query.trim()) return true;
    const value = `${run.taskTitle} ${run.projectName} ${run.runtime} ${run.model ?? ''}`.toLowerCase();
    return value.includes(query.trim().toLowerCase());
  });

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 flex-col justify-center border-b border-line px-5">
        <span className="text-[14px] font-semibold tracking-tight text-ink">{t('runs.title')}</span>
        <span className="text-[10.5px] text-faint">{t('runs.subtitle')}</span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
        <div className="mx-auto max-w-[1080px]">
          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-faint" />
              <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('runs.search')} className="h-7 w-[220px] pl-7 text-[11px]" />
            </div>
            <Select value={status} onChange={(event) => setStatus(event.target.value)} className="h-7 w-[130px] text-[11px]">
              {STATUSES.map((item) => (
                <option key={item || 'all'} value={item}>{item ? t(`runs.status.${item}` as never) : t('runs.all')}</option>
              ))}
            </Select>
            <span className="text-[11px] text-faint">{t('runs.count', { count: list.length })}</span>
          </div>

          {runs.isLoading ? (
            <div className="flex h-32 items-center justify-center"><Spinner /></div>
          ) : list.length ? (
            <div className="overflow-hidden rounded-xl border border-line bg-surface">
              {list.map((run) => {
                const task = (tasks ?? []).find((item) => item.id === run.taskId);
                return (
                  <div key={run.id} className={cn('flex flex-wrap items-center gap-2 border-b border-line/60 px-3 py-2 text-[11px] last:border-b-0', run.status === 'failed' && 'bg-danger/[0.03]')}>
                    <span className="font-mono text-[10px] text-faint">#{run.taskSeq}</span>
                    <button type="button" className="min-w-0 flex-1 truncate text-left text-ink hover:underline" onClick={() => navigate(`/t/${run.taskId}`)}>
                      {run.taskTitle}
                    </button>
                    <span className="text-faint">{run.projectName}</span>
                    <Badge tone={run.status === 'done' ? 'success' : run.status === 'failed' ? 'danger' : run.status === 'running' ? 'info' : 'neutral'}>{run.status}</Badge>
                    <span className="w-[100px] truncate text-faint">{run.runtime}</span>
                    <span className="w-[90px] text-right text-faint">{run.usage?.tokens ? formatTokens(run.usage.tokens) : '—'}</span>
                    <span className="w-[80px] text-right text-faint">{formatRelative(run.startedAt, language)}</span>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setRetryFor({ taskId: run.taskId, title: run.taskTitle });
                        setAgentId(task?.agentId ?? '');
                        setMachineId(task?.machineId ?? '');
                        setMode(run.kind === 'plan' ? 'plan' : 'run');
                      }}
                    >
                      <RotateCcw className="mr-1 h-3 w-3" />
                      {t('runs.retry')}
                    </Button>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState icon={<History className="h-5 w-5" />} title={t('runs.empty')} />
          )}
        </div>
      </div>

      <Dialog open={Boolean(retryFor)} onOpenChange={(value) => (value ? undefined : setRetryFor(null))}>
        <DialogContent
          title={`${t('runs.retry')} · ${retryFor?.title ?? ''}`}
          width="w-[460px]"
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setRetryFor(null)}>{t('common.cancel')}</Button>
              <Button
                variant="primary"
                size="sm"
                disabled={retry.isPending}
                onClick={() =>
                  retryFor &&
                  retry.mutate(
                    { id: retryFor.taskId, agentId: agentId || null, machineId: machineId || null, mode },
                    {
                      onSuccess: () => {
                        setRetryFor(null);
                        toast.success(t('runs.retried'));
                      },
                      onError: (error) => toast.error(error.message),
                    },
                  )
                }
              >
                {t('runs.retry')}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <Field label={t('runs.agent')}>
              <Select value={agentId} onChange={(event) => setAgentId(event.target.value)} className="h-7 text-[11.5px]">
                <option value="">{t('runs.keepCurrent')}</option>
                {(bootstrap.data?.agents ?? []).map((agent) => (
                  <option key={agent.id} value={agent.id}>{agent.name}</option>
                ))}
              </Select>
            </Field>
            <Field label={t('runs.machine')}>
              <Select value={machineId} onChange={(event) => setMachineId(event.target.value)} className="h-7 text-[11.5px]">
                <option value="">{t('runs.keepCurrent')}</option>
                {(bootstrap.data?.machines ?? []).map((machine) => (
                  <option key={machine.id} value={machine.id}>{machine.name}</option>
                ))}
              </Select>
            </Field>
            <Field label={t('runs.mode')}>
              <Select value={mode} onChange={(event) => setMode(event.target.value as 'plan' | 'run')} className="h-7 text-[11.5px]">
                <option value="plan">plan</option>
                <option value="run">run</option>
              </Select>
            </Field>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
