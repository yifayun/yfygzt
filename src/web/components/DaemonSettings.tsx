import { useState } from 'react';
import { Cpu, RefreshCw, Trash2 } from 'lucide-react';
import { useCreateDaemonToken, useDaemons, useDeleteDaemon } from '../lib/hooks';
import { useT } from '../i18n';
import { Badge, Button, Spinner } from './ui';
import { toast } from 'sonner';

export function DaemonSettings() {
  const t = useT();
  const daemons = useDaemons();
  const create = useCreateDaemonToken();
  const remove = useDeleteDaemon();
  const [token, setToken] = useState('');
  const endpoint = `${window.location.origin}/api/daemons/register`;

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-2">
        <Cpu className="h-3.5 w-3.5 text-brand" />
        <h2 className="text-[13px] font-semibold text-ink">{t('settings.daemons')}</h2>
        <span className="rounded-full bg-raised px-1.5 py-[1px] text-[9px] text-faint">{daemons.data?.workers.length ?? 0}</span>
        <Button
          variant="secondary"
          size="xs"
          className="ml-auto"
          disabled={create.isPending}
          onClick={() => create.mutate(undefined, { onSuccess: (result) => setToken(result.token), onError: (error) => toast.error(error.message) })}
        >
          <RefreshCw className="mr-1 h-3 w-3" />
          {t('settings.daemonToken')}
        </Button>
      </div>
      <p className="mt-1.5 text-[11px] text-faint">{t('settings.daemonsHint')}</p>
      {token ? <div className="mt-2 break-all rounded-lg border border-brand/30 bg-brand/[0.06] p-2 font-mono text-[10.5px] text-brand">{token}</div> : null}
      <div className="mt-2 rounded-lg bg-canvas px-2.5 py-2 font-mono text-[10px] text-muted">
        POST {endpoint}
        <br />
        x-yfy-daemon-token: &lt;token&gt;
        <br />
        {'{"name":"builder-1","hostname":"mac-mini","runtimes":{"claude":"/usr/local/bin/claude"},"concurrency":2}'}
      </div>
      <div className="mt-2 space-y-1">
        {daemons.isLoading ? (
          <div className="flex h-12 items-center justify-center"><Spinner /></div>
        ) : (daemons.data?.workers ?? []).length ? (
          daemons.data!.workers.map((worker) => (
            <div key={worker.id} className="flex items-center gap-2 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-[11px]">
              <span className="text-ink">{worker.name}</span>
              <span className="text-[10px] text-faint">{worker.hostname}</span>
              <span className="text-[10px] text-faint">×{worker.concurrency}</span>
              {Object.keys(worker.runtimes).length ? <Badge tone="brand">{Object.keys(worker.runtimes).length} runtimes</Badge> : null}
              <span className="ml-auto text-[10px] text-faint">{new Date(worker.lastSeen).toLocaleTimeString()}</span>
              <button type="button" className="text-faint hover:text-danger" onClick={() => remove.mutate(worker.id)}>
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))
        ) : (
          <div className="text-[10.5px] text-faint">{t('settings.noDaemons')}</div>
        )}
      </div>
    </section>
  );
}
