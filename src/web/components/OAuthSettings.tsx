import { useState } from 'react';
import { Link2, Unplug } from 'lucide-react';
import { useDisconnectOAuth, useOAuthProviders, useSaveOAuthProvider, useStartOAuth } from '../lib/hooks';
import { useT } from '../i18n';
import { Button, Input } from './ui';
import { toast } from 'sonner';

export function OAuthSettings() {
  const t = useT();
  const providers = useOAuthProviders();
  const save = useSaveOAuthProvider();
  const start = useStartOAuth();
  const disconnect = useDisconnectOAuth();
  const [drafts, setDrafts] = useState<Record<string, { clientId: string; clientSecret: string; redirectBase: string }>>({});

  const draftFor = (id: string) => drafts[id] ?? { clientId: '', clientSecret: '', redirectBase: providers.data?.providers.find((item) => item.id === id)?.redirectBase ?? '' };
  const patchDraft = (id: string, patch: Partial<{ clientId: string; clientSecret: string; redirectBase: string }>) =>
    setDrafts((current) => ({ ...current, [id]: { ...draftFor(id), ...patch } }));

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
      <h2 className="text-[13px] font-semibold text-ink">{t('settings.oauth')}</h2>
      <p className="mt-1.5 text-[11px] text-faint">{t('settings.oauthHint')}</p>
      <div className="mt-3 space-y-2">
        {(providers.data?.providers ?? []).map((provider) => {
          const draft = draftFor(provider.id);
          return (
            <div key={provider.id} className="rounded-lg border border-line bg-canvas p-2.5">
              <div className="flex items-center gap-2 text-[11.5px]">
                <span className="text-ink">{provider.name}</span>
                <span className={`rounded-full px-1.5 py-[1px] text-[9px] ${provider.configured ? 'bg-success/15 text-success' : 'bg-raised text-faint'}`}>
                  {provider.configured ? t('settings.oauthConfigured') : t('settings.oauthNotConfigured')}
                </span>
                {provider.connected ? <span className="text-[10px] text-brand">{t('settings.oauthConnected')}{provider.account ? ` · ${provider.account}` : ''}</span> : null}
                <div className="ml-auto flex items-center gap-1">
                  {provider.connected ? (
                    <Button variant="ghost" size="xs" onClick={() => disconnect.mutate(provider.id, { onSuccess: () => toast.success(t('settings.oauthDisconnected')) })}>
                      <Unplug className="mr-1 h-3 w-3" />
                      {t('settings.oauthDisconnect')}
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={!provider.configured || start.isPending}
                      onClick={() =>
                        start.mutate(provider.id, {
                          onSuccess: async (result) => {
                            if (window.yfy?.openExternal) await window.yfy.openExternal(result.url);
                            else window.open(result.url, '_blank', 'noopener');
                          },
                          onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                        })
                      }
                    >
                      <Link2 className="mr-1 h-3 w-3" />
                      {t('settings.oauthConnect')}
                    </Button>
                  )}
                </div>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <Input
                  value={draft.clientId}
                  onChange={(event) => patchDraft(provider.id, { clientId: event.target.value })}
                  placeholder={provider.configured ? 'Client ID（已保存）' : 'Client ID'}
                  className="h-7 w-[180px] text-[10.5px]"
                />
                <Input
                  type="password"
                  value={draft.clientSecret}
                  onChange={(event) => patchDraft(provider.id, { clientSecret: event.target.value })}
                  placeholder={provider.configured ? 'Client Secret（已保存）' : 'Client Secret'}
                  className="h-7 w-[180px] text-[10.5px]"
                  autoComplete="off"
                />
                <Input
                  value={draft.redirectBase}
                  onChange={(event) => patchDraft(provider.id, { redirectBase: event.target.value })}
                  placeholder={t('settings.oauthRedirect')}
                  className="h-7 flex-1 font-mono text-[10px]"
                />
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={save.isPending}
                  onClick={() =>
                    save.mutate(
                      { provider: provider.id, body: { clientId: draft.clientId || undefined, clientSecret: draft.clientSecret || undefined, redirectBase: draft.redirectBase || undefined } },
                      {
                        onSuccess: () => {
                          setDrafts((current) => ({ ...current, [provider.id]: { ...draft, clientSecret: '' } }));
                          toast.success(t('settings.oauthSaved'));
                        },
                        onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                      },
                    )
                  }
                >
                  {t('common.save')}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
