import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FolderGit2, Plus, Trash2 } from 'lucide-react';
import { useBootstrap, useDeleteProject, useTasks } from '../lib/hooks';
import { useT } from '../i18n';
import { Badge, Button, EmptyState } from '../components/ui';
import { ProjectDialog } from '../components/dialogs/ProjectDialog';
import { PHASE_META } from '../lib/format';
import { cn } from '../components/ui';
import { toast } from 'sonner';

export function ProjectsPage() {
  const t = useT();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { data } = useBootstrap();
  const { data: tasks } = useTasks();
  const [dialogOpen, setDialogOpen] = useState(false);
  const deleteProject = useDeleteProject();

  useEffect(() => {
    if (params.get('new') === '1') setDialogOpen(true);
  }, [params]);

  const projects = data?.projects ?? [];
  const machines = data?.machines ?? [];

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <FolderGit2 className="h-4 w-4 text-brand" />
        <span className="text-[13px] font-medium text-ink">{t('nav.projects')}</span>
        <span className="text-[11px] text-faint">{projects.length}</span>
        <div className="ml-auto">
          <Button variant="primary" size="sm" onClick={() => setDialogOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            {t('project.new')}
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
        {!projects.length ? (
          <EmptyState
            icon={<FolderGit2 className="h-6 w-6" />}
            title={t('project.addTitle')}
            hint={t('project.addHint')}
            action={
              <Button variant="primary" size="sm" onClick={() => setDialogOpen(true)}>
                {t('project.new')}
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {projects.map((project) => {
              const own = (tasks ?? []).filter((task) => task.projectId === project.id);
              const active = own.filter((task) => !['done', 'closed'].includes(task.phase));
              const machine = machines.find((item) => item.id === project.machineId);
              return (
                <div key={project.id} className="group relative">
                <button
                  type="button"
                  onClick={() => navigate(`/p/${project.id}`)}
                  className="flex w-full flex-col gap-2.5 rounded-xl border border-line bg-surface p-3.5 text-left transition-colors hover:border-line-strong"
                >
                  <div className="flex items-start gap-2.5">
                    <span className="text-[18px]">{project.icon}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-ink">{project.name}</div>
                      <div className="mt-0.5 truncate font-mono text-[10.5px] text-faint">{project.repoPath}</div>
                    </div>
                    <Badge tone="neutral">{project.baseBranch}</Badge>
                  </div>
                  <div className="flex items-center gap-2 text-[10.5px] text-faint">
                    <span className="rounded border border-line px-1.5 py-[1px]">{machine?.name ?? '—'}</span>
                    <span className="inline-flex items-center gap-1">{active.length} {t('common.all')}</span>
                    <span className="ml-auto inline-flex items-center gap-1">
                      {active.slice(0, 4).map((task) => (
                        <span key={task.id} className={cn('h-1.5 w-1.5 rounded-full', PHASE_META[task.phase].dot)} />
                      ))}
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  aria-label={t('common.delete')}
                  title={t('common.delete')}
                  className="absolute right-2 top-2 rounded-md p-1.5 text-faint opacity-60 transition-opacity hover:bg-raised hover:text-danger hover:opacity-100"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (!window.confirm(t('settings.deleteProjectConfirm'))) return;
                    deleteProject.mutate(project.id, {
                      onSuccess: () => toast.success(t('common.delete')),
                      onError: (error: Error) => {
                        if (error.message.includes('运行') && window.confirm(t('project.forceDelete'))) {
                          deleteProject.mutate({ id: project.id, force: true }, {
                            onSuccess: () => toast.success(t('common.delete')),
                            onError: (retryError: Error) => toast.error(retryError.message),
                          });
                          return;
                        }
                        toast.error(error.message);
                      },
                    });
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ProjectDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </div>
  );
}
