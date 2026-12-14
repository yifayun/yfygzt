import { useEffect, useMemo, useState } from 'react';
import { FileDiff, History, RotateCcw, Search, Undo2 } from 'lucide-react';
import type { ChangeFile, Task } from '../../../shared/types';
import { useCheckpointDiff, useCheckpoints, useCreateCheckpoint, useRestoreCheckpoint, useRestoreCheckpointFile, useRewindTask } from '../../lib/hooks';
import { useT } from '../../i18n';
import { useAppStore } from '../../store/app';
import { Button, EmptyState, Input, Spinner, cn } from '../ui';
import { formatRelative } from '../../lib/format';
import { DiffView } from './diff-view';
import { toast } from 'sonner';

function statusLetter(status: ChangeFile['status']): string {
  if (status === 'added') return 'A';
  if (status === 'deleted') return 'D';
  if (status === 'renamed') return 'R';
  if (status === 'binary') return 'B';
  return 'M';
}

export function CheckpointPanel({ task, onSendFeedback }: { task: Task; onSendFeedback?: (text: string) => void }) {
  const t = useT();
  const language = useAppStore((state) => state.language);
  const checkpoints = useCheckpoints(task.id, true);
  const createCheckpoint = useCreateCheckpoint();
  const restoreCheckpoint = useRestoreCheckpoint();
  const restoreFile = useRestoreCheckpointFile();
  const rewindTask = useRewindTask();

  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const list = checkpoints.data?.checkpoints ?? [];

  useEffect(() => {
    if (!selected && list.length) setSelected(list[0]!.id);
    if (selected && list.length && !list.some((item) => item.id === selected)) setSelected(list[0]!.id);
  }, [list, selected]);

  useEffect(() => {
    setSelectedFile(null);
  }, [selected]);

  const diff = useCheckpointDiff(task.id, selected, selectedFile, null);
  const files = useMemo(() => {
    const all = diff.data?.meta.files ?? [];
    if (!query.trim()) return all;
    const needle = query.trim().toLowerCase();
    return all.filter((file) => file.path.toLowerCase().includes(needle));
  }, [diff.data?.meta.files, query]);

  const relative = (value: number) => formatRelative(value, language);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-3 py-2">
        <Input value={message} onChange={(event) => setMessage(event.target.value)} placeholder={t('task.checkpointPlaceholder')} className="h-7 text-[11px]" />
        <Button
          variant="secondary"
          size="sm"
          className="shrink-0 whitespace-nowrap"
          disabled={createCheckpoint.isPending}
          onClick={() =>
            createCheckpoint.mutate(
              { id: task.id, message: message.trim() || 'checkpoint' },
              {
                onSuccess: (data) => {
                  setMessage('');
                  setSelected(data.checkpoint.id);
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

      {checkpoints.isError ? (
        <div className="m-2 rounded-lg border border-danger/30 bg-danger/5 px-2.5 py-1.5 text-[11px] text-danger">
          {(checkpoints.error as Error).message}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 max-lg:flex-col">
        <div className="flex w-[236px] shrink-0 flex-col border-r border-line max-lg:w-full max-lg:max-h-[26%] max-lg:border-b max-lg:border-r-0">
          <div className="min-h-0 flex-1 overflow-y-auto p-1 scroll-thin">
            {list.length ? (
              list.map((checkpoint) => (
                <button
                  key={checkpoint.id}
                  type="button"
                  onClick={() => setSelected(checkpoint.id)}
                  className={cn(
                    'mb-0.5 flex w-full flex-col gap-0.5 rounded-md px-2 py-1 text-left text-[11px]',
                    selected === checkpoint.id ? 'bg-raised text-ink' : 'text-muted hover:bg-raised/60 hover:text-ink',
                  )}
                >
                  <span className="flex w-full items-center gap-1.5">
                    <History className="h-3 w-3 shrink-0 text-brand" />
                    <span className="min-w-0 flex-1 truncate">{checkpoint.message || '—'}</span>
                  </span>
                  <span className="flex w-full items-center gap-1.5 pl-[18px] text-[9.5px] text-faint">
                    <span className="font-mono">{checkpoint.sha.slice(0, 7)}</span>
                    <span>{relative(checkpoint.createdAt)}</span>
                    {checkpoint.repos?.length ? <span>· {checkpoint.repos.join(', ')}</span> : null}
                  </span>
                </button>
              ))
            ) : (
              <div className="px-2 py-4 text-center text-[11px] text-faint">{t('task.noCheckpoints')}</div>
            )}
          </div>
          <div className="shrink-0 border-t border-line p-1.5">
            <Button
              variant="ghost"
              size="xs"
              className="w-full"
              disabled={rewindTask.isPending || !selected}
              onClick={() =>
                rewindTask.mutate(
                  { id: task.id, checkpointId: selected ?? undefined },
                  {
                    onSuccess: () => toast.success(t('task.rewound')),
                    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                  },
                )
              }
            >
              <RotateCcw className="mr-1 h-3 w-3" />
              {t('task.rewind')}
            </Button>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-2 py-1.5">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-1.5 top-1/2 h-3 w-3 -translate-y-1/2 text-faint" />
              <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('task.filterFiles')} className="h-6 pl-6 text-[10.5px]" />
            </div>
            {diff.data ? (
              <span className="shrink-0 text-[10px] text-faint">
                {t('task.changesSummary', {
                  files: diff.data.meta.files.length,
                  additions: diff.data.meta.additions,
                  deletions: diff.data.meta.deletions,
                })}
              </span>
            ) : null}
            <Button
              size="xs"
              variant="secondary"
              disabled={restoreCheckpoint.isPending || !selected}
              onClick={() => {
                if (!selected) return;
                restoreCheckpoint.mutate(
                  { id: task.id, checkpointId: selected },
                  {
                    onSuccess: () => toast.success(t('task.checkpointRestored')),
                    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                  },
                );
              }}
            >
              {t('task.restoreCheckpoint')}
            </Button>
          </div>

          {selected ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-1 scroll-thin">
              {files.map((file) => (
                <div
                  key={file.path}
                  className={cn(
                    'group flex items-center gap-1.5 rounded-md px-1.5 py-[3px] text-[11px]',
                    selectedFile === file.path ? 'bg-raised text-ink' : 'text-muted hover:bg-raised/60',
                  )}
                >
                  <span
                    className={cn(
                      'w-3 shrink-0 font-mono text-[10px]',
                      file.status === 'added'
                        ? 'text-success'
                        : file.status === 'deleted'
                          ? 'text-danger'
                          : file.status === 'renamed'
                            ? 'text-review'
                            : 'text-muted',
                    )}
                  >
                    {statusLetter(file.status)}
                  </span>
                  <button type="button" className="min-w-0 flex-1 truncate text-left" title={file.path} onClick={() => setSelectedFile(file.path)}>
                    {file.path.split('/').slice(-2).join('/')}
                  </button>
                  <span className="shrink-0 font-mono text-[9.5px] text-faint">
                    {file.additions ? <span className="text-success">+{file.additions}</span> : null}
                    {file.deletions ? <span className="text-danger"> −{file.deletions}</span> : null}
                  </span>
                  <button
                    type="button"
                    title={t('task.restoreFile')}
                    className="shrink-0 text-faint opacity-0 hover:text-brand group-hover:opacity-100"
                    disabled={restoreFile.isPending}
                    onClick={() =>
                      restoreFile.mutate(
                        { id: task.id, checkpointId: selected, file: file.path },
                        {
                          onSuccess: (data) => {
                            setSelectedFile(null);
                            toast.success(data.action === 'removed' ? t('task.restoreFileRemoved', { file: data.path }) : t('task.restoreFileRestored', { file: data.path }));
                          },
                          onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                        },
                      )
                    }
                  >
                    <Undo2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
              {!files.length ? <div className="px-2 py-4 text-center text-[11px] text-faint">{t('task.checkpointDiffEmpty')}</div> : null}
            </div>
          ) : (
            <EmptyState icon={<History className="h-5 w-5" />} title={t('task.noCheckpoints')} hint={t('task.checkpointHint')} />
          )}

          <div className="min-h-0 flex-[1.4] overflow-auto border-t border-line scroll-thin">
            {diff.isLoading && selected ? (
              <div className="flex h-24 items-center justify-center">
                <Spinner className="text-muted" />
              </div>
            ) : diff.isError ? (
              <div className="m-2 rounded-lg border border-danger/30 bg-danger/5 px-2.5 py-1.5 text-[11px] text-danger">
                {(diff.error as Error).message}
              </div>
            ) : diff.data?.patch ? (
              <>
                {diff.data.truncated ? (
                  <div className="border-b border-waiting/30 bg-waiting/10 px-3 py-1 text-[10.5px] text-waiting">{t('task.diffTooLarge')}</div>
                ) : null}
                {onSendFeedback ? (
                  <button
                    type="button"
                    className="w-full border-b border-line px-3 py-1 text-left text-[10.5px] text-brand hover:underline"
                    onClick={() =>
                      onSendFeedback(
                        `请把下面这些文件恢复到检查点状态（当前与检查点的差异）：\n${(diff.data?.meta.files ?? [])
                          .map((file) => `- ${file.path} (${file.status})`)
                          .join('\n')}`,
                      )
                    }
                  >
                    {t('task.sendDiffToAgent')}
                  </button>
                ) : null}
                <DiffView patch={diff.data.patch} notes={[]} onAdd={() => undefined} onRemove={() => undefined} />
              </>
            ) : selected ? (
              <EmptyState icon={<FileDiff className="h-5 w-5" />} title={t('task.checkpointDiffEmpty')} />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}