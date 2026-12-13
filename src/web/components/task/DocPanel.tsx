import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, Expand, FileDiff, FileText, Filter, FolderTree, GitBranch, Search, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import type { Artifact, ChangeFile, ChangesMeta, Task } from '../../../shared/types';
import type { TaskDetail } from '../../lib/hooks';
import { useAmendCommit, useCheckpoints, useCreateCheckpoint, useCreatePr, useDiff, usePushTaskBranch, useRestoreCheckpoint, useRewindTask } from '../../lib/hooks';
import { useT } from '../../i18n';
import { useAppStore } from '../../store/app';
import { Badge, Button, Dialog, DialogContent, EmptyState, Field, IconButton, Input, Spinner, Tabs, TabsList, TabsTrigger, cn } from '../ui';
import { Markdown } from '../Markdown';
const FileExplorer = lazy(() => import('./FileExplorer').then((module) => ({ default: module.FileExplorer })));
import { formatRelative } from '../../lib/format';
import { bridge } from '../../lib/api';
import { toast } from 'sonner';

type DocTab = 'plan' | 'changes' | 'review' | 'files';

function downloadArtifact(artifact: Artifact, name: string): void {
  const blob = new Blob([artifact.content || ''], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

function FileRow({ file, active, onSelect }: { file: ChangeFile; active: boolean; onSelect: () => void }) {
  const statusColor =
    file.status === 'added' ? 'text-success' : file.status === 'deleted' ? 'text-danger' : file.status === 'renamed' ? 'text-review' : 'text-muted';
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-1.5 rounded-md px-1.5 py-[3px] text-left text-[11px]',
        active ? 'bg-raised text-ink' : 'text-muted hover:bg-raised/60 hover:text-ink',
      )}
      title={file.path}
    >
      <span className={cn('w-3 shrink-0 font-mono text-[10px]', statusColor)}>
        {file.status === 'added' ? 'A' : file.status === 'deleted' ? 'D' : file.status === 'renamed' ? 'R' : 'M'}
      </span>
      <span className="min-w-0 flex-1 truncate">{file.path.split('/').slice(-2).join('/')}</span>
      <span className="shrink-0 font-mono text-[9.5px] text-faint">
        {file.additions ? <span className="text-success">+{file.additions}</span> : null}
        {file.deletions ? <span className="text-danger"> −{file.deletions}</span> : null}
      </span>
    </button>
  );
}

interface DiffRow {
  kind: 'add' | 'del' | 'ctx' | 'hunk' | 'meta';
  text: string;
  oldNo: number | null;
  newNo: number | null;
  file: string | null;
}

interface DiffNote {
  id: string;
  file: string;
  line: number;
  side: 'old' | 'new';
  text: string;
}

function parseUnified(patch: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldNo = 0;
  let newNo = 0;
  let currentFile: string | null = null;
  for (const raw of patch.split('\n')) {
    if (raw.startsWith('+++ ')) {
      const target = raw.slice(4).trim();
      currentFile = target === '/dev/null' ? null : target.replace(/^b\//, '');
    }
    if (raw.startsWith('@@')) {
      const match = raw.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      oldNo = match ? Number(match[1]) : oldNo;
      newNo = match ? Number(match[2]) : newNo;
      rows.push({ kind: 'hunk', text: raw, oldNo: null, newNo: null, file: currentFile });
      continue;
    }
    if (raw.startsWith('diff --git') || raw.startsWith('index ') || raw.startsWith('--- ') || raw.startsWith('+++ ') || raw.startsWith('new file') || raw.startsWith('deleted file') || raw.startsWith('similarity') || raw.startsWith('rename ')) {
      rows.push({ kind: 'meta', text: raw, oldNo: null, newNo: null, file: currentFile });
      continue;
    }
    if (raw.startsWith('+')) {
      rows.push({ kind: 'add', text: raw.slice(1), oldNo: null, newNo, file: currentFile });
      newNo += 1;
      continue;
    }
    if (raw.startsWith('-')) {
      rows.push({ kind: 'del', text: raw.slice(1), oldNo, newNo: null, file: currentFile });
      oldNo += 1;
      continue;
    }
    if (raw.startsWith('\\')) {
      rows.push({ kind: 'meta', text: raw, oldNo: null, newNo: null, file: currentFile });
      continue;
    }
    rows.push({ kind: 'ctx', text: raw.slice(1), oldNo, newNo, file: currentFile });
    oldNo += 1;
    newNo += 1;
  }
  return rows;
}

function DiffView({
  patch,
  notes,
  onAdd,
  onRemove,
}: {
  patch: string;
  notes: DiffNote[];
  onAdd: (note: Omit<DiffNote, 'id'>) => void;
  onRemove: (id: string) => void;
}) {
  const t = useT();
  const rows = useMemo(() => parseUnified(patch), [patch]);
  const [draft, setDraft] = useState<{ file: string; line: number; side: 'old' | 'new'; text: string } | null>(null);

  return (
    <div className="min-w-full font-mono text-[11px] leading-[1.65]">
      {rows.map((row, index) => {
        const line = row.newNo ?? row.oldNo;
        const side: 'old' | 'new' = row.newNo ? 'new' : 'old';
        const file = row.file ?? 'unknown';
        const rowNotes = line
          ? notes.filter((note) => note.file === file && note.line === line && note.side === side)
          : [];
        const editing = draft !== null && draft.file === file && draft.line === line && draft.side === side;
        return (
          <div key={index} className="group">
            <div
              className={cn(
                'flex min-w-max',
                row.kind === 'add' && 'bg-success/[0.08]',
                row.kind === 'del' && 'bg-danger/[0.08]',
                row.kind === 'hunk' && 'bg-raised/70 text-info/80',
                row.kind === 'meta' && 'text-faint',
              )}
            >
              <span className="w-9 shrink-0 select-none border-r border-line/40 pr-1 text-right text-[9.5px] text-faint/60">
                {row.oldNo ?? ''}
              </span>
              <span className="w-9 shrink-0 select-none border-r border-line/40 pr-1 text-right text-[9.5px] text-faint/60">
                {row.newNo ?? ''}
              </span>
              <span
                className={cn(
                  'w-4 shrink-0 select-none pl-1',
                  row.kind === 'add' ? 'text-success' : row.kind === 'del' ? 'text-danger' : 'text-transparent',
                )}
              >
                {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}
              </span>
              {line && row.kind !== 'hunk' && row.kind !== 'meta' ? (
                <button
                  type="button"
                  title={t('task.addNote')}
                  className="w-4 shrink-0 select-none text-center text-[10px] text-faint opacity-0 hover:text-brand group-hover:opacity-100"
                  onClick={() => setDraft({ file, line, side, text: '' })}
                >
                  +
                </button>
              ) : (
                <span className="w-4 shrink-0" />
              )}
              <span className={cn('whitespace-pre pr-4', row.kind === 'add' && 'text-success/90', row.kind === 'del' && 'text-danger/90')}>
                {row.text || ' '}
              </span>
              {rowNotes.length ? <span className="pr-3 text-[9.5px] text-waiting">● {rowNotes.length}</span> : null}
            </div>

            {rowNotes.map((note) => (
              <div key={note.id} className="flex items-start gap-2 border-l-2 border-waiting/60 bg-waiting/10 py-1 pl-[4.5rem] pr-3 text-[10.5px] text-muted">
                <span className="text-waiting">{t('task.diffNotes')}</span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap">{note.text}</span>
                <button type="button" className="text-faint hover:text-danger" onClick={() => onRemove(note.id)} aria-label="remove">
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}

            {editing && draft ? (
              <div className="flex items-center gap-1.5 bg-raised/50 py-1 pl-[4.5rem] pr-3">
                <input
                  autoFocus
                  value={draft.text}
                  onChange={(event) => setDraft({ ...draft, text: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && draft.text.trim()) {
                      onAdd({ file, line, side, text: draft.text.trim() });
                      setDraft(null);
                    }
                    if (event.key === 'Escape') setDraft(null);
                  }}
                  placeholder={t('task.notePlaceholder')}
                  className="h-6 min-w-0 flex-1 rounded border border-line bg-canvas px-1.5 font-sans text-[10.5px] text-ink outline-none"
                />
                <Button
                  size="xs"
                  variant="primary"
                  disabled={!draft.text.trim()}
                  onClick={() => {
                    onAdd({ file, line, side, text: draft.text.trim() });
                    setDraft(null);
                  }}
                >
                  {t('task.saveNote')}
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setDraft(null)}>
                  {t('common.cancel')}
                </Button>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function DocPanel({ task, detail, onSendFeedback , onClose }: { task: Task; detail: TaskDetail; onSendFeedback?: (text: string) => void ; onClose?: () => void }) {
  const t = useT();
  const language = useAppStore((state) => state.language);
  const [tab, setTab] = useState<DocTab>(() => {
    try {
      const saved = localStorage.getItem(`yfy.doc.${task.id}.tab`) as DocTab | null;
      return saved ?? 'plan';
    } catch {
      return 'plan';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(`yfy.doc.${task.id}.tab`, tab);
    } catch {
      // storage unavailable
    }
  }, [task.id, tab]);
  const [planVersion, setPlanVersion] = useState<number | null>(null);
  const [changesVersion, setChangesVersion] = useState<number | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [reviewVersion, setReviewVersion] = useState<number | null>(null);

  const plans = detail.plans;
  const changes = detail.changes;
  const verifications = detail.verifications ?? [];
  const reviewArtifact = verifications.find((item) => item.version === reviewVersion) ?? verifications[0] ?? null;
  const reviewMeta = (reviewArtifact?.meta ?? {}) as Record<string, unknown>;
  const plan = plans.find((item) => item.version === planVersion) ?? plans[0] ?? null;
  const changeArtifact = changes.find((item) => item.version === changesVersion) ?? changes[0] ?? null;
  const meta = (changeArtifact?.meta ?? null) as ChangesMeta | null;
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const diff = useDiff(task.id, changeArtifact?.id ?? null, selectedFile, selectedRepo);
  const push = usePushTaskBranch();
  const amend = useAmendCommit();
  const createPr = useCreatePr();
  const createCheckpoint = useCreateCheckpoint();
  const restoreCheckpoint = useRestoreCheckpoint();
  const rewindTask = useRewindTask();
  const buildRun = [...detail.runs].reverse().find((run) => run.kind === 'build' && run.branch);
  const [notes, setNotes] = useState<DiffNote[]>([]);
  const [commitOpen, setCommitOpen] = useState(false);
  const [commitMessage, setCommitMessage] = useState('');
  const [prOpen, setPrOpen] = useState(false);
  const [prTitle, setPrTitle] = useState('');
  const [prBody, setPrBody] = useState('');
  const [prUrl, setPrUrl] = useState<string | null>(null);
  const [checkpointOpen, setCheckpointOpen] = useState(false);
  const [checkpointMessage, setCheckpointMessage] = useState('');
  const checkpoints = useCheckpoints(task.id, checkpointOpen);
  const notesKey = changeArtifact ? `yfy.diff-notes.${task.id}.${changeArtifact.id}` : '';
  const notesLoaded = useRef('');

  useEffect(() => {
    if (!notesKey) {
      setNotes([]);
      notesLoaded.current = '';
      return;
    }
    try {
      setNotes(JSON.parse(localStorage.getItem(notesKey) ?? '[]') as DiffNote[]);
    } catch {
      setNotes([]);
    }
    notesLoaded.current = notesKey;
  }, [notesKey]);

  useEffect(() => {
    if (notesKey && notesLoaded.current === notesKey) {
      localStorage.setItem(notesKey, JSON.stringify(notes));
    }
  }, [notes, notesKey]);

  useEffect(() => {
    if (verifications.length) {
      setTab('review');
      setReviewVersion(verifications[0]!.version);
    }
  }, [verifications.length]);

  useEffect(() => {
    if (verifications.length) {
      setTab('review');
      return;
    }
    if (task.phase === 'confirm') {
      setTab('plan');
      return;
    }
    if (task.phase === 'review' || task.phase === 'done' || task.phase === 'failed') {
      setTab(changes.length ? 'changes' : 'plan');
    }
  }, [task.phase, plans.length, changes.length, verifications.length]);

  useEffect(() => {
    setSelectedFile(null);
    setPlanVersion(null);
    setChangesVersion(null);
  }, [task.id]);

  const conflict = detail.conflicts?.[0] ?? null;
  const conflictFiles = ((conflict?.meta as { files?: string[] } | null)?.files ?? []).filter(Boolean);
  const worktree = detail.runs.find((run) => run.kind === 'build' && run.worktree)?.worktree ?? null;

  const files = (meta?.files ?? []).filter((file) => {
    if (query && !file.path.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });

  return (
    <div className={cn('flex min-h-0 flex-col border-l border-line bg-surface max-lg:fixed max-lg:inset-0 max-lg:z-40 max-lg:w-full max-lg:min-w-0', expanded ? 'fixed inset-0 z-40' : 'w-[46%] min-w-[380px]')}>
      <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-2 scroll-thin">
        {onClose ? (
          <button type="button" className="mr-1 rounded p-1 text-muted lg:hidden" onClick={onClose} aria-label="close">
            <X className="h-4 w-4" />
          </button>
        ) : null}
        <Tabs value={tab} onValueChange={(value) => setTab(value as DocTab)} className="flex items-center">
          <TabsList className="border-0">
            <TabsTrigger value="plan">
              <FileText className="mr-1 inline h-3 w-3" />
              {t('task.plan')}
              {plans.length ? <span className="ml-1 text-[9.5px] text-faint">v{plan?.version ?? 1}</span> : null}
            </TabsTrigger>
            <TabsTrigger value="changes">
              <FileDiff className="mr-1 inline h-3 w-3" />
              {t('task.changes')}
              {changes.length ? <span className="ml-1 text-[9.5px] text-faint">v{changeArtifact?.version ?? 1}</span> : null}
            </TabsTrigger>
            <TabsTrigger value="files">
              <FolderTree className="mr-1 inline h-3 w-3" />
              {t('task.files')}
            </TabsTrigger>
            {verifications.length ? (
              <TabsTrigger value="review">
                <ShieldCheck className="mr-1 inline h-3 w-3" />
                {t('task.reviewFindings')}
                <span className="ml-1 text-[9.5px] text-faint">v{reviewArtifact?.version ?? 1}</span>
              </TabsTrigger>
            ) : null}
          </TabsList>
        </Tabs>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {tab === 'plan' && plans.length > 1 ? (
            <select
              value={plan?.version ?? 1}
              onChange={(event) => setPlanVersion(Number(event.target.value))}
              className="h-6 rounded border border-line bg-canvas px-1 text-[10.5px] text-muted"
            >
              {plans.map((item) => (
                <option key={item.id} value={item.version}>
                  v{item.version}
                </option>
              ))}
            </select>
          ) : null}
          {tab === 'changes' && changes.length > 1 ? (
            <select
              value={changeArtifact?.version ?? 1}
              onChange={(event) => setChangesVersion(Number(event.target.value))}
              className="h-6 rounded border border-line bg-canvas px-1 text-[10.5px] text-muted"
            >
              {changes.map((item) => (
                <option key={item.id} value={item.version}>
                  v{item.version}
                </option>
              ))}
            </select>
          ) : null}
          {tab === 'plan' && plan ? (
            <IconButton className="h-6 w-6" onClick={() => downloadArtifact(plan, `plan-${task.seq}-v${plan.version}.md`)} title={t('task.download')}>
              <Download className="h-3 w-3" />
            </IconButton>
          ) : null}
          {tab === 'review' && verifications.length > 1 ? (
            <select
              value={reviewArtifact?.version ?? 1}
              onChange={(event) => setReviewVersion(Number(event.target.value))}
              className="h-6 rounded border border-line bg-canvas px-1 text-[10.5px] text-muted"
            >
              {verifications.map((item) => (
                <option key={item.id} value={item.version}>
                  v{item.version}
                </option>
              ))}
            </select>
          ) : null}
          <IconButton className="h-6 w-6" onClick={() => setExpanded((value) => !value)} title={t('common.view')}>
            <Expand className="h-3 w-3" />
          </IconButton>
        </div>
      </div>

      {tab === 'changes' && buildRun?.branch ? (
        <div className="flex h-8 shrink-0 items-center gap-2 overflow-x-auto border-b border-line px-2 text-[10.5px] text-faint scroll-thin">
          <GitBranch className="h-3 w-3 text-brand" />
          <span className="font-mono text-muted">{buildRun.branch}</span>
          {buildRun.headSha ? <span className="font-mono">{buildRun.headSha.slice(0, 7)}</span> : null}
          {meta?.repos?.length ? (
            <select
              value={selectedRepo ?? meta.repos[0]?.repoId ?? ''}
              onChange={(event) => {
                setSelectedRepo(event.target.value);
                setSelectedFile(null);
              }}
              className="h-6 shrink-0 rounded border border-line bg-canvas px-1 text-[10.5px] text-muted"
            >
              {meta.repos.map((item) => (
                <option key={item.repoId} value={item.repoId}>{item.name}</option>
              ))}
            </select>
          ) : null}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                void navigator.clipboard.writeText(buildRun.branch ?? '');
                toast.success(t('task.copyBranch'));
              }}
            >
              <Copy className="mr-1 h-3 w-3" />
              {t('task.copyBranch')}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={push.isPending}
              onClick={() =>
                push.mutate(task.id, {
                  onSuccess: () => toast.success(t('task.pushBranchOk')),
                  onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                })
              }
            >
              {t('task.pushBranch')}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                setCommitMessage(`${task.title} (#${task.seq})`);
                setCommitOpen(true);
              }}
            >
              {t('task.commitMessage')}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                setPrTitle(task.title);
                setPrBody(task.spec ?? '');
                setPrOpen(true);
              }}
            >
              {t('task.createPr')}
            </Button>
            {prUrl ? (
              <button type="button" className="text-brand hover:underline" onClick={() => void bridge?.openExternal(prUrl)}>
                PR
              </button>
            ) : null}
            <Button size="xs" variant="ghost" onClick={() => setCheckpointOpen(true)}>
              {t('task.checkpoints')}
            </Button>
          </div>
        </div>
      ) : null}

      {conflict ? (
        <div className="mx-2 mt-2 rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-[11px]">
          <div className="flex items-center gap-1.5 font-medium text-danger">
            <ShieldAlert className="h-3.5 w-3.5" />
            {t('export.conflictTitle')}
          </div>
          <ul className="mt-1 list-disc pl-4 text-ink">
            {conflictFiles.map((file) => (
              <li key={file} className="font-mono text-[10.5px]">
                {file}
              </li>
            ))}
          </ul>
          <div className="mt-1 leading-5 text-faint">{t('export.conflictHint')}</div>
          {worktree && bridge ? (
            <Button variant="secondary" size="xs" className="mt-1.5" onClick={() => void bridge!.openPath(worktree)}>
              {t('export.openWorktree')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {tab === 'plan' ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 scroll-thin">
          {plan ? (
            <>
              <div className="mb-3 flex items-center gap-2 text-[10.5px] text-faint">
                <Badge tone="brand">{t('task.plan')}</Badge>
                <span>v{plan.version}</span>
                <span>·</span>
                <span>{formatRelative(plan.createdAt, language)}</span>
              </div>
              <Markdown content={plan.content} />
            </>
          ) : (
            <EmptyState icon={<FileText className="h-5 w-5" />} title={t('task.noPlan')} hint={t('newTask.planFirstHint')} />
          )}
        </div>
      ) : tab === 'changes' ? (
        <div className="flex min-h-0 flex-1 max-lg:flex-col">
          <div className="flex w-[212px] shrink-0 flex-col border-r border-line max-lg:w-full max-lg:max-h-[32%] max-lg:flex-none max-lg:border-b max-lg:border-r-0">
            <div className="border-b border-line p-1.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-1.5 top-1/2 h-3 w-3 -translate-y-1/2 text-faint" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('task.filterFiles')}
                  className="h-6 pl-6 text-[10.5px]"
                />
              </div>
            </div>
            <div className="border-b border-line px-2 py-1.5 text-[10px] text-faint">
              {meta ? t('task.changesSummary', { files: meta.files.length, additions: meta.additions, deletions: meta.deletions }) : '—'}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-1 scroll-thin">
              <button
                type="button"
                onClick={() => setSelectedFile(null)}
                className={cn(
                  'mb-0.5 flex w-full items-center gap-1.5 rounded-md px-1.5 py-[3px] text-left text-[11px]',
                  selectedFile === null ? 'bg-raised text-ink' : 'text-muted hover:bg-raised/60',
                )}
              >
                <Filter className="h-3 w-3" />
                {t('common.all')}
              </button>
              {files.map((file) => (
                <FileRow key={file.path} file={file} active={selectedFile === file.path} onSelect={() => setSelectedFile(file.path)} />
              ))}
            </div>
          </div>

          <div className="min-w-0 flex-1 overflow-auto scroll-thin">
            {!changeArtifact ? (
              <EmptyState icon={<FileDiff className="h-5 w-5" />} title={t('task.noChanges')} />
            ) : diff.isLoading ? (
              <div className="flex h-24 items-center justify-center">
                <Spinner className="text-muted" />
              </div>
            ) : diff.data?.patch ? (
              <>
                {diff.data.truncated ? (
                  <div className="border-b border-waiting/30 bg-waiting/10 px-3 py-1 text-[10.5px] text-waiting">{t('task.diffTooLarge')}</div>
                ) : null}
                <DiffView
                  patch={diff.data.patch}
                  notes={notes}
                  onAdd={(note) => setNotes((current) => [...current, { ...note, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }])}
                  onRemove={(id) => setNotes((current) => current.filter((note) => note.id !== id))}
                />
              </>
            ) : (
              <EmptyState title={t('task.diffEmpty')} />
            )}
            {notes.length ? (
              <div className="sticky bottom-0 flex items-center gap-2 border-t border-line bg-surface px-3 py-2 text-[10.5px] text-faint">
                <span>
                  {notes.length} {t('task.diffNotes')}
                </span>
                <button type="button" className="hover:text-danger" onClick={() => setNotes([])}>
                  {t('task.clearAnnotations')}
                </button>
                <Button
                  size="xs"
                  variant="primary"
                  className="ml-auto"
                  disabled={!onSendFeedback}
                  onClick={() => {
                    const text = `请根据以下 diff 批注修改：\n${notes.map((note) => `- ${note.file}:${note.line} (${note.side}) ${note.text}`).join('\n')}`;
                    onSendFeedback?.(text);
                    toast.success(t('task.annotationsSent'));
                  }}
                >
                  {t('task.sendAnnotations')}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : tab === 'files' ? (
        <Suspense fallback={<div className="flex h-full items-center justify-center"><Spinner /></div>}>
          <FileExplorer taskId={task.id} />
        </Suspense>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 scroll-thin">
          {reviewArtifact ? (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2 text-[10.5px] text-faint">
                <Badge tone={reviewMeta.verdict === 'pass' ? 'success' : 'waiting'}>
                  {reviewMeta.verdict === 'pass' ? 'PASS' : 'REVISE'}
                </Badge>
                <span className="text-ink">{String(reviewMeta.reviewer ?? '评审官')}</span>
                <span>·</span>
                <span>{reviewMeta.source === 'llm' ? '模型评审' : '规则评审'}</span>
                <span>·</span>
                <span>{formatRelative(reviewArtifact.createdAt, language)}</span>
              </div>
              <Markdown content={reviewArtifact.content} />
            </>
          ) : (
            <EmptyState icon={<ShieldCheck className="h-5 w-5" />} title={t('task.noReview')} />
          )}
        </div>
      )}

      <Dialog open={checkpointOpen} onOpenChange={setCheckpointOpen}>
        <DialogContent
          title={t('task.checkpoints')}
          description={t('task.checkpointHint')}
          width="w-[560px]"
          footer={
            <Button variant="ghost" size="sm" onClick={() => setCheckpointOpen(false)}>
              {t('common.close')}
            </Button>
          }
        >
          <div className="space-y-3">
            <div className="flex items-center gap-1.5">
              <Input
                value={checkpointMessage}
                onChange={(event) => setCheckpointMessage(event.target.value)}
                placeholder={t('task.checkpointPlaceholder')}
              />
              <Button
                variant="secondary"
                size="sm"
                className="shrink-0 whitespace-nowrap"
                disabled={createCheckpoint.isPending}
                onClick={() =>
                  createCheckpoint.mutate(
                    { id: task.id, message: checkpointMessage.trim() || 'checkpoint' },
                    {
                      onSuccess: () => {
                        setCheckpointMessage('');
                        toast.success(t('task.checkpointCreated'));
                      },
                      onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                    },
                  )
                }
              >
                {t('task.createCheckpoint')}
              </Button>
            </div>
            <div className="max-h-[280px] space-y-1 overflow-y-auto scroll-thin">
              {checkpoints.data?.checkpoints.length ? (
                checkpoints.data.checkpoints.map((checkpoint) => (
                  <div key={checkpoint.id} className="flex items-center gap-2 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-[11px]">
                    <span className="min-w-0 flex-1 truncate text-ink">{checkpoint.message}</span>
                    <span className="font-mono text-[10px] text-faint">{checkpoint.sha.slice(0, 7)}</span>
                    <span className="text-[10px] text-faint">{formatRelative(checkpoint.createdAt, language)}</span>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={restoreCheckpoint.isPending}
                      onClick={() =>
                        restoreCheckpoint.mutate(
                          { id: task.id, checkpointId: checkpoint.id },
                          {
                            onSuccess: () => toast.success(t('task.checkpointRestored')),
                            onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                          },
                        )
                      }
                    >
                      {t('task.restoreCheckpoint')}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={rewindTask.isPending}
                      onClick={() =>
                        rewindTask.mutate(
                          { id: task.id, checkpointId: checkpoint.id },
                          {
                            onSuccess: () => toast.success(t('task.rewound')),
                            onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                          },
                        )
                      }
                    >
                      {t('task.rewind')}
                    </Button>
                  </div>
                ))
              ) : (
                <div className="py-3 text-center text-[11px] text-faint">{t('task.noCheckpoints')}</div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={commitOpen} onOpenChange={setCommitOpen}>
        <DialogContent
          title={t('task.commitMessage')}
          description={t('task.commitMessageHint')}
          width="w-[520px]"
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setCommitOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={!commitMessage.trim() || amend.isPending}
                onClick={() =>
                  amend.mutate(
                    { id: task.id, message: commitMessage.trim() },
                    {
                      onSuccess: () => {
                        setCommitOpen(false);
                        toast.success(t('task.commitMessageSaved'));
                      },
                      onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                    },
                  )
                }
              >
                {t('common.save')}
              </Button>
            </>
          }
        >
          <Field label={t('task.commitMessage')}>
            <textarea
              value={commitMessage}
              onChange={(event) => setCommitMessage(event.target.value)}
              className="h-24 w-full resize-none rounded-lg border border-line bg-canvas px-2.5 py-2 font-mono text-[12px] text-ink outline-none"
            />
          </Field>
        </DialogContent>
      </Dialog>

      <Dialog open={prOpen} onOpenChange={setPrOpen}>
        <DialogContent
          title={t('task.createPr')}
          description={t('task.prHint')}
          width="w-[560px]"
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setPrOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={!prTitle.trim() || createPr.isPending}
                onClick={() =>
                  createPr.mutate(
                    { id: task.id, title: prTitle.trim(), body: prBody },
                    {
                      onSuccess: (result) => {
                        setPrUrl(result.url);
                        setPrOpen(false);
                        void bridge?.openExternal(result.url);
                        toast.success(t('task.prCreated', { number: result.number }));
                      },
                      onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                    },
                  )
                }
              >
                {createPr.isPending ? <Spinner size={12} /> : null}
                {t('task.createPr')}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <Field label={t('task.prTitle')}>
              <Input value={prTitle} onChange={(event) => setPrTitle(event.target.value)} />
            </Field>
            <Field label={t('task.prBody')}>
              <textarea
                value={prBody}
                onChange={(event) => setPrBody(event.target.value)}
                className="h-32 w-full resize-none rounded-lg border border-line bg-canvas px-2.5 py-2 text-[12px] text-ink outline-none"
              />
            </Field>
          </div>
        </DialogContent>
      </Dialog>

      {expanded ? (
        <button type="button" onClick={() => setExpanded(false)} className="absolute right-3 top-3 rounded-md bg-raised p-1 text-muted">
          <X className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  );
}

export function PlanBadge({ task, detail }: { task: Task; detail: TaskDetail }) {
  const t = useT();
  void task;
  void detail;
  return <Badge tone="brand">{t('task.plan')}</Badge>;
}

export { Button };
