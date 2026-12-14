import { useEffect, useState } from 'react';
import { BookOpen, History, Import, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  useBootstrap,
  useCreateSkill,
  useDeleteSkill,
  useImportSkills,
  useRollbackSkill,
  useScanSkillDir,
  useSkillVersions,
  useSkills,
  useUpdateSkill,
  type SkillItem,
} from '../lib/hooks';
import { MarkdownImportDialog } from '../components/dialogs/MarkdownImportDialog';
import { useT } from '../i18n';
import { Badge, Button, Dialog, DialogContent, EmptyState, Field, Input, Textarea } from '../components/ui';
import { toast } from 'sonner';

export function SkillsPage() {
  const t = useT();
  const skills = useSkills();
  const bootstrap = useBootstrap();
  const create = useCreateSkill();
  const update = useUpdateSkill();
  const remove = useDeleteSkill();
  const rollback = useRollbackSkill();
  const scanDir = useScanSkillDir();
  const importSkills = useImportSkills();
  const [importOpen, setImportOpen] = useState(false);

  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<SkillItem | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [content, setContent] = useState('');
  const [scope, setScope] = useState<'team' | 'project' | 'agent'>('team');
  const [projectId, setProjectId] = useState('');
  const [agentId, setAgentId] = useState('');
  const [versionsFor, setVersionsFor] = useState<SkillItem | null>(null);
  const versions = useSkillVersions(versionsFor?.id ?? null);

  useEffect(() => {
    if (!open) return;
    setName(editing?.name ?? '');
    setDescription(editing?.description ?? '');
    setContent(editing?.content ?? '');
    setScope(editing?.scope ?? 'team');
    setProjectId(editing?.projectId ?? '');
    setAgentId(editing?.agentId ?? '');
  }, [open, editing]);

  const projects = bootstrap.data?.projects ?? [];
  const agents = bootstrap.data?.agents ?? [];
  const list = (skills.data?.skills ?? []).filter((skill) => !query.trim() || `${skill.name} ${skill.description} ${skill.content}`.toLowerCase().includes(query.trim().toLowerCase()));

  const submit = () => {
    if (!name.trim() || !content.trim()) return;
    const payload = { name: name.trim(), description, content, scope, projectId: scope === 'project' ? projectId : undefined, agentId: scope === 'agent' ? agentId : undefined };
    const done = () => {
      setOpen(false);
      setEditing(null);
    };
    if (editing) {
      update.mutate({ id: editing.id, patch: { name: payload.name, description: payload.description, content: payload.content } }, { onSuccess: done, onError: (error) => toast.error(error.message) });
    } else {
      create.mutate(payload, { onSuccess: done, onError: (error) => toast.error(error.message) });
    }
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 flex-col justify-center border-b border-line px-5">
        <span className="text-[14px] font-semibold tracking-tight text-ink">{t('skills.title')}</span>
        <span className="text-[10.5px] text-faint">{t('skills.subtitle')}</span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
        <div className="mx-auto max-w-[960px]">
          <div className="mb-3 flex items-center gap-2">
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('skills.search')} className="h-7 max-w-[280px] text-[11.5px]" />
            <span className="text-[11px] text-faint">{t('skills.count', { count: list.length })}</span>
            <Button variant="secondary" size="sm" className="ml-auto" onClick={() => setImportOpen(true)}>
              <Import className="h-3.5 w-3.5" />
              {t('skills.import')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setEditing(null);
                setOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              {t('skills.new')}
            </Button>
          </div>

          {list.length ? (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {list.map((skill) => (
                <div key={skill.id} className="rounded-xl border border-line bg-surface p-3 shadow-[var(--shadow-card)]">
                  <div className="flex items-center gap-2">
                    <BookOpen className="h-3.5 w-3.5 text-brand" />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">{skill.name}</span>
                    <Badge tone={skill.scope === 'team' ? 'brand' : 'neutral'}>{skill.scope}</Badge>
                    <span className="text-[10px] text-faint">v{skill.version}</span>
                  </div>
                  {skill.description ? <p className="mt-1 line-clamp-2 text-[11px] text-muted">{skill.description}</p> : null}
                  <pre className="mt-2 max-h-[100px] overflow-hidden whitespace-pre-wrap rounded-lg bg-canvas px-2 py-1.5 font-mono text-[10px] text-muted">{skill.content.slice(0, 400)}</pre>
                  <div className="mt-2 flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setEditing(skill);
                        setOpen(true);
                      }}
                    >
                      <Pencil className="mr-1 h-3 w-3" />
                      {t('common.edit')}
                    </Button>
                    <Button variant="ghost" size="xs" onClick={() => setVersionsFor(skill)}>
                      <History className="mr-1 h-3 w-3" />
                      {t('skills.versions')}
                    </Button>
                    <button type="button" className="ml-auto text-faint hover:text-danger" onClick={() => remove.mutate(skill.id)}>
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={<BookOpen className="h-5 w-5" />} title={t('skills.empty')} hint={t('skills.emptyHint')} />
          )}
        </div>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={editing ? t('skills.edit') : t('skills.new')}
          width="w-[640px]"
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button variant="primary" size="sm" disabled={!name.trim() || !content.trim() || create.isPending || update.isPending} onClick={submit}>
                {t('common.save')}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <Field label={t('skills.name')}>
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder={t('skills.namePlaceholder')} className="h-7 text-[12px]" />
            </Field>
            <Field label={t('skills.description')}>
              <Input value={description} onChange={(event) => setDescription(event.target.value)} className="h-7 text-[12px]" />
            </Field>
            {!editing ? (
              <div className="grid grid-cols-3 gap-2">
                <Field label={t('skills.scope')}>
                  <select value={scope} onChange={(event) => setScope(event.target.value as typeof scope)} className="h-7 w-full rounded-lg border border-line bg-canvas px-2 text-[11.5px] text-ink">
                    <option value="team">team</option>
                    <option value="project">project</option>
                    <option value="agent">agent</option>
                  </select>
                </Field>
                {scope === 'project' ? (
                  <Field label={t('skills.project')}>
                    <select value={projectId} onChange={(event) => setProjectId(event.target.value)} className="h-7 w-full rounded-lg border border-line bg-canvas px-2 text-[11.5px] text-ink">
                      {projects.map((project) => (
                        <option key={project.id} value={project.id}>{project.name}</option>
                      ))}
                    </select>
                  </Field>
                ) : null}
                {scope === 'agent' ? (
                  <Field label={t('skills.agent')}>
                    <select value={agentId} onChange={(event) => setAgentId(event.target.value)} className="h-7 w-full rounded-lg border border-line bg-canvas px-2 text-[11.5px] text-ink">
                      {agents.map((agent) => (
                        <option key={agent.id} value={agent.id}>{agent.name}</option>
                      ))}
                    </select>
                  </Field>
                ) : null}
              </div>
            ) : null}
            <Field label={t('skills.content')} hint={t('skills.contentHint')}>
              <Textarea value={content} onChange={(event) => setContent(event.target.value)} className="min-h-[260px] font-mono text-[11.5px]" placeholder={t('skills.contentPlaceholder')} />
            </Field>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(versionsFor)} onOpenChange={(value) => (value ? undefined : setVersionsFor(null))}>
        <DialogContent title={`${t('skills.versions')} · ${versionsFor?.name ?? ''}`} width="w-[560px]">
          <div className="max-h-[420px] space-y-1 overflow-y-auto scroll-thin">
            {(versions.data?.versions ?? []).map((version) => (
              <div key={version.id} className="rounded-lg border border-line bg-canvas px-2.5 py-1.5">
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="text-ink">v{version.version}</span>
                  <span className="text-faint">{new Date(version.createdAt).toLocaleString()}</span>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="ml-auto"
                    onClick={() =>
                      versionsFor &&
                      rollback.mutate(
                        { id: versionsFor.id, version: version.version },
                        {
                          onSuccess: () => {
                            toast.success(t('skills.rolledBack'));
                            setVersionsFor(null);
                          },
                          onError: (error) => toast.error(error.message),
                        },
                      )
                    }
                  >
                    {t('skills.rollback')}
                  </Button>
                </div>
                <div className="mt-1 line-clamp-2 font-mono text-[10px] text-faint">{version.content.slice(0, 220)}</div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <MarkdownImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        namespace="skills"
        placeholder="C:\\path\\to\\skills"
        scan={async ({ dir, machineId }) => {
          const preview = await scanDir.mutateAsync({ dir, machineId });
          return {
            dir: preview.dir,
            truncated: preview.truncated,
            items: preview.items.map((item) => ({ file: item.file, label: item.name, exists: item.exists })),
          };
        }}
        commit={({ dir, machineId, overwrite }) => importSkills.mutateAsync({ dir, machineId, overwrite })}
        onDone={() => undefined}
      />
    </div>
  );
}
