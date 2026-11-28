import { useState } from 'react';
import { FolderOpen, KeyRound, Monitor, Moon, Plus, Sun, Trash2 } from 'lucide-react';
import { useBootstrap, useCreateProvider, useDeleteProvider, useSaveSettings } from '../lib/hooks';
import { useAppStore, type Theme } from '../store/app';
import { useT } from '../i18n';
import { bridge } from '../lib/api';
import { Badge, Button, Field, Input, Select, cn } from '../components/ui';
import { toast } from 'sonner';

const THEMES: { value: Theme; icon: React.ReactNode }[] = [
  { value: 'dark', icon: <Moon className="h-3.5 w-3.5" /> },
  { value: 'light', icon: <Sun className="h-3.5 w-3.5" /> },
  { value: 'system', icon: <Monitor className="h-3.5 w-3.5" /> },
];

export function SettingsPage() {
  const t = useT();
  const { data } = useBootstrap();
  const { theme, setTheme, language, setLanguage } = useAppStore();
  const saveSettings = useSaveSettings();
  const createProvider = useCreateProvider();
  const deleteProvider = useDeleteProvider();
  const [provider, setProvider] = useState({ name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: '' });

  const providers = data?.providers ?? [];
  const machine = data?.machines.find((item) => item.kind === 'local');
  const routerMode = data?.settings.routerMode ?? 'heuristic';

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <span className="text-[13px] font-medium text-ink">{t('settings.title')}</span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
        <div className="mx-auto max-w-[760px] space-y-4">
          <section className="rounded-xl border border-line bg-surface p-4">
            <h2 className="text-[12px] font-semibold text-ink">{t('settings.appearance')}</h2>
            <div className="mt-3 flex items-center justify-between text-[12px] text-muted">
              <span>{t('settings.theme')}</span>
              <div className="flex items-center gap-1 rounded-lg border border-line p-0.5">
                {THEMES.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setTheme(item.value)}
                    className={cn(
                      'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px]',
                      theme === item.value ? 'bg-raised text-ink' : 'text-faint hover:text-muted',
                    )}
                  >
                    {item.icon}
                    {t(`settings.${item.value}` as never)}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-line/60 pt-2.5 text-[12px] text-muted">
              <span>{t('settings.language')}</span>
              <div className="flex items-center gap-1 rounded-lg border border-line p-0.5">
                <button
                  type="button"
                  onClick={() => setLanguage('zh-CN')}
                  className={cn('rounded-md px-2.5 py-1 text-[11.5px]', language === 'zh-CN' ? 'bg-raised text-ink' : 'text-faint hover:text-muted')}
                >
                  中文
                </button>
                <button
                  type="button"
                  onClick={() => setLanguage('en-US')}
                  className={cn('rounded-md px-2.5 py-1 text-[11.5px]', language === 'en-US' ? 'bg-raised text-ink' : 'text-faint hover:text-muted')}
                >
                  English
                </button>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-line bg-surface p-4">
            <h2 className="text-[12px] font-semibold text-ink">{t('settings.router')}</h2>
            <div className="mt-2 flex items-center justify-between text-[12px] text-muted">
              <span>{t('settings.router')}</span>
              <Select
                className="h-7 w-[260px] text-[11.5px]"
                value={routerMode}
                onChange={(event) => saveSettings.mutate({ routerMode: event.target.value as 'heuristic' | 'llm' })}
              >
                <option value="heuristic">{t('settings.routerHeuristic')}</option>
                <option value="llm">{t('settings.routerLlm')}</option>
              </Select>
            </div>
          </section>

          <section className="rounded-xl border border-line bg-surface p-4">
            <h2 className="text-[12px] font-semibold text-ink">{t('settings.general')}</h2>
            <div className="mt-3 space-y-2 text-[12px] text-muted">
              <div className="flex items-center justify-between gap-3">
                <span className="shrink-0">{t('settings.dataDir')}</span>
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <code className="min-w-0 flex-1 truncate rounded border border-line bg-canvas px-2 py-1 font-mono text-[10.5px] text-ink">
                    {data?.settings.dataDir ?? '—'}
                  </code>
                  <Button variant="secondary" size="sm" onClick={() => void bridge.openPath(data?.settings.dataDir ?? '')}>
                    <FolderOpen className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-line/60 pt-2">
                <span>{t('settings.gitPath')}</span>
                <code className="truncate font-mono text-[10.5px] text-ink">{machine?.capabilities.git ?? machine?.capabilities.gitVersion ?? '—'}</code>
              </div>
              <div className="flex items-center justify-between border-t border-line/60 pt-2">
                <span>{t('settings.version')}</span>
                <span className="font-mono text-[11px] text-ink">v{data?.settings.version ?? '0.1.0'}</span>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-line bg-surface p-4">
            <div className="flex items-center gap-2">
              <KeyRound className="h-3.5 w-3.5 text-brand" />
              <h2 className="text-[12px] font-semibold text-ink">{t('settings.providers')}</h2>
              <Badge tone={providers.length ? 'success' : 'neutral'}>{providers.length}</Badge>
            </div>
            {providers.length ? (
              <div className="mt-2 divide-y divide-line/60">
                {providers.map((item) => (
                  <div key={item.id} className="flex items-center gap-2 py-2 text-[11.5px]">
                    <span className="text-ink">{item.name}</span>
                    <span className="font-mono text-[10px] text-faint">{item.model}</span>
                    <span className="truncate text-[10px] text-faint">{item.baseUrl}</span>
                    <Badge tone={item.hasKey ? 'success' : 'danger'}>{item.hasKey ? 'key' : 'no key'}</Badge>
                    <IconDelete onClick={() => deleteProvider.mutate(item.id)} />
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-faint">{t('settings.noProviders')}</p>
            )}

            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-line/60 pt-3">
              <Field label={t('settings.providerName')}>
                <Input value={provider.name} onChange={(event) => setProvider({ ...provider, name: event.target.value })} />
              </Field>
              <Field label={t('settings.modelId')}>
                <Input value={provider.model} onChange={(event) => setProvider({ ...provider, model: event.target.value })} />
              </Field>
              <Field label={t('settings.baseUrl')}>
                <Input value={provider.baseUrl} onChange={(event) => setProvider({ ...provider, baseUrl: event.target.value })} />
              </Field>
              <Field label={t('settings.apiKey')}>
                <Input type="password" value={provider.apiKey} onChange={(event) => setProvider({ ...provider, apiKey: event.target.value })} />
              </Field>
              <div className="col-span-2 flex justify-end">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!provider.name || !provider.baseUrl || !provider.model || createProvider.isPending}
                  onClick={() =>
                    createProvider.mutate(
                      { ...provider },
                      {
                        onSuccess: () => {
                          setProvider({ ...provider, apiKey: '' });
                          toast.success(t('common.save'));
                        },
                        onError: (error: Error) => toast.error(error.message),
                      },
                    )
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t('settings.addProvider')}
                </Button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function IconDelete({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="ml-auto rounded p-1 text-faint hover:bg-raised hover:text-danger">
      <Trash2 className="h-3 w-3" />
    </button>
  );
}
