import { useEffect, useState } from 'react';
import { Import, LibraryBig, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  useBootstrap,
  useCreateKnowledge,
  useDeleteKnowledge,
  useImportKnowledge,
  useKnowledge,
  useScanKnowledgeDir,
  useUpdateKnowledge,
  type KnowledgeItem,
} from '../lib/hooks';
import { MarkdownImportDialog } from '../components/dialogs/MarkdownImportDialog';
import { useT } from '../i18n';
import { Badge, Button, Dialog, DialogContent, EmptyState, Field, Input, Textarea } from '../components/ui';
import { toast } from 'sonner';

export function KnowledgePage() {
  const t = useT();
  const entries = useKnowledge();
  const bootstrap = useBootstrap();
  const create = useCreateKnowledge();
  const update = useUpdateKnowledge();
  const remove = useDeleteKnowledge();
  const scanDir = useScanKnowledgeDir();
  const importEntries = useImportKnowledge();
  const [importOpen, setImportOpen] = useState(false);

  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<KnowledgeItem | null>(null);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [scope, setScope] = useState<'team' | 'project'>('team');
  const [projectId, setProjectId] = useState('');
  const [tags, setTags] = useState('');

  useEffect(() => {
    if (!open) return;
    setTitle(editing?.title ?? '');
    setContent(editing?.content ?? '');
    setScope(editing?.scope ?? 'team');
    setProjectId(editing?.projectId ?? '');
    setTags((editing?.tags ?? []).join(', '));
  }, [open, editing]);

  const projects = bootstrap.data?.projects ?? [];
  const list = (entries.data?.entries ?? []).filter((entry) => {
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return `${entry.title} ${entry.content} ${entry.tags.join(' ')}`.toLowerCase().includes(needle);
  });

  const projectName = (id: string | null) => projects.find((project) => project.id === id)?.name ?? '';

  const submit = () => {
    if (!title.trim() || !content.trim()) return;
    const parsedTags = tags
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean);
    const done = () => {
      setOpen(false);
      setEditing(null);
    };
    if (editing) {
      update.mutate(
        { id: editing.id, patch: { title: title.trim(), content, tags: parsedTags } },
        { onSuccess: done, onError: (error) => toast.error(error.message) },
      );
    } else {
      create.mutate(
        { title: title.trim(), content, scope, projectId: scope === 'project' ? projectId || projects[0]?.id : undefined, tags: parsedTags },
        { onSuccess: done, onError: (error) => toast.error(error.message) },
      );
    }
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 flex-col justify-center border-b border-line px-5">
        <span className="text-[14px] font-semibold tracking-tight text-ink">{t('knowledge.title')}</span>
        <span className="text-[10.5px] text-faint">{t('knowledge.subtitle')}</span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
        <div className="mx-auto max-w-[960px]">
          <div className="mb-3 flex items-center gap-2">
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('knowledge.search')}
              className="h-7 max-w-[280px] text-[11.5px]"
            />
            <span className="text-[11px] text-faint">{t('knowledge.count', { count: list.length })}</span>
            <Button variant="secondary" size="sm" className="ml-auto" onClick={() => setImportOpen(true)}>
              <Import className="h-3.5 w-3.5" />
              {t('knowledge.import')}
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
              {t('knowledge.new')}
            </Button>
          </div>
          <p className="mb-3 text-[10.5px] text-faint">{t('knowledge.injected')}</p>

          {list.length ? (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {list.map((entry) => (
                <div key={entry.id} className="rounded-xl border border-line bg-surface p-3 shadow-[var(--shadow-card)]">
                  <div className="flex items-center gap-2">
                    <LibraryBig className="h-3.5 w-3.5 text-brand" />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">{entry.title}</span>
                    <Badge tone={entry.scope === 'team' ? 'brand' : 'neutral'}>{entry.scope === 'team' ? 'team' : projectName(entry.projectId) || 'project'}</Badge>
                  </div>
                  {entry.tags.length ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {entry.tags.map((tag) => (
                        <span key={tag} className="rounded-md bg-canvas px-1.5 py-0.5 text-[9.5px] text-faint">
                          #{tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <pre className="mt-2 max-h-[100px] overflow-hidden whitespace-pre-wrap rounded-lg bg-canvas px-2 py-1.5 font-mono text-[10px] text-muted">{entry.content.slice(0, 400)}</pre>
                  <div className="mt-2 flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setEditing(entry);
                        setOpen(true);
                      }}
                    >
                      <Pencil className="mr-1 h-3 w-3" />
                      {t('common.edit')}
                    </Button>
                    <button type="button" className="ml-auto text-faint hover:text-danger" onClick={() => remove.mutate(entry.id)}>
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={<LibraryBig className="h-5 w-5" />} title={t('knowledge.empty')} hint={t('knowledge.emptyHint')} />
          )}
        </div>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={editing ? t('knowledge.edit') : t('knowledge.new')}
          width="w-[640px]"
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button variant="primary" size="sm" disabled={!title.trim() || !content.trim() || create.isPending || update.isPending} onClick={submit}>
                {t('common.save')}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <Field label={t('knowledge.titleField')}>
              <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t('knowledge.titlePlaceholder')} className="h-7 text-[12px]" />
            </Field>
            {!editing ? (
              <div className="grid grid-cols-2 gap-2">
                <Field label={t('knowledge.scope')}>
                  <select
                    value={scope}
                    onChange={(event) => setScope(event.target.value as typeof scope)}
                    className="h-7 w-full rounded-lg border border-line bg-canvas px-2 text-[11.5px] text-ink"
                  >
                    <option value="team">team</option>
                    <option value="project">project</option>
                  </select>
                </Field>
                {scope === 'project' ? (
                  <Field label={t('knowledge.project')}>
                    <select
                      value={projectId || projects[0]?.id || ''}
                      onChange={(event) => setProjectId(event.target.value)}
                      className="h-7 w-full rounded-lg border border-line bg-canvas px-2 text-[11.5px] text-ink"
                    >
                      {projects.map((project) => (
                        <option key={project.id} value={project.id}>
                          {project.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : null}
              </div>
            ) : null}
            <Field label={t('knowledge.tags')} hint={t('knowledge.tagsHint')}>
              <Input value={tags} onChange={(event) => setTags(event.target.value)} className="h-7 text-[12px]" />
            </Field>
            <Field label={t('knowledge.content')} hint={t('knowledge.contentHint')}>
              <Textarea
                value={content}
                onChange={(event) => setContent(event.target.value)}
                className="min-h-[260px] font-mono text-[11.5px]"
                placeholder={t('knowledge.contentPlaceholder')}
              />
            </Field>
          </div>
        </DialogContent>
      </Dialog>

      <MarkdownImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        namespace="knowledge"
        placeholder="C:\\path\\to\\notes"
        scan={async ({ dir, machineId }) => {
          const preview = await scanDir.mutateAsync({ dir, machineId });
          return {
            dir: preview.dir,
            truncated: preview.truncated,
            items: preview.items.map((item) => ({ file: item.file, label: item.title, exists: item.exists })),
          };
        }}
        commit={({ dir, machineId, overwrite }) => importEntries.mutateAsync({ dir, machineId, overwrite })}
        onDone={() => undefined}
      />
    </div>
  );
}
