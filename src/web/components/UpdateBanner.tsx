import { useState } from 'react';
import { ArrowUpCircle, Download, RotateCw, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { shouldPrompt } from '../../shared/update';
import { useT } from '../i18n';
import { checkForUpdate, downloadUpdate, installUpdate, skipUpdate, updateSupported, useUpdateState } from '../lib/updates';
import { Button } from './ui';

/**
 * A thin strip above the routed page. Only the desktop build can self-update, so
 * the browser form renders nothing at all rather than a permanently disabled
 * notice.
 */
export function UpdateBanner() {
  const t = useT();
  const state = useUpdateState();
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!updateSupported()) return null;
  const visible =
    state.phase === 'downloading' ||
    (state.phase === 'downloaded' && hiddenFor !== state.latestVersion) ||
    (state.phase === 'available' && shouldPrompt(state) && hiddenFor !== state.latestVersion);
  if (!visible) return null;

  const run = async (action: () => Promise<unknown>, failure: string) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(`${failure} ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shrink-0 border-b border-brand/25 bg-brand/[0.07] px-4 py-2">
      <div className="mx-auto flex w-full max-w-[1100px] items-center gap-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand">
          {state.phase === 'downloaded' ? <RotateCw className="h-3.5 w-3.5" /> : state.phase === 'downloading' ? <Download className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[12px] text-ink">
            <span className="truncate">
              {state.phase === 'downloading'
                ? `${t('update.downloading')} · ${Math.round(state.progress)}%`
                : state.phase === 'downloaded'
                  ? t('update.ready', { version: state.latestVersion ?? '' })
                  : t('update.available', { version: state.latestVersion ?? '' })}
            </span>
            {state.phase !== 'downloading' ? (
              <span className="hidden truncate text-[11px] text-faint sm:inline">
                {state.phase === 'downloaded' ? t('update.readyHint') : t('update.availableHint', { current: state.currentVersion })}
              </span>
            ) : null}
          </div>
          {state.phase === 'downloading' ? (
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full bg-brand transition-[width] duration-300" style={{ width: `${Math.max(2, state.progress)}%` }} />
            </div>
          ) : null}
          {state.notes && state.phase !== 'downloading' ? (
            <div className="mt-0.5 truncate text-[10.5px] text-faint">{state.notes.split('\n')[0]}</div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {state.phase === 'available' ? (
            <>
              <Button
                size="xs"
                variant="primary"
                disabled={busy}
                onClick={() => void run(() => downloadUpdate(), t('update.failed', { message: '' }))}
              >
                <ArrowUpCircle className="h-3 w-3" />
                {t('update.download')}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setHiddenFor(state.latestVersion);
                  void skipUpdate();
                }}
              >
                {t('update.skip')}
              </Button>
            </>
          ) : null}
          {state.phase === 'downloaded' ? (
            <>
              <Button size="xs" variant="primary" disabled={busy} onClick={() => void run(() => installUpdate(), t('update.failed', { message: '' }))}>
                <RotateCw className="h-3 w-3" />
                {t('update.restart')}
              </Button>
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => setHiddenFor(state.latestVersion)}>
                {t('update.later')}
              </Button>
            </>
          ) : null}
          {state.phase === 'available' ? (
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => void run(() => checkForUpdate(), t('update.failed', { message: '' }))}
              title={t('update.check')}
            >
              <RotateCw className="h-3 w-3" />
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
