import { useEffect, useState } from 'react';
import { Check, Swords } from 'lucide-react';
import type { Task } from '../../../shared/types';
import { useBootstrap, useStartRace } from '../../lib/hooks';
import { useT } from '../../i18n';
import { toast } from 'sonner';
import { Avatar, Button, Dialog, DialogContent, Field, Select, Spinner, cn } from '../ui';

/** Start the same task with 2-3 agents in parallel, then pick the winner. */
export function RaceDialog({ open, task, onOpenChange }: { open: boolean; task: Task; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const { data } = useBootstrap();
  const agents = data?.agents ?? [];
  const [selected, setSelected] = useState<string[]>([]);
  const [mode, setMode] = useState<'plan' | 'run'>('plan');
  const start = useStartRace();

  useEffect(() => {
    if (!open) return;
    setMode('plan');
    const preferred = agents.filter((agent) => agent.id !== task.agentId).slice(0, 2);
    const initial = [task.agentId, ...preferred.map((agent) => agent.id)].filter(Boolean) as string[];
    setSelected([...new Set(initial)].slice(0, 3));
  }, [open, task.agentId, agents]);

  const toggle = (id: string) => {
    setSelected((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (current.length >= 3) return current;
      return [...current, id];
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('task.raceTitle')}
        description={t('task.raceHint')}
        width="w-[560px]"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={selected.length < 2 || start.isPending}
              onClick={() =>
                start.mutate(
                  { id: task.id, agentIds: selected, mode },
                  {
                    onSuccess: (result) => {
                      onOpenChange(false);
                      if (result.errors?.length) toast.warning(result.errors.join('；'));
                      else toast.success(t('task.raceStarted', { count: selected.length }));
                    },
                    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                  },
                )
              }
            >
              {start.isPending ? <Spinner size={12} /> : <Swords className="h-3.5 w-3.5" />}
              {t('task.startRace')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label={t('task.raceAgents')} hint={t('task.racePickHint')}>
            <div className="grid gap-1.5">
              {agents.map((agent) => {
                const active = selected.includes(agent.id);
                const disabled = !active && selected.length >= 3;
                return (
                  <button
                    key={agent.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => toggle(agent.id)}
                    className={cn(
                      'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors',
                      active ? 'border-brand/50 bg-brand/[0.08]' : 'border-line bg-canvas hover:bg-raised/60',
                      disabled && 'opacity-40',
                    )}
                  >
                    <Avatar name={agent.name} emoji={agent.avatar} color={agent.color} size={22} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12px] font-medium text-ink">{agent.name}</span>
                      <span className="block truncate text-[10.5px] text-faint">{agent.role}</span>
                    </span>
                    <span className="text-[10px] text-faint">{agent.runtime}</span>
                    {active ? <Check className="h-3.5 w-3.5 text-brand" /> : null}
                  </button>
                );
              })}
            </div>
          </Field>

          <Field label={t('task.raceMode')}>
            <Select value={mode} onChange={(event) => setMode(event.target.value as 'plan' | 'run')}>
              <option value="plan">{t('task.racePlan')}</option>
              <option value="run">{t('task.raceRun')}</option>
            </Select>
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  );
}
