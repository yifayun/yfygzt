import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Brain, Pencil, Plus, Shield, Trash2 } from 'lucide-react';
import type { Agent } from '../../shared/types';
import { useActivateAgentAccount, useAddAgentAccount, useAddMemory, useAgentAccounts, useAgentMemory, useBootstrap, useDeleteAgentAccount, useDeleteMemory, useMemories, useSaveAgentMemory, useTasks, useUpdateAgent } from '../lib/hooks';
import { useT } from '../i18n';
import { Avatar, Badge, Button, EmptyState, IconButton, Input, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Textarea, cn } from '../components/ui';
import { AgentDialog } from '../components/dialogs/AgentDialog';
import { runtimeLabel } from '../lib/labels';
import { formatRelative, PHASE_META } from '../lib/format';
import { useAppStore } from '../store/app';

export function AgentPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const language = useAppStore((state) => state.language);
  const { data } = useBootstrap();
  const { data: tasks } = useTasks();
  const agent = data?.agents.find((item) => item.id === id);
  const memories = useMemories(id);
  const addMemory = useAddMemory();
  const deleteMemory = useDeleteMemory();
  const update = useUpdateAgent();
  const [editOpen, setEditOpen] = useState(false);
  const [memoryDraft, setMemoryDraft] = useState('');
  const agentMemory = useAgentMemory(id ?? '');
  const saveAgentMemory = useSaveAgentMemory();
  const [summaryDraft, setSummaryDraft] = useState('');
  const [accountLabel, setAccountLabel] = useState('');
  const [quotaRemaining, setQuotaRemaining] = useState('');
  const [quotaResetAt, setQuotaResetAt] = useState('');
  const [quotaNote, setQuotaNote] = useState('');
  const accounts = useAgentAccounts(id ?? '');
  const addAccount = useAddAgentAccount();
  const activateAccount = useActivateAgentAccount();
  const deleteAccount = useDeleteAgentAccount();
  const [newAccountLabel, setNewAccountLabel] = useState('');
  const [newAccountModel, setNewAccountModel] = useState('');

  useEffect(() => {
    if (agentMemory.data) setSummaryDraft(agentMemory.data.content);
  }, [agentMemory.data]);

  useEffect(() => {
    if (!agent) return;
    setAccountLabel(agent.accountLabel ?? '');
    setQuotaRemaining(agent.quotaRemaining == null ? '' : String(agent.quotaRemaining));
    setQuotaResetAt(agent.quotaResetAt ? new Date(agent.quotaResetAt).toISOString().slice(0, 16) : '');
    setQuotaNote(agent.quotaNote ?? '');
  }, [agent]);

  if (!agent) {
    return <div className="flex h-full items-center justify-center text-[12px] text-faint">{t('common.loading')}</div>;
  }

  const active = (tasks ?? []).filter((task) => task.agentId === agent.id && !['done', 'closed'].includes(task.phase));

  const togglePermission = (key: keyof Agent['permissions']) => {
    update.mutate({ id: agent.id, patch: { permissions: { ...agent.permissions, [key]: !agent.permissions[key] } } });
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <IconButton onClick={() => navigate('/team')} aria-label={t('common.back')}>
          <ArrowLeft className="h-4 w-4" />
        </IconButton>
        <span className="text-[12px] text-faint">{t('team.title')}</span>
        <span className="text-faint">/</span>
        <span className="text-[13px] font-medium text-ink">{agent.name}</span>
        <div className="ml-auto">
          <Button variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
            <Pencil className="h-3.5 w-3.5" />
            {t('common.edit')}
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="mx-auto max-w-[980px] p-5">
          <div className="flex items-start gap-4 rounded-xl border border-line bg-surface p-4">
            <Avatar name={agent.name} emoji={agent.avatar} color={agent.color} size={52} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-[17px] font-semibold text-ink">{agent.name}</span>
                {agent.name === '总管' ? <Badge tone="review">chief</Badge> : null}
              </div>
              <p className="mt-1 text-[12px] leading-5 text-muted">{agent.role || '—'}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[10.5px] text-faint">
                <span className="rounded border border-line px-1.5 py-[1px]">{runtimeLabel(agent.runtime)}</span>
                <span className="rounded border border-line px-1.5 py-[1px]">{t(`newTask.thinking_${agent.thinking}` as never)}</span>
                <span className="font-mono">{agent.id}</span>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3 text-center">
              <div>
                <div className="text-[15px] font-semibold text-ink">{memories.data?.length ?? 0}</div>
                <div className="text-[9.5px] uppercase tracking-wider text-faint">{t('team.memory')}</div>
              </div>
              <div>
                <div className="text-[15px] font-semibold text-ink">{active.length}</div>
                <div className="text-[9.5px] uppercase tracking-wider text-faint">{t('team.inProgress')}</div>
              </div>
              <div>
                <div className="text-[15px] font-semibold text-ink">{agent.permissions.merge ? 2 : agent.permissions.push ? 1 : 0}</div>
                <div className="text-[9.5px] uppercase tracking-wider text-faint">{t('team.permissions')}</div>
              </div>
            </div>
          </div>

          <Tabs defaultValue="overview" className="mt-4">
            <TabsList>
              <TabsTrigger value="overview">{t('team.inProgress')}</TabsTrigger>
              <TabsTrigger value="memory">{t('team.memory')}</TabsTrigger>
              <TabsTrigger value="quota">{t('team.quota')}</TabsTrigger>
              <TabsTrigger value="permissions">{t('team.permissions')}</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="pt-3">
              <div className="space-y-2">
                {active.length ? (
                  active.map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => navigate(`/t/${task.id}`)}
                      className="flex w-full items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-left hover:border-line-strong"
                    >
                      <span className={cn('h-1.5 w-1.5 rounded-full', PHASE_META[task.phase].dot)} />
                      <span className="font-mono text-[10px] text-faint">#{task.seq}</span>
                      <span className="min-w-0 flex-1 truncate text-[12px] text-ink">{task.title}</span>
                      <span className="text-[10.5px] text-faint">{formatRelative(task.updatedAt, language)}</span>
                    </button>
                  ))
                ) : (
                  <EmptyState title={t('team.noTasks')} />
                )}
              </div>
            </TabsContent>

            <TabsContent value="memory" className="pt-3">
              <div className="rounded-xl border border-line bg-surface p-3">
                <div className="mb-1.5 text-[11px] text-faint">{t('team.memorySummary')}</div>
                <Textarea value={summaryDraft} onChange={(event) => setSummaryDraft(event.target.value)} className="min-h-[110px] text-[11.5px]" placeholder={t('team.memorySummaryPlaceholder')} />
                <div className="mt-1.5 flex justify-end">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={saveAgentMemory.isPending}
                    onClick={() => saveAgentMemory.mutate({ agentId: agent.id, content: summaryDraft })}
                  >
                    {t('common.save')}
                  </Button>
                </div>
              </div>
              <div className="mt-3 rounded-xl border border-line bg-surface">
                <div className="flex items-center gap-2 border-b border-line px-3 py-2">
                  <Brain className="h-3.5 w-3.5 text-brand" />
                  <span className="text-[12px] font-medium text-ink">{t('team.memory')}</span>
                  <div className="ml-auto flex items-center gap-1.5">
                    <Input
                      value={memoryDraft}
                      onChange={(event) => setMemoryDraft(event.target.value)}
                      placeholder={t('team.memoryPlaceholder')}
                      className="h-7 w-[260px] text-[11.5px]"
                    />
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!memoryDraft.trim() || addMemory.isPending}
                      onClick={() => {
                        addMemory.mutate(
                          { agentId: agent.id, content: memoryDraft.trim() },
                          {
                            onSuccess: () => {
                              setMemoryDraft('');
                            },
                          },
                        );
                      }}
                    >
                      <Plus className="h-3 w-3" />
                      {t('common.add')}
                    </Button>
                  </div>
                </div>
                <div className="divide-y divide-line/70">
                  {(memories.data ?? []).map((memory) => (
                    <div key={memory.id} className="group flex items-start gap-2 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[12px] leading-5 text-ink">{memory.content}</div>
                        <div className="mt-0.5 text-[10px] text-faint">
                          {memory.source} · {formatRelative(memory.createdAt, language)}
                        </div>
                      </div>
                      <IconButton
                        className="opacity-0 group-hover:opacity-100"
                        onClick={() => deleteMemory.mutate({ agentId: agent.id, memoryId: memory.id })}
                        aria-label={t('common.delete')}
                      >
                        <Trash2 className="h-3 w-3 text-danger" />
                      </IconButton>
                    </div>
                  ))}
                  {!memories.data?.length ? <EmptyState title={t('team.noMemory')} /> : null}
                </div>
              </div>
            </TabsContent>

            <TabsContent value="quota" className="pt-3">
              <div className="mb-3 rounded-xl border border-line bg-surface p-4">
                <div className="mb-2 flex items-center justify-between">
                  <div className="text-[12px] font-medium text-ink">{t('team.accounts')}</div>
                  <Badge tone="neutral">{(accounts.data?.accounts ?? []).length}</Badge>
                </div>
                <div className="space-y-1.5">
                  {(accounts.data?.accounts ?? []).length ? (
                    (accounts.data?.accounts ?? []).map((account) => (
                      <div key={account.id} className="flex items-center gap-2 rounded-lg border border-line/70 px-2 py-1.5 text-[11.5px]">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-ink">
                            <span className="truncate">{account.label}</span>
                            {agent.accountLabel === account.label ? <Badge tone="success">{t('team.activeAccount')}</Badge> : null}
                          </div>
                          <div className="truncate text-[10.5px] text-faint">
                            {account.model || t('team.accountDefaultModel')}
                            {account.quotaRemaining == null ? '' : ` · ${t('team.quotaRemaining')} ${account.quotaRemaining}`}
                          </div>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={activateAccount.isPending || agent.accountLabel === account.label}
                          onClick={() => activateAccount.mutate({ accountId: account.id, agentId: agent.id }, { onError: (error) => alert(error.message) })}
                        >
                          {t('team.switchTo')}
                        </Button>
                        <IconButton title={t('common.delete')} aria-label={t('common.delete')} onClick={() => deleteAccount.mutate({ accountId: account.id, agentId: agent.id })}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </IconButton>
                      </div>
                    ))
                  ) : (
                    <div className="py-2 text-[11px] text-faint">{t('team.noAccounts')}</div>
                  )}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <Input value={newAccountLabel} onChange={(event) => setNewAccountLabel(event.target.value)} placeholder={t('team.accountLabelHint')} className="h-7 text-[11.5px]" />
                  <Input value={newAccountModel} onChange={(event) => setNewAccountModel(event.target.value)} placeholder={t('team.accountModelHint')} className="h-7 text-[11.5px]" />
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={addAccount.isPending || !newAccountLabel.trim()}
                    onClick={() => {
                      addAccount.mutate(
                        { agentId: agent.id, label: newAccountLabel.trim(), model: newAccountModel.trim() || null },
                        { onSuccess: () => { setNewAccountLabel(''); setNewAccountModel(''); }, onError: (error) => alert(error.message) },
                      );
                    }}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    {t('common.add')}
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4">
                <label className="text-[11px] text-muted">
                  {t('team.accountLabel')}
                  <Input value={accountLabel} onChange={(event) => setAccountLabel(event.target.value)} className="mt-1 h-7 text-[11.5px]" placeholder={t('team.accountLabelHint')} />
                </label>
                <label className="text-[11px] text-muted">
                  {t('team.quotaRemaining')}
                  <Input type="number" value={quotaRemaining} onChange={(event) => setQuotaRemaining(event.target.value)} className="mt-1 h-7 text-[11.5px]" placeholder={t('team.quotaUnlimited')} />
                </label>
                <label className="text-[11px] text-muted">
                  {t('team.quotaResetAt')}
                  <Input type="datetime-local" value={quotaResetAt} onChange={(event) => setQuotaResetAt(event.target.value)} className="mt-1 h-7 text-[11.5px]" />
                </label>
                <label className="text-[11px] text-muted">
                  {t('team.quotaNote')}
                  <Input value={quotaNote} onChange={(event) => setQuotaNote(event.target.value)} className="mt-1 h-7 text-[11.5px]" />
                </label>
                <div className="col-span-2 flex justify-end">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={update.isPending}
                    onClick={() =>
                      update.mutate(
                        {
                          id: agent.id,
                          patch: {
                            accountLabel: accountLabel || null,
                            quotaRemaining: quotaRemaining === '' ? null : Number(quotaRemaining),
                            quotaResetAt: quotaResetAt ? new Date(quotaResetAt).getTime() : null,
                            quotaNote: quotaNote || null,
                          },
                        },
                        { onError: (error) => alert(error.message) },
                      )
                    }
                  >
                    {t('common.save')}
                  </Button>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="permissions" className="pt-3">
              <div className="rounded-xl border border-line bg-surface p-3">
                <div className="mb-2 flex items-center gap-2 text-[12px] font-medium text-ink">
                  <Shield className="h-3.5 w-3.5 text-brand" />
                  {t('team.permissions')}
                </div>
                {[
                  { key: 'push' as const, label: t('team.push') },
                  { key: 'merge' as const, label: t('team.merge') },
                  { key: 'remoteShell' as const, label: t('team.remoteShell') },
                ].map((permission) => (
                  <div key={permission.key} className="flex items-center justify-between border-t border-line/60 py-2 text-[12px] text-muted">
                    <span>{permission.label}</span>
                    <Switch checked={agent.permissions[permission.key]} onCheckedChange={() => togglePermission(permission.key)} />
                  </div>
                ))}
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </div>

      <AgentDialog open={editOpen} agent={agent} onOpenChange={setEditOpen} />
    </div>
  );
}

