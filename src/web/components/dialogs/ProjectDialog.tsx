import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderOpen, GitBranch } from 'lucide-react';
import { useBootstrap, useCreateProject, useRepoInfo } from '../../lib/hooks';
import { useT } from '../../i18n';
import { bridge } from '../../lib/api';
import { Button, Dialog, DialogContent, Field, Input, Select, Spinner, cn } from '../ui';
import { DirectoryPicker } from './DirectoryPicker';
import { toast } from 'sonner';

const ICONS = ['📁', '📝', '🌐', '⚙️', '🧪', '📦', '🛠️', '🚀'];

export function ProjectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const navigate = useNavigate();
  const { data } = useBootstrap();
  const create = useCreateProject();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [form, setForm] = useState({
    name: '',
    icon: '📁',
    machineId: '',
    repoPath: '',
    baseBranch: '',
    mergeStrategy: 'merge' as 'merge' | 'squash',
    deleteBranchOnDone: true,
    cliPlacement: 'remote' as 'remote' | 'local',
  });

  const machines = data?.machines ?? [];
  const machine = machines.find((item) => item.id === form.machineId);
  const info = useRepoInfo(form.machineId || null, form.repoPath);

  useEffect(() => {
    if (!open) return;
    setForm({
      name: '',
      icon: '📁',
      machineId: machines[0]?.id ?? '',
      repoPath: '',
      baseBranch: '',
      mergeStrategy: 'merge',
      deleteBranchOnDone: true,
      cliPlacement: 'remote',
    });
  }, [open, machines]);

  useEffect(() => {
    if (!form.baseBranch && info.data?.branches?.length) {
      setForm((current) => ({ ...current, baseBranch: info.data!.branches.includes('main') ? 'main' : info.data!.branches[0]! }));
    }
  }, [info.data, form.baseBranch]);

  const submit = () => {
    create.mutate(
      {
        name: form.name.trim() || form.repoPath.split(/[\\/]/).pop(),
        icon: form.icon,
        machineId: form.machineId,
        repoPath: form.repoPath.trim(),
        baseBranch: form.baseBranch || 'main',
        mergeStrategy: form.mergeStrategy,
        deleteBranchOnDone: form.deleteBranchOnDone,
        cliPlacement: form.cliPlacement,
      },
      {
        onSuccess: (project) => {
          onOpenChange(false);
          navigate(`/p/${project.id}`);
        },
        onError: (error: Error) => toast.error(error.message),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('project.addTitle')}
        description={t('project.addHint')}
        width="w-[600px]"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={submit}
              disabled={create.isPending || !form.machineId || !form.repoPath.trim() || info.data?.ok === false}
            >
              {create.isPending ? <Spinner size={12} /> : null}
              {t('common.create')}
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          <div className="flex items-end gap-3">
            <Field label={t('project.icon')} className="w-[86px]">
              <Select value={form.icon} onChange={(event) => setForm({ ...form, icon: event.target.value })}>
                {ICONS.map((icon) => (
                  <option key={icon} value={icon}>
                    {icon}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('project.name')} className="flex-1">
              <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="paper-garden" />
            </Field>
          </div>

          <Field
            label={t('project.cliPlacement')}
            hint={form.cliPlacement === 'local' ? t('project.cliLocalHint') : t('project.cliRemoteHint')}
          >
            <Select value={form.cliPlacement} onChange={(event) => setForm({ ...form, cliPlacement: event.target.value as 'remote' | 'local' })}>
              <option value="remote">{t('project.cliRemote')}</option>
              <option value="local">{t('project.cliLocal')}</option>
            </Select>
          </Field>

          <Field label={t('project.machine')}>
            <Select value={form.machineId} onChange={(event) => setForm({ ...form, machineId: event.target.value })}>
              {machines.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {item.kind === 'ssh' ? 'SSH' : t('machine.local')}
                </option>
              ))}
            </Select>
          </Field>

          <Field label={t('project.repoPath')} hint={t('project.repoPathHint')}>
            <div className="flex items-center gap-2">
              <Input
                value={form.repoPath}
                onChange={(event) => setForm({ ...form, repoPath: event.target.value })}
                placeholder={machine?.kind === 'ssh' ? '/home/user/project' : 'D:\\work\\project'}
                className="font-mono text-[12px]"
              />
              <Button variant="secondary" size="sm" disabled={!form.machineId} onClick={() => setPickerOpen(true)}>
                <FolderOpen className="h-3.5 w-3.5" />
                {t('project.browse')}
              </Button>
            </div>
          </Field>

          <DirectoryPicker
            open={pickerOpen}
            machineId={form.machineId || null}
            initialPath={form.repoPath}
            onOpenChange={setPickerOpen}
            onPick={(picked) => setForm((current) => ({ ...current, repoPath: picked }))}
          />

          <div className={cn('rounded-lg border px-2.5 py-2 text-[11px]', info.data?.ok ? 'border-success/30 bg-success/[0.06] text-success' : info.data && info.data.ok === false ? 'border-danger/30 bg-danger/[0.06] text-danger' : 'border-line text-faint')}>
            {info.isFetching ? (
              <span className="inline-flex items-center gap-1.5">
                <Spinner size={11} /> {t('common.loading')}
              </span>
            ) : info.data?.ok ? (
              <span className="inline-flex items-center gap-1.5">
                <GitBranch className="h-3 w-3" />
                git ok · {info.data.branches.length} branches
              </span>
            ) : info.data ? (
              t('project.invalidRepo')
            ) : (
              t('project.addHint')
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('project.baseBranch')}>
              {info.data?.branches?.length ? (
                <Select value={form.baseBranch} onChange={(event) => setForm({ ...form, baseBranch: event.target.value })}>
                  {info.data.branches.map((branch) => (
                    <option key={branch} value={branch}>
                      {branch}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input value={form.baseBranch} onChange={(event) => setForm({ ...form, baseBranch: event.target.value })} placeholder="main" />
              )}
            </Field>
            <Field label={t('project.mergeStrategy')}>
              <Select value={form.mergeStrategy} onChange={(event) => setForm({ ...form, mergeStrategy: event.target.value as 'merge' | 'squash' })}>
                <option value="merge">{t('project.merge')}</option>
                <option value="squash">{t('project.squash')}</option>
              </Select>
            </Field>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
