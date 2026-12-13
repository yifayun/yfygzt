import { useEffect, useState } from 'react';
import { Building2, Check, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { useT } from '../i18n';
import { Button, Input, Spinner, Switch } from './ui';
import { toast } from 'sonner';

interface EnterpriseInfo {
  policy: { org: string | null; telemetry: 'optional' | 'required' | 'disabled'; plugins: boolean; remoteShell: boolean; providers: string[] | null };
  source: 'env' | 'file' | 'default';
  telemetry: { enabled: boolean; forced: 'on' | 'off' | null; total: number; events: Record<string, number> };
  appBaseUrl: string | null;
  callbackPath: string;
}

export function EnterpriseSettings() {
  const t = useT();
  const [info, setInfo] = useState<EnterpriseInfo | null>(null);
  const [baseUrl, setBaseUrl] = useState('');
  const [saving, setSaving] = useState(false);

  const load = () => {
    api
      .get<EnterpriseInfo>('/api/enterprise')
      .then((next) => {
        setInfo(next);
        setBaseUrl(next.appBaseUrl ?? '');
      })
      .catch((error) => toast.error(error instanceof Error ? error.message : String(error)));
  };

  useEffect(load, []);

  const save = async (patch: { telemetryEnabled?: boolean; appBaseUrl?: string | null }) => {
    setSaving(true);
    try {
      await api.put('/api/enterprise', patch);
      load();
      toast.success(t('settings.enterpriseSaved'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const callback = `${baseUrl || window.location.origin}${info?.callbackPath ?? '/api/oauth/:provider/callback'}`;

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-2">
        <Building2 className="h-3.5 w-3.5 text-brand" />
        <h2 className="text-[13px] font-semibold text-ink">{t('settings.enterprise')}</h2>
        <span className="ml-auto text-[10px] text-faint">{info ? t('settings.policySource', { source: info.source }) : ''}</span>
        <Button variant="ghost" size="sm" onClick={load} disabled={saving}>
          <RefreshCw className="h-3.5 w-3.5" />
        </Button>
      </div>
      <p className="mt-1.5 text-[11px] text-faint">{t('settings.enterpriseHint')}</p>
      {!info ? (
        <div className="flex h-16 items-center justify-center"><Spinner /></div>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-canvas p-3 text-[11px]">
            <div>
              <div className="text-[10px] text-faint">{t('settings.policyOrg')}</div>
              <div className="text-ink">{info.policy.org ?? t('settings.policyNone')}</div>
            </div>
            <div>
              <div className="text-[10px] text-faint">{t('settings.policyPlugins')}</div>
              <div className="text-ink">{info.policy.plugins ? t('settings.policyAllowed') : t('settings.policyBlocked')}</div>
            </div>
            <div>
              <div className="text-[10px] text-faint">{t('settings.policyRemoteShell')}</div>
              <div className="text-ink">{info.policy.remoteShell ? t('settings.policyAllowed') : t('settings.policyBlocked')}</div>
            </div>
            <div>
              <div className="text-[10px] text-faint">{t('settings.telemetryEvents')}</div>
              <div className="text-ink">{info.telemetry.total}</div>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-lg border border-line bg-canvas px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="text-[11.5px] text-ink">{t('settings.telemetry')}</div>
              <div className="text-[10px] text-faint">
                {info.telemetry.forced === 'on'
                  ? t('settings.telemetryForcedOn')
                  : info.telemetry.forced === 'off'
                    ? t('settings.telemetryForcedOff')
                    : t('settings.telemetryHint')}
              </div>
            </div>
            {info.telemetry.forced ? (
              <span className="text-[10px] text-faint">{info.telemetry.enabled ? t('settings.policyAllowed') : t('settings.policyBlocked')}</span>
            ) : (
              <Switch checked={info.telemetry.enabled} onCheckedChange={(checked) => save({ telemetryEnabled: checked })} disabled={saving} />
            )}
          </div>

          <div className="rounded-lg border border-line bg-canvas p-3">
            <div className="text-[10px] text-faint">{t('settings.appBaseUrl')}</div>
            <div className="mt-1 flex items-center gap-2">
              <Input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://workspace.example.com" className="h-7 text-[11px]" />
              <Button variant="secondary" size="sm" disabled={saving} onClick={() => save({ appBaseUrl: baseUrl.trim() || null })}>
                <Check className="mr-1 h-3.5 w-3.5" />
                {t('common.save')}
              </Button>
            </div>
            <div className="mt-1.5 text-[10px] text-faint">{t('settings.appBaseUrlHint')}</div>
            <div className="mt-2 rounded bg-surface px-2 py-1 font-mono text-[10px] text-brand break-all">{callback}</div>
          </div>
        </div>
      )}
    </section>
  );
}
