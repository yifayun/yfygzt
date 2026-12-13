import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, Pause, Pencil, Play, PlayCircle, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge, Button, Dialog, DialogContent, EmptyState, Field, Input, Select, Switch, Textarea } from '../components/ui';
import { useT } from '../i18n';
import { formatRelative } from '../lib/format';
import {
  useBootstrap,
  useCreateSchedule,
  useDeleteSchedule,
  useRunDueSchedules,
  useRunSchedule,
  useSchedules,
  useUpdateSchedule,
  type ScheduleItem,
} from '../lib/hooks';
import { useAppStore } from '../store/app';

type Cadence = 'interval' | 'daily';

export function SchedulesPage() {
  const t = useT();
  const navigate = useNavigate();
  const language = useAppStore((state) => state.language);
  const schedules = useSchedules();
  const bootstrap = useBootstrap();
  const create = useCreateSchedule();
  const update = useUpdateSchedule();
  const remove = useDeleteSchedule();
  const run = useRunSchedule();
  const runDue = useRunDueSchedules();

  const [query, setQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState('all');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ScheduleItem | null>(null);
  const [projectId, setProjectId] = useState('');
  const [title, setTitle] = useState('');
  const [spec, setSpec] = useState('');
  const [agentId, setAgentId] = useState('');
  const [mode, setMode] = useState<'plan' | 'run'>('plan');
  const [cadence, setCadence] = useState<Cadence>('interval');
  const [intervalMinutes, setIntervalMinutes] = useState('1440');
  const [dailyTime, setDailyTime] = useState('09:00');

  const projects = bootstrap.data?.projects ?? [];
  const agents = bootstrap.data?.agents ?? [];
  const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? id;

  useEffect(() => {
    if (!open) return;
    setProjectId(editing?.projectId ?? projects[0]?.id ?? '');
    setTitle(editing?.title ?? '');
    setSpec(editing?.spec ?? '');
    setAgentId(editing?.agentId ?? '');
    setMode(editing?.mode ?? 'plan');
    setCadence(editing?.dailyTime ? 'daily' : 'interval');
    setIntervalMinutes(String(editing?.intervalMinutes ?? 1440));
    setDailyTime(editing?.dailyTime ?? '09:00');
    // `projects` is intentionally not a dependency: it must only seed the
    // default project when the dialog opens, not reset the form mid-edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing]);

  const all = schedules.data?.schedules ?? [];
  const list = all.filter((schedule) => {
    if (projectFilter !== 'all' && schedule.projectId !== projectFilter) return false;
    if (!query.trim()) return true;
    return `${schedule.title} ${schedule.spec}`.toLowerCase().includes(query.trim().toLowerCase());
  });

  const intervalValue = Number(intervalMinutes);
  const intervalValid = Number.isFinite(intervalValue) && intervalValue >= 1;
  const validTitle = title.trim().length > 0;
  const validProject = projectId.length > 0;
  const validCadence = cadence === 'daily' ? /^([01]\d|2[0-3]):[0-5]\d$/.test(dailyTime) : intervalValid;
  const canSave = validTitle && validProject && validCadence && (create.isPending || update.isPending ? false : true);

  const close = () => {
    setOpen(false);
    setEditing(null);
  };

  const submit = () => {
    if (!canSave) return;
    const base = {
      projectId,
      title: title.trim(),
      spec,
      agentId: agentId || null,
      mode,
      intervalMinutes: cadence === 'daily' ? (editing?.intervalMinutes ?? 1440) : Math.round(intervalValue),
      dailyTime: cadence === 'daily' ? dailyTime : null,
    };
    const fail = (error: Error) => toast.error(error.message);
    if (editing) {
      update.mutate({ id: editing.id, patch: base }, { onSuccess: close, onError: fail });
    } else {
      create.mutate(base, { onSuccess: close, onError: fail });
    }
  };

  const runNow = (schedule: ScheduleItem) =>
    run.mutate(schedule.id, {
      onSuccess: (result) => {
        toast.success(t('schedules.created', { title: result.created.title }), {
          action: { label: t('schedules.openTask'), onClick: () => navigate(`/t/${result.created.taskId}`) },
        });
        navigate(`/t/${result.created.taskId}`);
      },
      onError: (error) => toast.error(error.message),
    });

  const runDueNow = () =>
    runDue.mutate(undefined, {
      onSuccess: (result) => {
        if (!result.created.length) {
          toast.info(t('schedules.noneDue'));
          return;
        }
        toast.success(t('schedules.ranDue', { count: result.created.length }));
      },
      onError: (error) => toast.error(error.message),
    });

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 flex-col justify-center border-b border-line px-5">
        <span className="text-[14px] font-semibold tracking-tight text-ink">{t('schedules.title')}</span>
        <span className="text-[10.5px] text-faint">{t('schedules.subtitle')}</span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
        <div className="mx-auto max-w-[960px]">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('schedules.search')} className="h-7 max-w-[240px] text-[11.5px]" />
            <Select value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)} className="h-7 w-[150px] text-[11.5px]">
              <option value="all">{t('common.all')}</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </Select>
            <span className="text-[11px] text-faint">{t('schedules.count', { count: list.length })}</span>
            <Button variant="ghost" size="sm" className="ml-auto" disabled={runDue.isPending} onClick={runDueNow}>
              <PlayCircle className="h-3.5 w-3.5" />
              {t('schedules.runDue')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!projects.length}
              onClick={() => {
                setEditing(null);
                setOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              {t('schedules.new')}
            </Button>
          </div>

          {!projects.length ? (
            <EmptyState icon={<CalendarClock className="h-5 w-5" />} title={t('schedules.noProjects')} hint={t('schedules.noProjectsHint')} />
          ) : list.length ? (
            <div className="grid grid-cols-1 gap-2">
              {list.map((schedule) => (
                <div key={schedule.id} className="rounded-xl border border-line bg-surface p-3 shadow-[var(--shadow-card)]">
                  <div className="flex items-center gap-2">
                    <CalendarClock className={schedule.enabled ? 'h-3.5 w-3.5 text-brand' : 'h-3.5 w-3.5 text-faint'} />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">{schedule.title}</span>
                    <Badge tone={schedule.mode === 'run' ? 'brand' : 'info'}>{schedule.mode === 'run' ? t('schedules.modeRunShort') : t('schedules.modePlanShort')}</Badge>
                    <Badge tone={schedule.enabled ? 'success' : 'neutral'}>{schedule.enabled ? t('schedules.enabled') : t('schedules.paused')}</Badge>
                    <Switch
                      checked={schedule.enabled}
                      onCheckedChange={(enabled) => update.mutate({ id: schedule.id, patch: { enabled } })}
                    />
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-faint">
                    <span>{projectName(schedule.projectId)}</span>
                    <span className="text-line">·</span>
                    <span>{schedule.dailyTime ? t('schedules.daily', { time: schedule.dailyTime }) : t('schedules.everyMinutes', { count: schedule.intervalMinutes })}</span>
                    <span className="text-line">·</span>
                    <span>
                      {t('schedules.nextRunAt')} {formatRelative(schedule.nextRunAt, language)}
                    </span>
                    <span className="text-line">·</span>
                    {schedule.lastTaskId ? (
                      <button
                        type="button"
                        data-testid="schedule-last-run"
                        className="underline decoration-dotted underline-offset-2 hover:text-ink"
                        onClick={() => navigate(`/t/${schedule.lastTaskId}`)}
                      >
                        {t('schedules.lastRunAt')} {schedule.lastRunAt ? formatRelative(schedule.lastRunAt, language) : t('schedules.never')}
                      </button>
                    ) : (
                      <span>
                        {t('schedules.lastRunAt')} {schedule.lastRunAt ? formatRelative(schedule.lastRunAt, language) : t('schedules.never')}
                      </span>
                    )}
                  </div>

                  {schedule.spec ? <p className="mt-1.5 line-clamp-2 text-[11px] text-muted">{schedule.spec}</p> : null}

                  <div className="mt-2 flex items-center gap-1.5">
                    <Button variant="ghost" size="xs" disabled={run.isPending} onClick={() => runNow(schedule)}>
                      <Play className="mr-1 h-3 w-3" />
                      {t('schedules.run')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setEditing(schedule);
                        setOpen(true);
                      }}
                    >
                      <Pencil className="mr-1 h-3 w-3" />
                      {t('common.edit')}
                    </Button>
                    <Button variant="ghost" size="xs" onClick={() => update.mutate({ id: schedule.id, patch: { enabled: !schedule.enabled } })}>
                      {schedule.enabled ? <Pause className="mr-1 h-3 w-3" /> : <Play className="mr-1 h-3 w-3" />}
                      {schedule.enabled ? t('schedules.pause') : t('schedules.resume')}
                    </Button>
                    <button type="button" className="ml-auto text-faint hover:text-danger" onClick={() => remove.mutate(schedule.id)}>
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={<CalendarClock className="h-5 w-5" />} title={t('schedules.empty')} hint={t('schedules.emptyHint')} />
          )}
        </div>
      </div>

      <Dialog open={open} onOpenChange={(value) => (value ? setOpen(true) : close())}>
        <DialogContent
          title={editing ? t('schedules.edit') : t('schedules.new')}
          width="w-[640px]"
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={close}>
                {t('common.cancel')}
              </Button>
              <Button variant="primary" size="sm" disabled={!canSave || create.isPending || update.isPending} onClick={submit}>
                {t('common.save')}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {!editing ? (
                <Field label={t('schedules.project')}>
                  <Select value={projectId} onChange={(event) => setProjectId(event.target.value)} className="h-7 w-full text-[11.5px]">
                    {projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : (
                <Field label={t('schedules.project')}>
                  <Input value={projectName(editing.projectId)} disabled className="h-7 text-[12px]" />
                </Field>
              )}
              <Field label={t('schedules.agent')} hint={t('schedules.agentHint')}>
                <Select value={agentId} onChange={(event) => setAgentId(event.target.value)} className="h-7 w-full text-[11.5px]">
                  <option value="">{t('schedules.agentDefault')}</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            <Field label={t('schedules.titleField')}>
              <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t('schedules.titlePlaceholder')} className="h-7 text-[12px]" />
            </Field>

            <Field label={t('schedules.spec')} hint={t('schedules.specHint')}>
              <Textarea value={spec} onChange={(event) => setSpec(event.target.value)} placeholder={t('schedules.specPlaceholder')} className="min-h-[110px] text-[11.5px]" />
            </Field>

            <div className="grid grid-cols-3 gap-2">
              <Field label={t('schedules.mode')}>
                <Select value={mode} onChange={(event) => setMode(event.target.value as 'plan' | 'run')} className="h-7 w-full text-[11.5px]">
                  <option value="plan">{t('schedules.modePlan')}</option>
                  <option value="run">{t('schedules.modeRun')}</option>
                </Select>
              </Field>
              <Field label={t('schedules.cadence')}>
                <Select value={cadence} onChange={(event) => setCadence(event.target.value as Cadence)} className="h-7 w-full text-[11.5px]">
                  <option value="interval">{t('schedules.cadenceInterval')}</option>
                  <option value="daily">{t('schedules.cadenceDaily')}</option>
                </Select>
              </Field>
              {cadence === 'daily' ? (
                <Field label={t('schedules.dailyTime')} hint={t('schedules.dailyTimeHint')}>
                  <Input type="time" value={dailyTime} onChange={(event) => setDailyTime(event.target.value)} className="h-7 text-[12px]" />
                </Field>
              ) : (
                <Field label={t('schedules.intervalMinutes')} hint={t('schedules.intervalHint')}>
                  <Input type="number" min={1} value={intervalMinutes} onChange={(event) => setIntervalMinutes(event.target.value)} className="h-7 text-[12px]" />
                </Field>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
