import { useEffect, useState } from 'react';
import type { Agent } from '../../../shared/types';
import { useBootstrap, useCreateAgent, useUpdateAgent } from '../../lib/hooks';
import { useT } from '../../i18n';
import { Button, Dialog, DialogContent, Field, Input, Select, Switch, Textarea } from '../ui';
import { toast } from 'sonner';

import { RUNTIME_PRESETS, runtimeName } from '../../../shared/runtimes';

const RUNTIMES = [
  { value: 'mock', label: runtimeName('mock') },
  ...RUNTIME_PRESETS.map((preset) => ({ value: preset.id, label: `${preset.name}${preset.experimental ? '（实验）' : ''}` })),
  { value: 'api:openai', label: runtimeName('api:openai') },
];

const EMOJIS = ['🤖', '🧭', '🎨', '🧱', '🔍', '🧪', '⚙️', '📦', '✍️', '🛰️'];
const COLORS = ['#34D3B4', '#6EA8FE', '#A78BFA', '#F5A524', '#F25F5C', '#3DDC97'];

export function AgentDialog({ open, agent, onOpenChange }: { open: boolean; agent: Agent | null; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const create = useCreateAgent();
  const update = useUpdateAgent();
  const { data: bootstrap } = useBootstrap();
  const providers = bootstrap?.providers ?? [];
  const [form, setForm] = useState({
    name: '',
    role: '',
    avatar: '🤖',
    color: '#34D3B4',
    runtime: 'mock',
    providerId: '',
    model: '',
    thinking: 'medium',
    push: false,
    merge: false,
    remoteShell: false,
  });

  useEffect(() => {
    if (!open) return;
    setForm({
      name: agent?.name ?? '',
      role: agent?.role ?? '',
      avatar: agent?.avatar ?? '🤖',
      color: agent?.color ?? '#34D3B4',
      runtime: agent?.runtime ?? 'mock',
      providerId: agent?.providerId ?? '',
      model: agent?.model ?? '',
      thinking: agent?.thinking ?? 'medium',
      push: agent?.permissions.push ?? false,
      merge: agent?.permissions.merge ?? false,
      remoteShell: agent?.permissions.remoteShell ?? false,
    });
  }, [open, agent]);

  const submit = () => {
    if (!form.name.trim()) return;
    const payload = {
      name: form.name.trim(),
      role: form.role,
      avatar: form.avatar,
      color: form.color,
      runtime: form.runtime,
      providerId: form.providerId || null,
      model: form.model.trim() || null,
      thinking: form.thinking,
      permissions: { push: form.push, merge: form.merge, remoteShell: form.remoteShell },
    };
    const onSuccess = () => {
      onOpenChange(false);
      toast.success(agent ? t('common.save') : t('team.createAgent'));
    };
    const onError = (error: Error) => toast.error(error.message);
    if (agent) update.mutate({ id: agent.id, patch: payload }, { onSuccess, onError });
    else create.mutate(payload, { onSuccess, onError });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={agent ? t('common.edit') : t('team.createAgent')}
        width="w-[520px]"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" size="sm" onClick={submit} disabled={create.isPending || update.isPending}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          <div className="flex items-end gap-3">
            <Field label={t('team.avatar')} className="w-[92px]">
              <Select value={form.avatar} onChange={(event) => setForm({ ...form, avatar: event.target.value })}>
                {EMOJIS.map((emoji) => (
                  <option key={emoji} value={emoji}>
                    {emoji}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('team.name')} className="flex-1">
              <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Frontend engineer" />
            </Field>
          </div>
          <Field label={t('team.role')} hint={t('team.rolePlaceholder')}>
            <Textarea rows={3} value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })} />
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('team.runtime')}>
              <Select value={form.runtime} onChange={(event) => setForm({ ...form, runtime: event.target.value })}>
                {RUNTIMES.map((runtime) => (
                  <option key={runtime.value} value={runtime.value}>
                    {runtime.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('team.provider')} hint={t('team.providerHint')}>
              <Select value={form.providerId} onChange={(event) => setForm({ ...form, providerId: event.target.value })}>
                <option value="">{t('team.providerDefault')}</option>
                {providers.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.model}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('team.model')} hint="haiku / sonnet / opus">
              <Input value={form.model} onChange={(event) => setForm({ ...form, model: event.target.value })} placeholder="默认" />
            </Field>
            <Field label={t('team.thinking')}>
              <Select value={form.thinking} onChange={(event) => setForm({ ...form, thinking: event.target.value })}>
                <option value="low">{t('newTask.thinking_low')}</option>
                <option value="medium">{t('newTask.thinking_medium')}</option>
                <option value="high">{t('newTask.thinking_high')}</option>
              </Select>
            </Field>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11.5px] text-muted">{t('team.avatar')}</span>
            {COLORS.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => setForm({ ...form, color })}
                className="h-4 w-4 rounded-full border"
                style={{ background: `${color}55`, borderColor: form.color === color ? color : 'transparent' }}
                aria-label={color}
              />
            ))}
          </div>
          <div className="rounded-lg border border-line p-3">
            <div className="mb-2 text-[11.5px] font-medium text-ink">{t('team.permissions')}</div>
            <div className="space-y-2">
              {[
                { key: 'push', label: t('team.push') },
                { key: 'merge', label: t('team.merge') },
                { key: 'remoteShell', label: t('team.remoteShell') },
              ].map((permission) => (
                <div key={permission.key} className="flex items-center justify-between text-[12px] text-muted">
                  <span>{permission.label}</span>
                  <Switch
                    checked={Boolean(form[permission.key as 'push' | 'merge' | 'remoteShell'])}
                    onCheckedChange={(value) => setForm({ ...form, [permission.key]: value })}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
