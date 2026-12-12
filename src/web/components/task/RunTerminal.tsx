import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, FolderOpen, TerminalSquare, X } from 'lucide-react';
import type { Run, Task } from '../../../shared/types';
import type { LiveEvent } from '../../store/events';
import { useT } from '../../i18n';
import { ShellTerminal } from './ShellTerminal';
import { toast } from 'sonner';

function eventLine(event: LiveEvent): { text: string; tone: string } | null {
  const payload = event.payload ?? {};
  switch (event.type) {
    case 'run.log':
      return { text: String(payload.text ?? ''), tone: 'text-slate-300' };
    case 'run.text':
      return { text: String(payload.text ?? ''), tone: 'text-slate-100' };
    case 'run.thinking':
      return { text: `· ${String(payload.text ?? '')}`, tone: 'text-slate-500 italic' };
    case 'run.tool': {
      const name = String(payload.name ?? payload.tool ?? 'tool');
      const args = payload.args ?? payload.input;
      const extra = args ? JSON.stringify(args).slice(0, 400) : String(payload.detail ?? '');
      const detail = extra ? ` ${extra}` : '';
      return { text: `→ ${name}${detail}`, tone: 'text-brand' };
    }
    case 'run.start':
      return { text: '● 会话开始', tone: 'text-success' };
    case 'run.end':
      return { text: `■ 会话结束（${String(payload.status ?? '')}）`, tone: 'text-slate-400' };
    case 'run.error':
      return { text: `✕ ${String(payload.message ?? 'error')}`, tone: 'text-danger' };
    default:
      return null;
  }
}

function stamp(at: number): string {
  const date = new Date(at);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** Orca-style live agent terminal for the current run. */
export function RunTerminal({
  open,
  onClose,
  events,
  run,
  task,
  shellCwd,
}: {
  open: boolean;
  onClose: () => void;
  events: LiveEvent[];
  run: Run | null;
  task: Task;
  shellCwd?: string | null;
}) {
  const t = useT();
  const [mode, setMode] = useState<'agent' | 'shell'>('agent');
  const bottomRef = useRef<HTMLDivElement>(null);
  const lines = useMemo(
    () => events.map((event) => ({ event, line: eventLine(event) })).filter((item) => item.line !== null),
    [events],
  );

  useEffect(() => {
    if (open) bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [open, lines.length]);

  if (!open) return null;

  const plain = lines.map((item) => `${stamp(item.event.at)}  ${item.line!.text}`).join('\n');
  const worktree = run?.worktree ?? null;

  return (
    <section className="flex h-[280px] shrink-0 flex-col border-t border-line bg-[#0b0f17]">
      <header className="flex h-8 shrink-0 items-center gap-2 border-b border-white/5 px-3 text-[10.5px] text-slate-400">
        <TerminalSquare className="h-3.5 w-3.5 text-brand" />
        <span className="text-slate-200">{t('task.terminal')}</span>
        <div className="ml-2 flex items-center gap-0.5 rounded border border-white/10 p-0.5">
          <button
            type="button"
            className={`rounded px-1.5 py-0.5 text-[10px] ${mode === 'agent' ? 'bg-white/10 text-slate-100' : 'text-slate-500 hover:text-slate-300'}`}
            onClick={() => setMode('agent')}
          >
            {t('task.agentOutput')}
          </button>
          <button
            type="button"
            className={`rounded px-1.5 py-0.5 text-[10px] ${mode === 'shell' ? 'bg-white/10 text-slate-100' : 'text-slate-500 hover:text-slate-300'}`}
            onClick={() => setMode('shell')}
          >
            {t('task.shell')}
          </button>
        </div>
        {run ? (
          <span className="font-mono text-[10px] text-slate-500">
            {run.runtime} · {task.title}
          </span>
        ) : null}
        {worktree ? <span className="hidden min-w-0 truncate font-mono text-[10px] text-slate-600 md:inline">{worktree}</span> : null}
        <div className="ml-auto flex items-center gap-1">
          {mode === 'agent' ? (
            <button
              type="button"
              className="rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-white/5 hover:text-slate-200"
              onClick={async () => {
                await navigator.clipboard.writeText(plain).catch(() => undefined);
                toast.success(t('common.copied'));
              }}
            >
              <Copy className="mr-1 inline h-3 w-3" />
              {t('common.copy')}
            </button>
          ) : null}
          {worktree ? (
            <button
              type="button"
              className="rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-white/5 hover:text-slate-200"
              onClick={() => void window.yfy?.openPath?.(worktree)}
            >
              <FolderOpen className="mr-1 inline h-3 w-3" />
              {t('task.openWorktree')}
            </button>
          ) : null}
          <button type="button" className="rounded p-1 text-slate-500 hover:bg-white/5 hover:text-slate-200" onClick={onClose} aria-label={t('common.close')}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>
      {mode === 'shell' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <ShellTerminal id={`task-${task.id}`} cwd={shellCwd ?? null} />
        </div>
      ) : (
      <div className="min-h-0 flex-1 overflow-auto px-3 py-2 font-mono text-[11px] leading-5 scroll-thin">
        {lines.length === 0 ? (
          <div className="text-slate-500">{run ? t('task.terminalWaiting') : t('task.terminalEmpty')}</div>
        ) : (
          lines.map((item, index) => (
            <div key={`${item.event.at}-${index}`} className="flex gap-2">
              <span className="shrink-0 text-slate-600">{stamp(item.event.at)}</span>
              <span className={`whitespace-pre-wrap break-words ${item.line!.tone}`}>{item.line!.text}</span>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>
      )}
    </section>
  );
}
