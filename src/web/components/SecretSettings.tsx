import { useState } from 'react';
import { KeyRound, Trash2 } from 'lucide-react';
import { useDeleteSecret, useSaveSecret, useSecrets } from '../lib/hooks';
import { useT } from '../i18n';
import { Button, Input, Spinner } from './ui';
import { toast } from 'sonner';

export function SecretSettings() {
  const t = useT();
  const secrets = useSecrets();
  const save = useSaveSecret();
  const remove = useDeleteSecret();
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-2">
        <KeyRound className="h-3.5 w-3.5 text-brand" />
        <h2 className="text-[13px] font-semibold text-ink">{t('settings.secrets')}</h2>
        <span className="ml-auto text-[10px] text-faint">{t('settings.secretsHint')}</span>
      </div>
      <div className="mt-2.5 space-y-1">
        {secrets.isLoading ? (
          <div className="flex h-12 items-center justify-center"><Spinner /></div>
        ) : (secrets.data?.secrets ?? []).length ? (
          secrets.data!.secrets.map((item) => (
            <div key={item.key} className="flex items-center gap-2 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-[11px]">
              <span className="font-mono text-[10.5px] text-brand">{item.key}</span>
              <span className="min-w-0 flex-1 truncate text-faint">{item.note ?? ''}</span>
              <span className="text-[10px] text-faint">{new Date(item.updatedAt).toLocaleDateString()}</span>
              <button type="button" className="text-faint hover:text-danger" onClick={() => remove.mutate(item.key)}>
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))
        ) : (
          <div className="text-[10.5px] text-faint">{t('settings.noSecrets')}</div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Input value={key} onChange={(event) => setKey(event.target.value)} placeholder="KEY" className="h-7 w-[150px] font-mono text-[10.5px]" />
        <Input type="password" value={value} onChange={(event) => setValue(event.target.value)} placeholder={t('settings.secretValue')} className="h-7 w-[180px] text-[10.5px]" autoComplete="off" />
        <Input value={note} onChange={(event) => setNote(event.target.value)} placeholder={t('settings.secretNote')} className="h-7 flex-1 text-[10.5px]" />
        <Button
          variant="secondary"
          size="sm"
          disabled={!key.trim() || !value || save.isPending}
          onClick={() =>
            save.mutate(
              { key: key.trim(), value, note: note.trim() || undefined },
              {
                onSuccess: () => {
                  setKey('');
                  setValue('');
                  setNote('');
                  toast.success(t('settings.secretSaved'));
                },
                onError: (error) => toast.error(error.message),
              },
            )
          }
        >
          {t('common.save')}
        </Button>
      </div>
    </section>
  );
}
