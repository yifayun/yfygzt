import { useEffect, useState } from 'react';
import type { Provider } from '../../../shared/types';
import { YUNAPI } from '../../../shared/yunapi';
import { useCreateProvider, useUpdateProvider } from '../../lib/hooks';
import { api } from '../../lib/api';
import { useT } from '../../i18n';
import { Button, Dialog, DialogContent, Field, Input, Spinner } from '../ui';
import { toast } from 'sonner';

export function ProviderDialog({
  open,
  provider,
  onOpenChange,
}: {
  open: boolean;
  provider: Provider | null;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const create = useCreateProvider();
  const update = useUpdateProvider();
  const [form, setForm] = useState({ name: '', baseUrl: '', model: '', apiKey: '' });
  const [models, setModels] = useState<string[]>([]);
  const [fetching, setFetching] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm({
      name: provider?.name ?? '',
      baseUrl: provider?.baseUrl ?? '',
      model: provider?.model ?? '',
      apiKey: '',
    });
  }, [open, provider]);

  const submit = () => {
    if (!form.name.trim() || !form.baseUrl.trim() || !form.model.trim()) return;
    const payload = {
      name: form.name.trim(),
      baseUrl: form.baseUrl.trim(),
      model: form.model.trim(),
      ...(form.apiKey ? { apiKey: form.apiKey } : {}),
    };
    const onSuccess = () => {
      onOpenChange(false);
      toast.success(t('common.save'));
    };
    const onError = (error: Error) => toast.error(error.message);
    if (provider) update.mutate({ id: provider.id, patch: payload }, { onSuccess, onError });
    else create.mutate(payload, { onSuccess, onError });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={provider ? t('common.edit') : t('settings.addProvider')}
        width="w-[440px]"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" size="sm" disabled={!form.name.trim() || !form.baseUrl.trim() || !form.model.trim() || create.isPending || update.isPending} onClick={submit}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {!provider ? (
            <div className="flex flex-wrap gap-1.5">
              <Button
                variant="secondary"
                size="xs"
                type="button"
                onClick={() =>
                  setForm({
                    ...form,
                    name: YUNAPI.name,
                    baseUrl: YUNAPI.baseUrl,
                    model: form.model || YUNAPI.defaultModel,
                  })
                }
              >
                {t('settings.providerPresetYunapi')}
              </Button>
            </div>
          ) : null}
          <Field label={t('settings.providerName')}>
            <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="DeepSeek" />
          </Field>
          <Field label={t('settings.baseUrl')}>
            <Input value={form.baseUrl} onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} placeholder="https://api.deepseek.com/v1" />
          </Field>
          <Field label={t('settings.modelId')} hint={t('settings.modelsHint')}>
            <div className="flex items-center gap-1.5">
              <Input
                className="min-w-0 flex-1"
                list="provider-model-options"
                value={form.model}
                onChange={(event) => setForm({ ...form, model: event.target.value })}
                placeholder="deepseek-chat"
              />
              <datalist id="provider-model-options">
                {models.map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
              <Button
                className="shrink-0 whitespace-nowrap"
                variant="secondary"
                size="sm"
                disabled={fetching || !form.baseUrl.trim()}
                onClick={async () => {
                  setFetching(true);
                  try {
                    const result = await api.post<{ models: string[] }>('/api/providers/models', {
                      baseUrl: form.baseUrl.trim(),
                      apiKey: form.apiKey || undefined,
                      providerId: provider?.id,
                    });
                    setModels(result.models ?? []);
                    toast.success(result.models?.length ? `${result.models.length} ${t('settings.modelsFound')}` : t('settings.modelsEmpty'));
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : String(error));
                  } finally {
                    setFetching(false);
                  }
                }}
              >
                {fetching ? <Spinner size={12} /> : null}
                {t('settings.fetchModels')}
              </Button>
            </div>
          </Field>
          <Field label={t('settings.apiKey')} hint={provider?.hasKey ? t('settings.keyKeepHint') : undefined}>
            <Input type="password" value={form.apiKey} onChange={(event) => setForm({ ...form, apiKey: event.target.value })} placeholder="sk-…" />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  );
}
