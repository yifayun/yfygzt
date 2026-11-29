import { useEffect, useState } from 'react';
import type { Provider } from '../../../shared/types';
import { useCreateProvider, useUpdateProvider } from '../../lib/hooks';
import { useT } from '../../i18n';
import { Button, Dialog, DialogContent, Field, Input } from '../ui';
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
          <Field label={t('settings.providerName')}>
            <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="DeepSeek" />
          </Field>
          <Field label={t('settings.baseUrl')}>
            <Input value={form.baseUrl} onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} placeholder="https://api.deepseek.com/v1" />
          </Field>
          <Field label={t('settings.modelId')}>
            <Input value={form.model} onChange={(event) => setForm({ ...form, model: event.target.value })} placeholder="deepseek-chat" />
          </Field>
          <Field label={t('settings.apiKey')} hint={provider?.hasKey ? t('settings.keyKeepHint') : undefined}>
            <Input type="password" value={form.apiKey} onChange={(event) => setForm({ ...form, apiKey: event.target.value })} placeholder="sk-…" />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  );
}
