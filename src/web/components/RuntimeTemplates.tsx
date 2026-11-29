import { useEffect, useState } from 'react';
import { Terminal } from 'lucide-react';
import { useBootstrap, useRuntimes, useSaveRuntime, type RuntimePresetInfo } from '../lib/hooks';
import { useT } from '../i18n';
import { Badge, Button, Input } from './ui';
import { toast } from 'sonner';

function PresetRow({ preset }: { preset: RuntimePresetInfo }) {
  const t = useT();
  const save = useSaveRuntime();
  const [binary, setBinary] = useState(preset.binary);
  const [args, setArgs] = useState(preset.args.join(' '));

  useEffect(() => {
    setBinary(preset.binary);
    setArgs(preset.args.join(' '));
  }, [preset.id, preset.binary, preset.args.join(' ')]);

  const dirty = binary.trim() !== preset.binary || args.trim() !== preset.args.join(' ');

  return (
    <div className="py-2">
      <div className="flex items-center gap-2 text-[11.5px]">
        <span className="w-[120px] shrink-0 text-ink">{preset.name}</span>
        {preset.experimental ? <Badge tone="waiting">experimental</Badge> : <Badge tone="success">stable</Badge>}
        {preset.overridden ? <Badge tone="brand">{t('settings.runtimeOverridden')}</Badge> : null}
        <span className="ml-auto text-[10px] text-faint">{preset.promptMode === 'stdin' ? 'stdin' : 'argv'}</span>
      </div>
      <div className="mt-1 flex items-center gap-1.5">
        <Input
          value={binary}
          onChange={(event) => setBinary(event.target.value)}
          className="h-7 w-[150px] font-mono text-[10.5px]"
          aria-label={t('settings.runtimeBinary')}
        />
        <Input
          value={args}
          onChange={(event) => setArgs(event.target.value)}
          className="h-7 min-w-0 flex-1 font-mono text-[10.5px]"
          placeholder="--flag {prompt}"
          aria-label={t('settings.runtimeArgs')}
        />
        <Button
          variant="primary"
          size="xs"
          disabled={!dirty || save.isPending}
          onClick={() =>
            save.mutate(
              { id: preset.id, patch: { binary: binary.trim(), args } },
              {
                onSuccess: () => toast.success(t('settings.runtimeSave')),
                onError: (error: Error) => toast.error(error.message),
              },
            )
          }
        >
          {t('settings.runtimeSave')}
        </Button>
        <Button
          variant="ghost"
          size="xs"
          disabled={!preset.overridden || save.isPending}
          onClick={() =>
            save.mutate(
              { id: preset.id, patch: { reset: true } },
              { onSuccess: () => toast.success(t('settings.runtimeReset')) },
            )
          }
        >
          {t('settings.runtimeReset')}
        </Button>
      </div>
      {preset.hint ? <div className="mt-1 text-[10px] leading-4 text-faint">{preset.hint}</div> : null}
    </div>
  );
}

/** Editable command templates for the CLIs detected on this machine. */
export function RuntimeTemplates() {
  const t = useT();
  const { data } = useRuntimes();
  const { data: bootstrap } = useBootstrap();
  const local = bootstrap?.machines.find((machine) => machine.kind === 'local');
  const detected = Object.keys(local?.capabilities.runtimes ?? {});
  const presets = (data?.presets ?? []).filter((preset) => detected.includes(preset.id));

  return (
    <section className="rounded-xl border border-line bg-surface p-4">
      <div className="flex items-center gap-2">
        <Terminal className="h-3.5 w-3.5 text-brand" />
        <h2 className="text-[12px] font-semibold text-ink">{t('settings.runtimes')}</h2>
        <Badge tone="neutral">{presets.length}</Badge>
      </div>
      <p className="mt-1.5 text-[11px] leading-5 text-faint">{t('settings.runtimesHint')}</p>
      <div className="mt-2 divide-y divide-line/60">
        {presets.map((preset) => (
          <PresetRow key={preset.id} preset={preset} />
        ))}
        {!presets.length ? <p className="py-3 text-[11px] text-faint">{t('settings.runtimeNone')}</p> : null}
      </div>
    </section>
  );
}
