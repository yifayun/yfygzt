import { useEffect, useState } from 'react';
import { Check, FolderOpen, ShieldAlert, X } from 'lucide-react';
import type { Machine } from '../../../shared/types';
import { useCreateMachine, useProbeMachine, useSshSuggestions, useTrustMachine, useUpdateMachine } from '../../lib/hooks';
import { useT } from '../../i18n';
import { bridge } from '../../lib/api';
import { Button, Dialog, DialogContent, Field, Input, Select, Spinner, cn } from '../ui';
import { toast } from 'sonner';

interface ProbeState {
  ok: boolean;
  steps: { key: string; ok: boolean; detail: string }[];
  trustRequired?: { fingerprint: string };
}

export function MachineDialog({ open, machine, onOpenChange }: { open: boolean; machine: Machine | null; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const create = useCreateMachine();
  const update = useUpdateMachine();
  const probe = useProbeMachine();
  const trust = useTrustMachine();
  const suggestions = useSshSuggestions(open);
  const [form, setForm] = useState({
    name: '',
    kind: 'ssh' as 'ssh' | 'local' | 'cloud' | 'wsl',
    host: '',
    port: '22',
    user: '',
    authKind: 'key' as 'key' | 'password',
    password: '',
    keyPath: '',
    passphrase: '',
    workRoot: '',
    concurrency: '3',
  });
  const [result, setResult] = useState<ProbeState | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [pick, setPick] = useState('');

  useEffect(() => {
    if (!open) return;
    setResult(null);
    setSavedId(machine?.id ?? null);
    setPick('');
    setForm({
      name: machine?.name ?? '',
      kind: machine?.kind ?? 'ssh',
      host: machine?.host ?? '',
      port: String(machine?.port ?? 22),
      user: machine?.user ?? '',
      authKind: machine?.authKind ?? 'key',
      password: '',
      keyPath: machine?.keyPath ?? '',
      passphrase: '',
      workRoot: machine?.workRoot ?? '',
      concurrency: String(machine?.concurrency ?? 3),
    });
  }, [open, machine]);

  const payload = () => ({
    name: form.name.trim() || `${form.user}@${form.host}`,
    kind: form.kind,
    host: form.host.trim() || null,
    port: Number(form.port) || 22,
    user: form.user.trim() || null,
    authKind: form.kind === 'ssh' || form.kind === 'cloud' ? form.authKind : null,
    password: form.authKind === 'password' ? form.password || undefined : undefined,
    keyPath: form.authKind === 'key' ? form.keyPath || undefined : undefined,
    passphrase: form.passphrase || undefined,
    workRoot: form.workRoot.trim() || (form.kind === 'ssh' || form.kind === 'cloud' ? `/home/${form.user || 'user'}/yifuyun-workspace` : form.kind === 'wsl' ? `/home/${form.user || 'user'}/yifuyun-workspace` : ''),
    concurrency: Number(form.concurrency) || 3,
  });

  const save = async (): Promise<string | null> => {
    const body = payload();
    if (machine) {
      await update.mutateAsync({ id: machine.id, patch: body });
      setSavedId(machine.id);
      return machine.id;
    }
    const created = await create.mutateAsync(body);
    setSavedId(created.machine.id);
    return created.machine.id;
  };

  const test = async () => {
    setBusy(true);
    setResult(null);
    try {
      const id = await save();
      if (!id) return;
      const probeResult = (await probe.mutateAsync(id)) as ProbeState;
      setResult(probeResult);
      if (probeResult.ok) toast.success(t('machine.probeOk'));
      else if (!probeResult.trustRequired) toast.error(t('machine.probeFail'));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const trustHost = async () => {
    if (!result?.trustRequired) return;
    const id = savedId ?? machine?.id;
    if (!id) return;
    setBusy(true);
    try {
      await trust.mutateAsync({ id, fingerprint: result!.trustRequired!.fingerprint });
      const probeResult = (await probe.mutateAsync(id)) as ProbeState;
      setResult(probeResult);
      if (probeResult.ok) toast.success(t('machine.probeOk'));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={machine ? t('machine.edit') : t('machine.add')}
        description={t('machine.sshHint')}
        width="w-[620px]"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="secondary" size="sm" onClick={test} disabled={busy}>
              {busy ? <Spinner size={12} /> : null}
              {t('machine.test')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={busy || !form.name.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  await save();
                  onOpenChange(false);
                  toast.success(t('common.save'));
                } catch (error) {
                  toast.error((error as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t('common.save')}
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          <Field label={t('machine.kind')}>
            <Select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as 'ssh' | 'cloud' | 'wsl' })}>
              <option value="ssh">SSH Server</option>
              <option value="cloud">Cloud VM (SSH)</option>
              <option value="wsl">WSL</option>
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('machine.name')}>
              <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="prod-builder" />
            </Field>
            <Field label={t('machine.auth')}>
              <Select value={form.authKind} onChange={(event) => setForm({ ...form, authKind: event.target.value as 'key' | 'password' })}>
                <option value="key">{t('machine.keyFile')}</option>
                <option value="password">{t('machine.password')}</option>
              </Select>
            </Field>
          </div>

          <Field label={t('machine.quickFill')} hint={t('machine.quickFillHint')}>
            <Select
              value={pick}
              onChange={(event) => {
                const value = event.target.value;
                setPick(value);
                if (value.startsWith('hosts:')) {
                  const entry = (suggestions.data?.hosts ?? []).find((item) => item.name === value.slice(6));
                  if (entry) setForm((current) => ({ ...current, host: entry.name, name: current.name || entry.name, port: '22' }));
                } else if (value.startsWith('known:')) {
                  const [host, port] = value.slice(6).split(':');
                  if (host) setForm((current) => ({ ...current, host, name: current.name || host, port: port || '22' }));
                } else if (value.startsWith('config:')) {
                  const entry = (suggestions.data?.configs ?? []).find((item) => item.alias === value.slice(7));
                  if (entry) {
                    setForm((current) => ({
                      ...current,
                      host: entry.hostname ?? entry.alias,
                      name: current.name || entry.alias,
                      user: entry.user ?? current.user,
                      port: String(entry.port ?? 22),
                      authKind: 'key',
                      keyPath: entry.identityFile ?? current.keyPath,
                    }));
                  }
                }
              }}
            >
              <option value="">{t('machine.quickFillNone')}</option>
              {(suggestions.data?.hosts?.length ?? 0) > 0 ? (
                <optgroup label={t('machine.quickFillHosts')}>
                  {suggestions.data!.hosts.map((item) => (
                    <option key={`hosts:${item.name}`} value={`hosts:${item.name}`}>
                      {item.name} · {item.address}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {(suggestions.data?.knownHosts?.length ?? 0) > 0 ? (
                <optgroup label={t('machine.quickFillKnown')}>
                  {suggestions.data!.knownHosts.map((item) => (
                    <option key={`known:${item.host}:${item.port}`} value={`known:${item.host}:${item.port}`}>
                      {item.host}{item.port !== 22 ? `:${item.port}` : ''}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {(suggestions.data?.configs?.length ?? 0) > 0 ? (
                <optgroup label={t('machine.quickFillSsh')}>
                  {suggestions.data!.configs.map((item) => (
                    <option key={`config:${item.alias}`} value={`config:${item.alias}`}>
                      {item.alias}{item.hostname ? ` · ${item.hostname}` : ''}{item.user ? ` · ${item.user}` : ''}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </Select>
          </Field>

          <div className="grid grid-cols-[1fr_84px] gap-3">
            <Field label={t('machine.host')}>
              <Input value={form.host} onChange={(event) => setForm({ ...form, host: event.target.value })} placeholder="10.0.0.12" />
            </Field>
            <Field label={t('machine.port')}>
              <Input value={form.port} onChange={(event) => setForm({ ...form, port: event.target.value })} />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('machine.user')}>
              <Input value={form.user} onChange={(event) => setForm({ ...form, user: event.target.value })} placeholder="root" />
            </Field>
            <Field label={t('machine.workRoot')} hint="/home/user/yifuyun-workspace">
              <Input value={form.workRoot} onChange={(event) => setForm({ ...form, workRoot: event.target.value })} />
            </Field>
          </div>

          {form.authKind === 'key' ? (
            <Field label={t('machine.keyFile')} hint="~/.ssh/id_ed25519">
              <div className="flex items-center gap-2">
                <Input value={form.keyPath} onChange={(event) => setForm({ ...form, keyPath: event.target.value })} placeholder="C:\\Users\\you\\.ssh\\id_ed25519" />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={async () => {
                    const picked = await bridge.pickFile(t('machine.keyFile'));
                    if (picked) setForm({ ...form, keyPath: picked });
                  }}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </Button>
              </div>
            </Field>
          ) : (
            <Field label={t('machine.password')}>
              <Input type="password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
            </Field>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('machine.passphrase')}>
              <Input type="password" value={form.passphrase} onChange={(event) => setForm({ ...form, passphrase: event.target.value })} />
            </Field>
            <Field label={t('machine.concurrency')}>
              <Input value={form.concurrency} onChange={(event) => setForm({ ...form, concurrency: event.target.value })} />
            </Field>
          </div>

          {result ? (
            <div className="rounded-lg border border-line bg-raised/40 p-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-ink">
                {result.ok ? <Check className="h-3 w-3 text-success" /> : <X className="h-3 w-3 text-danger" />}
                {t('machine.steps')}
              </div>
              <div className="space-y-1">
                {result.steps.map((step) => (
                  <div key={step.key} className="flex items-start gap-2 text-[11px]">
                    <span className={cn('mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full', step.ok ? 'bg-success' : 'bg-danger')} />
                    <span className="w-[76px] shrink-0 text-faint">{step.key}</span>
                    <span className="min-w-0 flex-1 text-muted">{step.detail}</span>
                  </div>
                ))}
              </div>
              {result.trustRequired ? (
                <div className="mt-2 rounded-md border border-waiting/30 bg-waiting/10 p-2.5">
                  <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-waiting">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    {t('machine.trustTitle')}
                  </div>
                  <p className="mt-0.5 text-[10.5px] text-muted">{t('machine.trustBody')}</p>
                  <code className="mt-1 block break-all rounded bg-canvas px-1.5 py-1 font-mono text-[10px] text-ink">
                    SHA256:{result.trustRequired.fingerprint}
                  </code>
                  <div className="mt-1.5 flex justify-end">
                    <Button variant="primary" size="xs" onClick={trustHost} disabled={busy || !(savedId ?? machine?.id)}>
                      {t('machine.trust')}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
