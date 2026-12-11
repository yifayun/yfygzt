import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Cpu, RefreshCw, Sparkles, User } from 'lucide-react';
import type { Route, Task } from '../../../shared/types';
import type { RouteReasonCode } from '../../../shared/router';
import { useBootstrap, useRoutePreview, useStartTask } from '../../lib/hooks';
import { useAppStore } from '../../store/app';
import { useT } from '../../i18n';
import { reasonText, runtimeLabel, signalLabel } from '../../lib/labels';
import { Avatar, Badge, Button, Dialog, DialogContent, Field, Select, Spinner, cn } from '../ui';
import { toast } from 'sonner';

import { orderRuntimes, presetById, runtimeName } from '../../../shared/runtimes';

interface RuntimeOption {
  value: string;
  executor: 'mock' | 'cli' | 'api';
  runtime: string;
  label: string;
  experimental?: boolean;
}

function runtimeOptions(detected: Record<string, string>, verified: string[], providerCount: number): RuntimeOption[] {
  const options: RuntimeOption[] = [
    { value: 'mock', executor: 'mock', runtime: 'mock', label: runtimeName('mock') },
  ];
  for (const id of orderRuntimes(Object.keys(detected))) {
    const preset = presetById(id);
    options.push({
      value: id,
      executor: 'cli',
      runtime: id,
      label: `${runtimeName(id)}${verified.includes(id) ? '' : '（未验证）'}`,
      experimental: preset?.experimental,
    });
  }
  if (providerCount > 0) options.push({ value: 'api:openai', executor: 'api', runtime: 'api:openai', label: runtimeName('api:openai') });
  return options;
}

export function StartDialog({
  task,
  open,
  onOpenChange,
}: {
  task: Task | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const language = useAppStore((state) => state.language);
  const { data } = useBootstrap();
  const routePreview = useRoutePreview();
  const start = useStartTask();
  const [route, setRoute] = useState<Route | null>(null);
  const [agentId, setAgentId] = useState<string | null>(null);
  const overrodeRef = useRef(false);
  const [machineId, setMachineId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !task) return;
    setAgentId(task.agentId);
    setMachineId(task.machineId);
    setRoute(task.route ?? null);
    overrodeRef.current = task.route?.decidedBy === 'user';
    routePreview.mutate(
      { id: task.id, machineId: task.machineId, agentId: task.agentId },
      {
        onSuccess: (preview) => {
          if (!overrodeRef.current) setRoute(preview);
        },
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id]);

  const agents = data?.agents ?? [];
  const machines = data?.machines ?? [];
  const project = data?.projects.find((item) => item.id === task?.projectId) ?? null;
  const activeMachine = machines.find((machine) => machine.id === (machineId ?? task?.machineId)) ?? machines[0] ?? null;
  const RUNTIMES = runtimeOptions(
    activeMachine?.capabilities.runtimes ?? {},
    activeMachine?.capabilities.verifiedRuntimes ?? [],
    (data?.providers ?? []).filter((provider) => provider.hasKey).length,
  );
  const current = route ?? task?.route ?? null;
  const chosenRuntime = useMemo(() => RUNTIMES.find((item) => item.value === current?.runtime) ?? RUNTIMES[0]!, [current?.runtime]);

  const previewRoute = (nextMachineId: string | null, nextAgentId: string | null, toastOnDone = false) => {
    if (!task) return;
    routePreview.mutate(
      { id: task.id, machineId: nextMachineId, agentId: nextAgentId },
      {
        onSuccess: (preview) => {
          setRoute(preview);
          overrodeRef.current = false;
          if (toastOnDone) {
            toast.message(t('newTask.routeRecalc'), {
              description: reasonText(preview.reasonCode as RouteReasonCode, language),
            });
          }
        },
      },
    );
  };

  const recompute = () => previewRoute(machineId, agentId, true);

  const overrideRuntime = (value: string) => {
    overrodeRef.current = true;
    const picked = RUNTIMES.find((item) => item.value === value);
    if (!picked) return;
    setRoute((previous) => {
      const base = previous ?? task?.route ?? null;
      if (!base) return previous;
      return {
        ...base,
        runtime: picked.runtime,
        executor: picked.executor,
        model: picked.executor === 'mock' ? null : base.model,
        decidedBy: 'user',
        reasonCode: 'user-override',
        reason: reasonText('user-override', language),
      } as Route;
    });
  };

  const launch = (mode: 'plan' | 'run') => {
    if (!task) return;
    start.mutate(
      { id: task.id, mode, route, agentId, machineId },
      {
        onSuccess: () => {
          onOpenChange(false);
          navigate(`/t/${task.id}`);
        },
        onError: (error: Error) => toast.error(error.message),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('newTask.startTask')}
        description={task ? `#${task.seq} ${task.title}` : undefined}
        width="w-[640px]"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <div className="text-[11px] text-faint">{t('newTask.routeHint')}</div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => launch('run')} disabled={start.isPending}>
                {t('newTask.runNow')}
              </Button>
              <Button variant="primary" size="sm" onClick={() => launch('plan')} disabled={start.isPending}>
                {start.isPending ? <Spinner size={12} /> : <ArrowRight className="h-3.5 w-3.5" />}
                {t('newTask.planFirst')}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {project?.cliPlacement === 'local' ? (
            <div className="rounded-lg border border-brand/30 bg-brand/[0.06] px-3 py-2 text-[11px] leading-5 text-muted">
              {t('newTask.localCliNote')}
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('newTask.agent')}>
              <Select
                value={agentId ?? ''}
                onChange={(event) => {
                  const next = event.target.value || null;
                  setAgentId(next);
                  if (!overrodeRef.current) previewRoute(machineId, next);
                }}
              >
                <option value="">{t('newTask.autoMachine')}</option>
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name} · {runtimeLabel(agent.runtime)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('newTask.machine')}>
              <Select
                value={machineId ?? ''}
                onChange={(event) => {
                  const next = event.target.value || null;
                  setMachineId(next);
                  if (!overrodeRef.current) previewRoute(next, agentId);
                }}
              >
                <option value="">{t('newTask.autoMachine')}</option>
                {machines.map((machine) => (
                  <option key={machine.id} value={machine.id}>
                    {machine.name}
                    {machine.kind === 'ssh' ? ' · SSH' : ''}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="rounded-xl border border-line bg-raised/40 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-brand" />
                <span className="text-[12px] font-medium text-ink">{t('newTask.routeTitle')}</span>
                {current ? (
                  <Badge tone={current.tier === 'heavy' ? 'danger' : current.tier === 'standard' ? 'review' : 'success'}>
                    {t(`newTask.tier_${current.tier}`)}
                  </Badge>
                ) : null}
                {routePreview.isPending ? <Spinner size={11} className="text-muted" /> : null}
              </div>
              <div className="flex items-center gap-1.5">
                <Button variant="ghost" size="xs" onClick={recompute} disabled={routePreview.isPending}>
                  <RefreshCw className="h-3 w-3" />
                  {t('newTask.routeRecalc')}
                </Button>
              </div>
            </div>

            {current ? (
              <>
                <div className="mt-2 flex items-center gap-2 text-[12px] text-muted">
                  <Cpu className="h-3.5 w-3.5 text-muted" />
                  <span className="text-ink">{runtimeLabel(current.runtime)}</span>
                  <span className="text-faint">·</span>
                  <span>{t(`newTask.thinking_${current.thinking}`)}</span>
                  {current.model ? (
                    <>
                      <span className="text-faint">·</span>
                      <span className="font-mono text-[11px]">{current.model}</span>
                    </>
                  ) : null}
                  <span className="ml-auto text-[11px] text-faint">
                    {t('task.routeScore')} {current.score}
                  </span>
                </div>
                <p className="mt-1.5 text-[11.5px] leading-5 text-muted">
                  {reasonText(current.reasonCode as RouteReasonCode, language) || current.reason}
                </p>
                <div className="mt-2.5 grid grid-cols-3 gap-2">
                  {(current.signals ?? []).slice(0, 6).map((signal) => (
                    <div key={signal.key} className="rounded-lg border border-line/70 bg-canvas/60 px-2 py-1.5">
                      <div className="flex items-center justify-between text-[10px] text-faint">
                        <span>{signalLabel(signal.key, language)}</span>
                        <span>{signal.value}</span>
                      </div>
                      <div className="mt-1 h-1 overflow-hidden rounded-full bg-line">
                        <div
                          className={cn('h-full rounded-full', signal.value > 66 ? 'bg-waiting' : signal.value > 33 ? 'bg-review' : 'bg-brand')}
                          style={{ width: `${Math.max(6, signal.value)}%` }}
                        />
                      </div>
                      <div className="mt-1 truncate text-[9.5px] text-faint" title={signal.hint}>
                        {signal.hint}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="py-3 text-center text-[11.5px] text-faint">{t('common.loading')}</div>
            )}

            <div className="mt-3 flex items-center gap-2 border-t border-line/60 pt-2.5">
              <span className="text-[11px] text-faint">{t('task.routeOverride')}</span>
              <Select className="h-7 w-[170px] text-[11.5px]" value={chosenRuntime.value} onChange={(event) => overrideRuntime(event.target.value)}>
                {RUNTIMES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </Select>
              {current?.decidedBy === 'user' ? <Badge tone="brand">manual</Badge> : null}
            </div>
          </div>

          <div className="rounded-xl border border-line px-3.5 py-3 text-[11.5px] leading-5 text-muted">
            <div className="flex items-center gap-2 text-ink">
              <User className="h-3.5 w-3.5" />
              <span className="font-medium">{task?.agentId ? agents.find((agent) => agent.id === task.agentId)?.name : t('newTask.autoMachine')}</span>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <Avatar name={agents.find((agent) => agent.id === agentId)?.name ?? '?'} emoji={agents.find((agent) => agent.id === agentId)?.avatar} color={agents.find((agent) => agent.id === agentId)?.color} size={18} />
              <span>{agents.find((agent) => agent.id === agentId)?.role ?? 'Chief 会自动挑选最合适的成员'}</span>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
