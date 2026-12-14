import { useState } from 'react';
import { RefreshCw, RotateCw, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { useT } from '../i18n';
import { checkForUpdate, downloadUpdate, installUpdate, updateSupported, useUpdateState } from '../lib/updates';
import { Button } from './ui';

function formatTime(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString();
}

/**
 * Settings card: the manual counterpart to the banner. Always visible in the
 * desktop shell (even when up to date) so "check now" is discoverable.
 */
export function UpdatePanel() {
  const t = useT();
  const state = useUpdateState();
  const [busy, setBusy] = useState(false);

  // Browser form: no installer means no update section worth showing in Settings.
  if (!updateSupported()) return null;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const status = (() => {
    switch (state.phase) {
      case 'disabled':
        return { tone: 'text-faint', text: t('update.disabled') };
      case 'checking':
        return { tone: 'text-muted', text: t('update.checking') };
      case 'none':
        return { tone: 'text-muted', text: t('update.upToDate') };
      case 'available':
        return { tone: 'text-ink', text: t('update.available', { version: state.latestVersion ?? '' }) };
      case 'downloading':
        return { tone: 'text-ink', text: `${t('update.downloading')} · ${Math.round(state.progress)}%` };
      case 'downloaded':
        return { tone: 'text-ink', text: t('update.ready', { version: state.latestVersion ?? '' }) };
      case 'error':
        return { tone: 'text-danger', text: t('update.failed', { message: state.error ?? '' }) };
      default:
        return { tone: 'text-faint', text: '' };
    }
  })();

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-2">
        <Sparkles className="h-3.5 w-3.5 text-brand" />
        <h2 className="text-[13px] font-semibold text-ink">{t('update.section')}</h2>
        <span className="ml-auto font-mono text-[10.5px] text-faint">v{state.currentVersion || '—'}</span>
      </div>
      <p className="mt-1.5 text-[11px] leading-5 text-faint">{t('update.hint')}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className={`min-w-0 flex-1 truncate text-[11.5px] ${status.tone}`}>{status.text}</span>
        {state.phase === 'available' ? (
          <Button size="xs" variant="primary" disabled={busy} onClick={() => void run(() => downloadUpdate())}>
            {t('update.download')}
          </Button>
        ) : null}
        {state.phase === 'downloaded' ? (
          <Button size="xs" variant="primary" disabled={busy} onClick={() => void run(() => installUpdate())}>
            <RotateCw className="h-3 w-3" />
            {t('update.restart')}
          </Button>
        ) : null}
        <Button
          size="xs"
          variant="secondary"
          disabled={busy || !updateSupported() || state.phase === 'checking' || state.phase === 'downloading'}
          onClick={() => void run(() => checkForUpdate())}
        >
          <RefreshCw className="h-3 w-3" />
          {state.phase === 'checking' ? t('update.checking') : t('update.check')}
        </Button>
      </div>
      {state.checkedAt ? (
        <div className="mt-2 text-[10.5px] text-faint">{t('update.checkedAt', { time: formatTime(state.checkedAt) })}</div>
      ) : null}
      {state.phase === 'downloaded' ? <div className="mt-1 text-[10.5px] text-faint">{t('update.readyHint')}</div> : null}
    </section>
  );
}
