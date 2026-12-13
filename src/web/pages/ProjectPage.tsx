import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, FolderGit2, Plus, Settings2, Trash2 } from 'lucide-react';
import { useBootstrap, useDeleteProject, useRepoInfo, useTasks, useUpdateProject, useCreateProjectRepo, useDeleteProjectRepo, useProjectRepos } from '../lib/hooks';
import { useT } from '../i18n';
import { useAppStore } from '../store/app';
import { Badge, Button, EmptyState, Field, Input, Select, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Textarea, cn } from '../components/ui';
import { PHASE_META, formatRelative } from '../lib/format';
import { api } from '../lib/api';
import { toast } from 'sonner';

export function ProjectPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const language = useAppStore((state) => state.language);
  const openCompose = useAppStore((state) => state.openCompose);
  const { data } = useBootstrap();
  const { data: tasks } = useTasks();
  const update = useUpdateProject();
  const [tab, setTab] = useState('tasks');

  const project = data?.projects.find((item) => item.id === id);
  const machine = data?.machines.find((item) => item.id === project?.machineId);
  const info = useRepoInfo(project?.machineId ?? null, project?.repoPath ?? '');
  const [baseBranch, setBaseBranch] = useState('main');
  const [mergeStrategy, setMergeStrategy] = useState<'merge' | 'squash'>('merge');
  const [deleteBranch, setDeleteBranch] = useState(true);
  const [cliPlacement, setCliPlacement] = useState<'remote' | 'local'>('remote');
  const repos = useProjectRepos(project?.id ?? null);
  const createRepo = useCreateProjectRepo();
  const deleteRepo = useDeleteProjectRepo();
  const [repoName, setRepoName] = useState('');
  const [repoPath, setRepoPath] = useState('');
  const [repoBase, setRepoBase] = useState('');
  const deleteProject = useDeleteProject();
  const [rules, setRules] = useState('');
  const [rulesSaving, setRulesSaving] = useState(false);

  useEffect(() => {
    if (!project) return;
    api
      .get<{ content: string }>(`/api/projects/${project.id}/rules`)
      .then((result) => setRules(result.content))
      .catch(() => undefined);
  }, [project?.id]);

  useEffect(() => {
    if (!project) return;
    setBaseBranch(project.baseBranch);
    setMergeStrategy(project.mergeStrategy);
    setDeleteBranch(project.deleteBranchOnDone);
    setCliPlacement(project.cliPlacement ?? 'remote');
  }, [project]);

  if (!project) {
    return <div className="flex h-full items-center justify-center text-[12px] text-faint">{t('common.loading')}</div>;
  }

  const own = (tasks ?? []).filter((task) => task.projectId === project.id);

  const removeProject = async () => {
    if (!window.confirm(t('settings.deleteProjectConfirm'))) return;
    try {
      await deleteProject.mutateAsync(project.id);
      navigate('/projects');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('运行') && window.confirm(t('project.forceDelete'))) {
        try {
          await deleteProject.mutateAsync({ id: project.id, force: true });
          navigate('/projects');
        } catch (retryError) {
          window.alert(retryError instanceof Error ? retryError.message : String(retryError));
        }
        return;
      }
      window.alert(message);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <Button variant="ghost" size="icon" onClick={() => navigate('/projects')} aria-label={t('common.back')}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <span className="text-[15px]">{project.icon}</span>
        <span className="text-[13px] font-medium text-ink">{project.name}</span>
        <Badge tone="neutral">{machine?.name ?? '—'}</Badge>
        <Badge tone="info">{project.baseBranch}</Badge>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={removeProject} aria-label={t('common.delete')}>
            <Trash2 className="h-4 w-4 text-danger" />
          </Button>
          <Button variant="primary" size="sm" onClick={() => openCompose(project.id)}>
            <Plus className="h-3.5 w-3.5" />
            {t('nav.newTask')}
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="mx-auto max-w-[1080px] p-4">
          <div className="mb-3 flex items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-3 text-[11px] text-muted">
            <FolderGit2 className="h-3.5 w-3.5 text-faint" />
            <span className="font-mono">{project.repoPath}</span>
            <span className="ml-auto text-faint">
              {info.data?.ok ? `${info.data.branches.length} branches` : ''}
            </span>
          </div>

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList>
              <TabsTrigger value="tasks">{t('project.tasks')} · {own.length}</TabsTrigger>
              <TabsTrigger value="settings">
                <Settings2 className="mr-1 inline h-3 w-3" />
                {t('project.settings')}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="tasks" className="pt-3">
              {own.length ? (
                <div className="overflow-hidden rounded-xl border border-line bg-surface">
                  {own.map((task, index) => (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => navigate(`/t/${task.id}`)}
                      className={cn(
                        'flex w-full items-center gap-2.5 px-3 py-2.5 text-left hover:bg-raised/60',
                        index > 0 && 'border-t border-line/60',
                      )}
                    >
                      <span className={cn('h-1.5 w-1.5 rounded-full', PHASE_META[task.phase].dot)} />
                      <span className="font-mono text-[10px] text-faint">#{task.seq}</span>
                      <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{task.title}</span>
                      <span className="text-[10.5px] text-faint">{t(PHASE_META[task.phase].key as never)}</span>
                      <span className="w-[86px] text-right text-[10.5px] text-faint">{formatRelative(task.updatedAt, language)}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <EmptyState title={t('common.empty')} />
              )}
            </TabsContent>

            <TabsContent value="settings" className="pt-3">
              <div className="max-w-[520px] space-y-3 rounded-xl border border-line bg-surface p-4">
                <Field label={t('project.baseBranch')}>
                  {info.data?.branches?.length ? (
                    <Select value={baseBranch} onChange={(event) => setBaseBranch(event.target.value)}>
                      {info.data.branches.map((branch) => (
                        <option key={branch} value={branch}>
                          {branch}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Input value={baseBranch} onChange={(event) => setBaseBranch(event.target.value)} />
                  )}
                </Field>
                <Field label={t('project.mergeStrategy')}>
                  <Select value={mergeStrategy} onChange={(event) => setMergeStrategy(event.target.value as 'merge' | 'squash')}>
                    <option value="merge">{t('project.merge')}</option>
                    <option value="squash">{t('project.squash')}</option>
                  </Select>
                </Field>
                <div className="flex items-center justify-between border-t border-line/60 pt-3 text-[12px] text-muted">
                  <span>{t('project.deleteBranch')}</span>
                  <Switch checked={deleteBranch} onCheckedChange={setDeleteBranch} />
                </div>
                <div className="flex justify-end gap-2 border-t border-line/60 pt-3">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      update.mutate(
                        { id: project.id, patch: { baseBranch, mergeStrategy, deleteBranchOnDone: deleteBranch, cliPlacement } },
                        { onSuccess: () => toast.success(t('common.save')) },
                      )
                    }
                  >
                    {t('common.save')}
                  </Button>
                </div>

                <Field label={t('project.cliPlacement')} hint={cliPlacement === 'local' ? t('project.cliLocalHint') : t('project.cliRemoteHint')}>
                  <Select value={cliPlacement} onChange={(event) => setCliPlacement(event.target.value as 'remote' | 'local')}>
                    <option value="remote">{t('project.cliRemote')}</option>
                    <option value="local">{t('project.cliLocal')}</option>
                  </Select>
                </Field>

                <Field label={t('project.repos')} hint={t('project.reposHint')}>
                  <div className="space-y-1">
                    {(repos.data?.repos ?? []).map((repo) => (
                      <div key={repo.id} className="flex items-center gap-2 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-[11px]">
                        <span className="min-w-0 flex-1 truncate text-ink">{repo.name}</span>
                        <span className="max-w-[220px] truncate font-mono text-[10px] text-faint">{repo.repoPath}</span>
                        <span className="shrink-0 text-[10px] text-faint">{repo.baseBranch}</span>
                        {repo.isPrimary ? <span className="shrink-0 rounded bg-brand/10 px-1 text-[9.5px] text-brand">{t('project.primaryRepo')}</span> : (
                          <button
                            type="button"
                            className="shrink-0 text-faint hover:text-danger"
                            onClick={() =>
                              deleteRepo.mutate(
                                { projectId: project.id, repoId: repo.id },
                                { onError: (error) => toast.error(error instanceof Error ? error.message : String(error)) },
                              )
                            }
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </Field>
                <div className="grid grid-cols-[1fr_1.4fr_90px_auto] items-center gap-1.5">
                  <Input value={repoName} onChange={(event) => setRepoName(event.target.value)} placeholder={t('project.repoName')} />
                  <Input value={repoPath} onChange={(event) => setRepoPath(event.target.value)} placeholder={t('project.repoPath')} />
                  <Input value={repoBase} onChange={(event) => setRepoBase(event.target.value)} placeholder={t('project.repoBase')} />
                  <Button
                    variant="secondary"
                    size="sm"
                    className="shrink-0 whitespace-nowrap"
                    disabled={!repoPath.trim() || createRepo.isPending}
                    onClick={() =>
                      createRepo.mutate(
                        { projectId: project.id, name: repoName.trim() || repoPath.trim().split(/[\\/]/).pop() || 'repo', repoPath: repoPath.trim(), baseBranch: repoBase.trim() || 'main' },
                        {
                          onSuccess: () => {
                            setRepoName('');
                            setRepoPath('');
                            setRepoBase('');
                            toast.success(t('project.repoAdded'));
                          },
                          onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                        },
                      )
                    }
                  >
                    {t('project.addRepo')}
                  </Button>
                </div>

                <div className="mt-4 rounded-lg border border-line bg-canvas p-3">
                  <div className="text-[11.5px] font-medium text-ink">{t('project.rules')}</div>
                  <div className="mt-0.5 text-[10px] text-faint">{t('project.rulesHint')}</div>
                  <Textarea value={rules} onChange={(event) => setRules(event.target.value)} rows={5} className="mt-2 text-[11.5px]" placeholder={t('project.rulesPlaceholder')} />
                  <div className="mt-2 flex justify-end">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={rulesSaving}
                      onClick={() => {
                        setRulesSaving(true);
                        api
                          .put<{ content: string }>(`/api/projects/${project.id}/rules`, { content: rules })
                          .then(() => toast.success(t('project.rulesSaved')))
                          .catch((error: Error) => toast.error(error.message))
                          .finally(() => setRulesSaving(false));
                      }}
                    >
                      {t('common.save')}
                    </Button>
                  </div>
                </div>

                <div className="mt-4 rounded-lg border border-danger/25 bg-danger/[0.04] p-3">
                  <div className="text-[11.5px] text-danger">{t('project.deleteConfirm')}</div>
                  <Button
                    variant="danger"
                    size="sm"
                    className="mt-2"
                    onClick={removeProject}
                  >
                    {t('common.delete')}
                  </Button>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
}
