import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { useT } from '../../i18n';

/** Interactive local shell for a task worktree (desktop only). */
export function ShellTerminal({ id, cwd }: { id: string; cwd: string | null }) {
  const t = useT();
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!cwd || !window.yfy?.terminalStart || !hostRef.current) return;
    const term = new Terminal({
      fontSize: 11,
      fontFamily: 'Consolas, "Cascadia Mono", monospace',
      cursorBlink: true,
      theme: { background: '#0b0f17', foreground: '#d7e0ea', cursor: '#34d3b4', selectionBackground: '#264f78' },
      convertEol: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    const resize = () => {
      try {
        fit.fit();
      } catch {
        // container hidden
      }
    };
    window.requestAnimationFrame(resize);
    window.addEventListener('resize', resize);
    term.focus();

    const offData = window.yfy.onTerminalData?.((payload) => {
      if (payload.id === id) term.write(payload.data);
    });
    const offExit = window.yfy.onTerminalExit?.((payload) => {
      if (payload.id === id) term.writeln(`\r\n[process exited ${payload.code ?? ''}]`);
    });
    const subscription = term.onData((data) => {
      void window.yfy?.terminalWrite?.(id, data);
    });

    void window.yfy.terminalStart(id, cwd).then((result) => {
      if (!result.ok) term.writeln(`\r\n[shell] ${result.error ?? '无法启动终端'}`);
    });

    return () => {
      subscription.dispose();
      offData?.();
      offExit?.();
      void window.yfy?.terminalKill?.(id);
      term.dispose();
      window.removeEventListener('resize', resize);
    };
  }, [id, cwd]);

  if (!cwd) {
    return <div className="px-3 py-3 text-[11px] text-slate-500">{t('task.shellHint')}</div>;
  }
  if (!window.yfy?.terminalStart) {
    return <div className="px-3 py-3 text-[11px] text-slate-500">{t('task.shellDesktopOnly')}</div>;
  }
  return <div ref={hostRef} className="h-full w-full px-2 py-1" />;
}
