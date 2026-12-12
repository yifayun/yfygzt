import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Hash, Plus, Sparkles } from 'lucide-react';
import type { Task } from '../../../shared/types';
import { useBootstrap, useCreateTask, usePluginTemplates, useProjectRepos, useTasks } from '../../lib/hooks';
import { useAppStore } from '../../store/app';
import { useT } from '../../i18n';
import { startDialogTarget } from '../../lib/dialog-bus';
import { Badge, Button, Dialog, DialogContent, Field, Input, Select, Textarea, cn } from '../ui';
import { toast } from 'sonner';

export function NewTaskDialog() {
  const t = useT();
  const navigate = useNavigate();
  const { composeOpen, composeProjectId, closeCompose } = useAppStore();
  const bootstrap = useBootstrap();
  const tasks = useTasks();
  const createTask = useCreateTask();
  const [projectId, setProjectId] = useState('');
  const [title, setTitle] = useState('');
  const [spec, setSpec] = useState('');
  const [agentId, setAgentId] = useState('');
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [repoId, setRepoId] = useState('');
  const [crossRepo, setCrossRepo] = useState(false);
  const [templateId, setTemplateId] = useState('');
  const templates = usePluginTemplates();
  const repos = useProjectRepos(projectId || null);

  const projects = bootstrap.data?.projects ?? [];
  const agents = bootstrap.data?.agents ?? [];

  useEffect(() => {
    if (!composeOpen) return;
    setTitle('');
    setSpec('');
    setTagIds([]);
    setAgentId('');
    setProjectId(composeProjectId ?? projects[0]?.id ?? '');
    setRepoId('');
  }, [composeOpen, composeProjectId, projects]);

  useEffect(() => {
    const list = repos.data?.repos ?? [];
    if (!list.length) return;
    if (!repoId || !list.some((item) => item.id === repoId)) {
      setRepoId((list.find((item) => item.isPrimary) ?? list[0]).id);
    }
  }, [repos.data, repoId]);

  const tags = bootstrap.data?.tags ?? [];
  const projectTags = tags.filter((tag) => tag.projectId === projectId);
  void tasks;

  const submit = (andStart: boolean) => {
    if (!projectId) {
      toast.error(t('newTask.needProject'));
      return;
    }
    if (!title.trim()) return;
    createTask.mutate(
      {
        projectId,
        title: title.trim(),
        spec,
        agentId: agentId || null,
        tagIds,
        repoId: repoId || null,
        repoIds: crossRepo ? (repos.data?.repos ?? []).map((repo) => repo.id) : undefined,
      },
      {
        onSuccess: (task: Task) => {
          closeCompose();
          if (andStart) {
            startDialogTarget.getState().open(task);
          } else {
            toast.success(`#${task.seq} ${task.title}`, {
              action: { label: t('common.open'), onClick: () => navigate(`/t/${task.id}`) },
            });
          }
        },
        onError: (error: Error) => toast.error(error.message),
      },
    );
  };

  return (
    <Dialog open={composeOpen} onOpenChange={(open) => (open ? undefined : closeCompose())}>
      <DialogContent
        title={t('newTask.title')}
        description={t('newTask.what')}
        width="w-[680px]"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[11px] text-faint">
              <Hash className="h-3 w-3" />
              {t('newTask.project')}
              <Select className="h-7 w-[190px] text-[11.5px]" value={projectId} onChange={(event) => { setProjectId(event.target.value); setRepoId(''); setCrossRepo(false); }}>
                {!projects.length ? <option value="">{t('newTask.needProject')}</option> : null}
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.icon} {project.name}
                  </option>
                ))}
              </Select>
              {(repos.data?.repos?.length ?? 0) > 1 ? (
                <Select className="h-7 w-[150px] text-[11.5px]" value={crossRepo ? '__all__' : repoId} onChange={(event) => { const value = event.target.value; setCrossRepo(value === '__all__'); setRepoId(value === '__all__' ? '' : value); }}>
                  {(repos.data?.repos ?? []).map((repo) => (
                    <option key={repo.id} value={repo.id}>
                      {repo.name}
                    </option>
                  ))}
                  <option value="__all__">{t('newTask.crossRepo')}</option>
                </Select>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => submit(false)} disabled={createTask.isPending || !projects.length}>
                {t('newTask.save')}
              </Button>
              <Button variant="primary" size="sm" onClick={() => submit(true)} disabled={createTask.isPending || !projects.length}>
                <Sparkles className="h-3.5 w-3.5" />
                {t('newTask.saveAndStart')}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {(templates.data?.templates?.length ?? 0) > 0 ? (
            <div className="flex items-center gap-2 text-[11px] text-faint">
              <span>{t('newTask.template')}</span>
              <Select
                className="h-7 w-[220px] text-[11px]"
                value={templateId}
                onChange={(event) => {
                  const id = event.target.value;
                  setTemplateId(id);
                  const template = (templates.data?.templates ?? []).find((item) => item.id === id);
                  if (template) {
                    setTitle(template.title);
                    setSpec(template.spec);
                  }
                }}
              >
                <option value="">—</option>
                {(templates.data?.templates ?? []).map((template) => (
                  <option key={template.id} value={template.id}>{template.name}</option>
                ))}
              </Select>
            </div>
          ) : null}
          <input
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t('newTask.titlePlaceholder')}
            className="w-full border-0 bg-transparent p-0 text-[18px] font-semibold text-ink placeholder:text-faint focus:outline-none"
          />
          <Textarea
            value={spec}
            onChange={(event) => setSpec(event.target.value)}
            placeholder={t('newTask.specPlaceholder')}
            className="min-h-[180px] border-0 bg-transparent px-0 text-[13px] leading-6 focus:border-0"
          />

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <div className="flex items-center gap-2 text-[11.5px] text-faint">
              <Sparkles className="h-3 w-3" />
              {t('newTask.agent')}
            </div>
            <Select className="h-7 w-[190px] text-[11.5px]" value={agentId} onChange={(event) => setAgentId(event.target.value)}>
              <option value="">{t('newTask.autoMachine')}</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </Select>

            <div className="ml-2 flex flex-wrap items-center gap-1.5">
              {projectTags.map((tag) => {
                const active = tagIds.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => setTagIds(active ? tagIds.filter((id) => id !== tag.id) : [...tagIds, tag.id])}
                    className={cn(
                      'rounded-full border px-2 py-[2px] text-[10.5px] transition-colors',
                      active ? 'border-brand/40 bg-brand/10 text-brand' : 'border-line text-muted hover:border-line-strong',
                    )}
                  >
                    {tag.name}
                  </button>
                );
              })}
              {!projectTags.length ? (
                <Badge tone="neutral">
                  <Plus className="h-2.5 w-2.5" />
                  {t('newTask.addTag')}
                </Badge>
              ) : null}
            </div>
          </div>

          {!projects.length ? (
            <Field label={t('newTask.project')} hint={t('newTask.needProject')}>
              <Input disabled value="" />
            </Field>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
