import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Sparkles, Users } from 'lucide-react';
import type { Agent } from '../../shared/types';
import { useBootstrap, useTasks } from '../lib/hooks';
import { useT } from '../i18n';
import { Avatar, Badge, Button } from '../components/ui';
import { AgentDialog } from '../components/dialogs/AgentDialog';
import { runtimeLabel } from '../lib/labels';
import { PHASE_META } from '../lib/format';
import { cn } from '../components/ui';

export function TeamPage() {
  const t = useT();
  const navigate = useNavigate();
  const { data } = useBootstrap();
  const { data: tasks } = useTasks();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Agent | null>(null);

  const agents = data?.agents ?? [];
  const activeTasks = (tasks ?? []).filter((task) => !['done', 'closed'].includes(task.phase));

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <Users className="h-4 w-4 text-brand" />
        <span className="text-[13px] font-medium text-ink">{t('team.title')}</span>
        <span className="text-[11px] text-faint">{agents.length}</span>
        <div className="ml-auto">
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            {t('team.createAgent')}
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {agents.map((agent) => {
            const running = activeTasks.filter((task) => task.agentId === agent.id);
            return (
              <button
                key={agent.id}
                type="button"
                onClick={() => navigate(`/agents/${agent.id}`)}
                className="group flex flex-col gap-3 rounded-xl border border-line bg-surface p-3.5 text-left transition-colors hover:border-line-strong"
              >
                <div className="flex items-start gap-3">
                  <Avatar name={agent.name} emoji={agent.avatar} color={agent.color} size={34} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium text-ink">{agent.name}</span>
                      {agent.name === '总管' ? <Badge tone="review">chief</Badge> : null}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-faint">{runtimeLabel(agent.runtime)}</div>
                  </div>
                  <Sparkles className="h-3.5 w-3.5 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
                <p className="line-clamp-2 min-h-[32px] text-[11.5px] leading-4 text-muted">{agent.role || '—'}</p>
                <div className="flex items-center gap-2 border-t border-line/70 pt-2 text-[10.5px] text-faint">
                  <span className="inline-flex items-center gap-1">
                    <span className={cn('h-1.5 w-1.5 rounded-full', running.length ? 'bg-brand' : 'bg-line-strong')} />
                    {running.length ? `${running.length} ${t('team.inProgress')}` : t('team.noTasks')}
                  </span>
                  <span className="ml-auto inline-flex items-center gap-1">
                    {running.slice(0, 1).map((task) => (
                      <span key={task.id} className={cn('h-1.5 w-1.5 rounded-full', PHASE_META[task.phase].dot)} />
                    ))}
                    {agent.thinking}
                  </span>
                </div>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
            className="flex min-h-[148px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line text-[12px] text-faint transition-colors hover:border-brand/40 hover:text-brand"
          >
            <Plus className="h-5 w-5" />
            {t('team.createAgent')}
          </button>
        </div>
      </div>

      <AgentDialog open={dialogOpen} agent={editing} onOpenChange={setDialogOpen} />
    </div>
  );
}
