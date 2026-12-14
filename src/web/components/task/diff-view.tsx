import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { useT } from '../../i18n';
import { Button, cn } from '../ui';

export interface DiffRow {
  kind: 'add' | 'del' | 'ctx' | 'hunk' | 'meta';
  text: string;
  oldNo: number | null;
  newNo: number | null;
  file: string | null;
}

export interface DiffNote {
  id: string;
  file: string;
  line: number;
  side: 'old' | 'new';
  text: string;
}

export function parseUnified(patch: string): DiffRow[] {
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
    if (
      raw.startsWith('diff --git') ||
      raw.startsWith('index ') ||
      raw.startsWith('--- ') ||
      raw.startsWith('+++ ') ||
      raw.startsWith('new file') ||
      raw.startsWith('deleted file') ||
      raw.startsWith('similarity') ||
      raw.startsWith('rename ')
    ) {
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

export function DiffView({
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
        const rowNotes = line ? notes.filter((note) => note.file === file && note.line === line && note.side === side) : [];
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
              <span className="w-9 shrink-0 select-none border-r border-line/40 pr-1 text-right text-[9.5px] text-faint/60">{row.oldNo ?? ''}</span>
              <span className="w-9 shrink-0 select-none border-r border-line/40 pr-1 text-right text-[9.5px] text-faint/60">{row.newNo ?? ''}</span>
              <span className={cn('w-4 shrink-0 select-none pl-1', row.kind === 'add' ? 'text-success' : row.kind === 'del' ? 'text-danger' : 'text-transparent')}>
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
              <span className={cn('whitespace-pre pr-4', row.kind === 'add' && 'text-success/90', row.kind === 'del' && 'text-danger/90')}>{row.text || ' '}</span>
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