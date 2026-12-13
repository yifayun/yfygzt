import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useConnectorConfig, useConnectorItems, useCreateTask } from '../lib/hooks';
import { useT } from '../i18n';
import { Button, Dialog, DialogContent, EmptyState, Spinner, cn } from './ui';
import { toast } from 'sonner';

export function ConnectorDrawer({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const [provider, setProvider] = useState<'linear' | 'jira'>('linear');
  const config = useConnectorConfig();
  const items = useConnectorItems(provider, open);
  const createTask = useCreateTask();
  const projectId = config.data?.projectId ?? '';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('settings.browseConnectors')} width="w-[640px]">
        <div className="mb-2 flex items-center gap-1">
          {(['linear', 'jira'] as const).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setProvider(item)}
              className={cn('rounded-md px-2 py-1 text-[11px]', provider === item ? 'bg-raised text-ink' : 'text-faint hover:text-ink')}
            >
              {item === 'linear' ? 'Linear' : 'Jira'}
            </button>
          ))}
          <span className="ml-auto text-[10px] text-faint">{t('settings.browseConnectorsHint')}</span>
        </div>

        {!projectId ? <div className="mb-2 rounded-lg border border-waiting/30 bg-waiting/5 p-2 text-[11px] text-waiting">{t('settings.connectorProjectFirst')}</div> : null}

        {items.isLoading ? (
          <div className="flex h-24 items-center justify-center"><Spinner /></div>
        ) : items.data?.error ? (
          <div className="rounded-lg border border-danger/30 bg-danger/5 p-2 text-[11px] text-danger">{items.data.error}</div>
        ) : (items.data?.items ?? []).length ? (
          <div className="max-h-[420px] space-y-1 overflow-y-auto scroll-thin">
            {(items.data?.items ?? []).map((item) => (
              <div key={item.id} className="rounded-lg border border-line bg-canvas p-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] text-faint">{item.id}</span>
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink">{item.title}</span>
                  {item.url ? (
                    <button type="button" className="text-faint hover:text-ink" onClick={() => (window.yfy?.openExternal ? void window.yfy.openExternal(item.url!) : window.open(item.url!, '_blank', 'noopener'))}>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  ) : null}
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={!projectId || createTask.isPending}
                    onClick={() =>
                      createTask.mutate(
                        {
                          projectId,
                          title: item.title.slice(0, 180),
                          spec: `${item.description}\n\n来源：${item.source} ${item.id}${item.url ? ` · ${item.url}` : ''}`,
                        },
                        {
                          onSuccess: () => toast.success(t('settings.connectorTaskCreated')),
                          onError: (error) => toast.error(error.message),
                        },
                      )
                    }
                  >
                    {t('settings.createTask')}
                  </Button>
                </div>
                {item.description ? <div className="mt-0.5 line-clamp-2 text-[10.5px] text-faint">{item.description}</div> : null}
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title={t('settings.noConnectorItems')} />
        )}
      </DialogContent>
    </Dialog>
  );
}
