import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive, ArrowUp, AtSign, Download, FileText, GitBranch, Loader2, Mic, MicOff, MoreHorizontal, Paperclip, SquarePen, Sparkles, Zap } from 'lucide-react';
import type { Message, Task } from '../../../shared/types';
import { useBootstrap, useChiefSend, useCompactTopic, useConsultAgents, useCreateTopic, useDeleteTopic, useSetTopicAutopilot, useTasks, useTopicMessages } from '../../lib/hooks';
import { useAppStore } from '../../store/app';
import { useT } from '../../i18n';
import { formatRelative } from '../../lib/format';
import { Avatar, Badge, Button, Dropdown, DropdownContent, DropdownItem, DropdownSeparator, DropdownTrigger, IconButton, Tip, cn } from '../ui';
import { Markdown } from '../Markdown';
import { toast } from 'sonner';
import { downloadFile } from '../../lib/download';
import { useSpeechInput } from '../../lib/speech';

function NoticePill({ text, tone = 'neutral' }: { text: string; tone?: 'neutral' | 'danger' }) {
  return (
    <div className="flex justify-center py-1">
      <span
        className={cn(
          'rounded-full border px-2.5 py-[2px] text-[10.5px]',
          tone === 'danger' ? 'border-danger/30 bg-danger/10 text-danger' : 'border-line bg-raised text-faint',
        )}
      >
        {text}
      </span>
    </div>
  );
}

function DigestCard({ message }: { message: Message }) {
  const t = useT();
  const meta = (message.meta ?? {}) as { source?: string; hidden?: number };
  const source =
    meta.source === 'model'
      ? t('export.sourceModel')
      : meta.source === 'cli:claude'
        ? t('export.sourceClaude')
        : meta.source === 'cli:codex'
          ? t('export.sourceCodex')
          : t('export.digestRules');
  return (
    <div className="rounded-xl border border-line bg-raised/50 px-3 py-2">
      <div className="flex items-center gap-1.5 text-[10.5px] text-faint">
        <Archive className="h-3 w-3" />
        {t('export.digestTitle')} · {source} · {meta.hidden ?? 0} → 1
      </div>
      <Markdown content={message.content} className="mt-1 text-[11.5px]" />
    </div>
  );
}

function SystemMessage({ message, onOpenTask }: { message: Message; onOpenTask: (taskId: string) => void }) {
  const t = useT();
  const meta = (message.meta ?? {}) as Record<string, unknown>;
  const labels: Record<string, string> = {
    'plan.ready': t('chat.planReady'),
    'changes.ready': t('chat.changesReady'),
    'plan.confirmed': t('chat.planConfirmed'),
    'task.done': t('chat.taskDone'),
    'run.failed': t('chat.runFailed'),
    'run.stopped': t('chat.runStopped'),
    'merge.failed': t('chat.mergeFailed'),
    'chief.digest': t('chat.chiefDigest'),
  };

  if (message.kind === 'todo-card') {
    const title = String(meta.title ?? '');
    return (
      <button
        type="button"
        onClick={() => onOpenTask(String(meta.taskId ?? ''))}
        className="group flex w-full items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-2 text-left hover:border-line-strong"
      >
        <Badge tone="brand">#{String(meta.seq ?? '')}</Badge>
        <span className="min-w-0 flex-1 truncate text-[12px] text-ink">{title}</span>
        <span className="text-[10.5px] text-faint group-hover:text-muted">{t('chat.openTask')} →</span>
      </button>
    );
  }

  if (message.kind === 'plan-chip') {
    const files = Number(meta.files ?? 0);
    const isChanges = message.content === 'changes.ready';
    return (
      <button
        type="button"
        onClick={() => onOpenTask(String(meta.taskId ?? ''))}
        className="flex w-full items-center gap-2 rounded-lg border border-brand/25 bg-brand/[0.06] px-2.5 py-2 text-left hover:bg-brand/10"
      >
        {isChanges ? <GitBranch className="h-3.5 w-3.5 text-brand" /> : <FileText className="h-3.5 w-3.5 text-brand" />}
        <span className="text-[12px] text-ink">{labels[message.content] ?? message.content}</span>
        {isChanges && files ? <span className="text-[10.5px] text-muted">{files} files</span> : null}
        <span className="ml-auto text-[10.5px] text-brand">{t('common.view')} →</span>
      </button>
    );
  }

  if (message.kind === 'error') {
    return (
      <div className="rounded-lg border border-danger/30 bg-danger/[0.06] px-3 py-2 text-[11.5px] text-danger">
        {labels[message.content] ?? t('chat.runFailed')}
        {meta.message ? <div className="mt-0.5 font-mono text-[10.5px] text-danger/80">{String(meta.message)}</div> : null}
      </div>
    );
  }

  return <NoticePill text={labels[message.content] ?? message.content} />;
}

export function Composer({ topicId, disabled }: { topicId: string | null; disabled?: boolean }) {
  const t = useT();
  const [value, setValue] = useState('');
  const send = useChiefSend();
  const consult = useConsultAgents();
  const bootstrap = useBootstrap();
  const [guests, setGuests] = useState<string[]>([]);
  const [guestOpen, setGuestOpen] = useState(false);
  const setAutopilot = useSetTopicAutopilot();
  const auto = Boolean(bootstrap.data?.topics.find((topic) => topic.id === topicId)?.autopilot);
  const ref = useRef<HTMLTextAreaElement>(null);
  const speech = useSpeechInput((text) => setValue((current) => (current ? `${current} ${text}` : text)));

  const submit = () => {
    const text = value.trim();
    if (!text || !topicId || send.isPending) return;
    if (guests.length) {
      consult.mutate(
        { topicId, text, agentIds: guests },
        {
          onError: (error: Error) => {
            toast.error(error.message);
            setValue(text);
          },
          onSuccess: () => {
            setValue('');
            setGuests([]);
          },
        },
      );
      return;
    }
    setValue('');
    send.mutate(
      { topicId, text },
      {
        onError: (error: Error) => {
          toast.error(error.message);
          setValue(text);
        },
      },
    );
  };

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(190, Math.max(24, element.scrollHeight))}px`;
  }, [value]);

  return (
    <div className="relative shrink-0 px-3 pb-3">
      {guests.length ? (
        <div className="mb-1 flex flex-wrap items-center gap-1">
          {guests.map((id) => {
            const agent = bootstrap.data?.agents.find((item) => item.id === id);
            return (
              <span key={id} className="flex items-center gap-1 rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 text-[10px] text-brand">
                {agent?.avatar} {agent?.name}
                <button type="button" onClick={() => setGuests((current) => current.filter((item) => item !== id))}>×</button>
              </span>
            );
          })}
          <span className="text-[10px] text-faint">{t('workspace.guestHint')}</span>
        </div>
      ) : null}
      {guestOpen ? (
        <div className="absolute bottom-[76px] left-3 z-20 w-[280px] rounded-xl border border-line bg-surface p-2 shadow-[var(--shadow-pop)]">
          <div className="mb-1 text-[10px] text-faint">{t('workspace.pickGuests')}</div>
          <div className="max-h-[220px] space-y-0.5 overflow-y-auto scroll-thin">
            {(bootstrap.data?.agents ?? []).map((agent) => (
              <button
                key={agent.id}
                type="button"
                onClick={() =>
                  setGuests((current) => (current.includes(agent.id) ? current.filter((item) => item !== agent.id) : current.length >= 3 ? current : [...current, agent.id]))
                }
                className={cn('flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[11px]', guests.includes(agent.id) ? 'bg-brand/10 text-brand' : 'text-muted hover:bg-raised')}
              >
                <span>{agent.avatar}</span>
                <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                <span className="text-[9px] text-faint">{agent.role}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="rounded-xl border border-line bg-surface px-3 py-2 focus-within:border-line-strong">
        <textarea
          ref={ref}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          rows={1}
          placeholder={t('workspace.composerPlaceholder')}
          className="block w-full resize-none bg-transparent text-[13px] leading-6 text-ink placeholder:text-faint focus:outline-none"
        />
        <div className="mt-1 flex items-center gap-1 text-faint">
          <Tip label="@ mention" side="top">
            <IconButton className={cn('h-7 w-7', guestOpen && 'bg-raised text-brand')} aria-label="@" onClick={() => setGuestOpen((open) => !open)}>
              <AtSign className="h-3.5 w-3.5" />
            </IconButton>
          </Tip>
          <Tip label="attach" side="top">
            <IconButton className="h-7 w-7" aria-label="attach">
              <Paperclip className="h-3.5 w-3.5" />
            </IconButton>
          </Tip>
          <button
            type="button"
            onClick={() => topicId && setAutopilot.mutate({ topicId, autopilot: !auto })}
            className={cn(
              'ml-1 rounded-md border px-1.5 py-[1px] text-[9.5px] tracking-wider',
              auto ? 'border-brand/40 bg-brand/10 text-brand' : 'border-line text-faint hover:text-muted',
            )}
            title="Autopilot"
          >
            <Zap className="mr-0.5 inline h-2.5 w-2.5" />
            AUTO
          </button>
          <span className="ml-auto text-[10px] text-faint">⏎ {t('workspace.send')}</span>
          <Tip label={speech.supported ? t('workspace.voice') : t('workspace.voiceUnsupported')} side="top">
            <IconButton
              className={cn('h-7 w-7', speech.listening && 'bg-danger/15 text-danger')}
              disabled={!speech.supported}
              aria-label={t('workspace.voice')}
              onClick={speech.toggle}
            >
              {speech.listening ? <MicOff className="h-3.5 w-3.5 animate-pulse" /> : <Mic className="h-3.5 w-3.5" />}
            </IconButton>
          </Tip>
          <Button
            variant="primary"
            size="icon"
            className="h-7 w-7"
            disabled={!value.trim() || !topicId || disabled || send.isPending || consult.isPending}
            onClick={submit}
            aria-label={t('workspace.send')}
          >
            {send.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowUp className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ChiefChat({ topicId }: { topicId: string | null }) {
  const t = useT();
  const language = useAppStore((state) => state.language);
  const navigate = useNavigate();
  const { data: messages } = useTopicMessages(topicId);
  const { data: bootstrap } = useBootstrap();
  const { data: tasks } = useTasks();
  const createTopic = useCreateTopic();
  const compact = useCompactTopic();
  const deleteTopic = useDeleteTopic();
  const [briefOpen, setBriefOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const topic = bootstrap?.topics.find((item) => item.id === topicId) ?? bootstrap?.topics[0];
  const list = messages ?? [];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [list.length]);

  const taskById = useMemo(() => {
    const map = new Map<string, Task>();
    for (const task of tasks ?? []) map.set(task.id, task);
    return map;
  }, [tasks]);

  const goTask = (id: string) => {
    if (id) navigate(`/t/${id}`);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <Avatar name="chief" emoji="🧭" color="#A78BFA" size={20} />
        <span className="truncate text-[12.5px] font-medium text-ink">{topic?.title ?? t('workspace.chat')}</span>
        {topic?.brief?.waiting ? (
          <button type="button" onClick={() => setBriefOpen((open) => !open)} className="ml-1">
            <Badge tone="waiting">{topic.brief.waiting} {t('workspace.briefWaiting')}</Badge>
          </button>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          <Dropdown>
            <DropdownTrigger asChild>
              <IconButton aria-label={t('export.title')} disabled={!topic}>
                <MoreHorizontal className="h-3.5 w-3.5" />
              </IconButton>
            </DropdownTrigger>
            <DropdownContent align="end">
              <DropdownItem disabled={!topic} onSelect={() => topic && void downloadFile(`/api/topics/${topic.id}/export?format=md`).catch((error: Error) => toast.error(error.message))}>
                {t('export.markdown')}
              </DropdownItem>
              <DropdownItem disabled={!topic} onSelect={() => topic && void downloadFile(`/api/topics/${topic.id}/export?format=json`).catch((error: Error) => toast.error(error.message))}>
                {t('export.json')}
              </DropdownItem>
              <DropdownSeparator />
              <DropdownItem
                disabled={!topic || compact.isPending}
                onSelect={() =>
                  topic &&
                  compact.mutate(topic.id, {
                    onSuccess: (result) =>
                      result.compacted
                        ? toast.success(`${t('export.compacted')} · ${result.hidden} → 1 · ${result.source}`)
                        : toast.info(t('export.compactNoop')),
                    onError: (error: Error) => toast.error(error.message),
                  })
                }
              >
                {t('export.compact')}
              </DropdownItem>
              <DropdownSeparator />
              <DropdownItem
                danger
                disabled={!topic}
                onSelect={() => {
                  if (!topic) return;
                  if (!window.confirm(t('settings.deleteTopicConfirm'))) return;
                  deleteTopic.mutate(topic.id, {
                    onSuccess: () => {
                      const next = (bootstrap?.topics ?? []).find((item) => item.id !== topic.id) ?? null;
                      useAppStore.getState().setTopic(next?.id ?? null);
                      toast.success(t('settings.deleteTopic'));
                    },
                    onError: (error: Error) => toast.error(error.message),
                  });
                }}
              >
                {t('settings.deleteTopic')}
              </DropdownItem>
            </DropdownContent>
          </Dropdown>
          <Tip label={t('nav.newTopic')} side="top">
            <IconButton
              onClick={() =>
                createTopic.mutate(t('workspace.newTopicTitle'), {
                  onSuccess: (created) => useAppStore.getState().setTopic(created.id),
                })
              }
              aria-label={t('nav.newTopic')}
            >
              <SquarePen className="h-3.5 w-3.5" />
            </IconButton>
          </Tip>
        </div>
      </header>

      {briefOpen && topic?.brief ? (
        <div className="border-b border-line bg-raised/50 px-3 py-2.5 text-[11.5px] leading-5">
          <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-faint">
            <Sparkles className="h-3 w-3" /> {t('workspace.topicBrief')}
          </div>
          <div className="mt-1 space-y-1 text-muted">
            <div><span className="text-faint">{t('workspace.briefGoal')}：</span>{topic.brief.goal}</div>
            <div><span className="text-faint">{t('workspace.briefProgress')}：</span>{topic.brief.progress}</div>
            <div><span className="text-faint">{t('workspace.briefNext')}：</span>{topic.brief.next}</div>
          </div>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 scroll-thin">
        {!list.length ? (
          <div className="mx-auto mt-10 max-w-[420px] text-center">
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-line bg-raised text-[18px]">🧭</div>
            <div className="text-[15px] font-semibold text-ink">{t('workspace.welcomeTitle')}</div>
            <div className="mt-1 text-[11.5px] leading-5 text-muted">{t('workspace.welcomeSub')}</div>
            <div className="mt-4 flex flex-col gap-2">
              {[t('workspace.starter1'), t('workspace.starter2'), t('workspace.starter3')].map((starter) => (
                <button
                  key={starter}
                  type="button"
                  className="rounded-lg border border-line bg-surface px-3 py-2 text-left text-[11.5px] text-muted hover:border-line-strong hover:text-ink"
                  onClick={() => {
                    const element = document.querySelector<HTMLTextAreaElement>('textarea');
                    if (element) {
                      element.value = starter;
                      element.dispatchEvent(new Event('input', { bubbles: true }));
                      element.focus();
                    }
                  }}
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {list.map((message) => {
              if (message.kind === 'digest') {
                return <DigestCard key={message.id} message={message} />;
              }
              if (message.role === 'system') {
                return <SystemMessage key={message.id} message={message} onOpenTask={goTask} />;
              }
              const isUser = message.role === 'user';
              const author: { name: string; avatar?: string; color?: string } = isUser
                ? { name: bootstrap?.members[0]?.name ?? 'You', color: '#6EA8FE' }
                : message.role === 'chief'
                  ? { name: 'Chief', avatar: '🧭', color: '#A78BFA' }
                  : { name: String(message.meta?.agentName ?? 'Agent'), avatar: String(message.meta?.avatar ?? '🤖'), color: String(message.meta?.color ?? '#34D3B4') };
              void taskById;
              return (
                <div key={message.id} className={cn('flex gap-2.5', isUser && 'flex-row-reverse')}>
                  <Avatar name={author?.name} emoji={author?.avatar} color={author?.color} size={22} className="mt-0.5" />
                  <div className={cn('min-w-0 max-w-[92%]', isUser && 'flex flex-col items-end')}>
                    <div className="mb-0.5 flex items-center gap-1.5 text-[10px] text-faint">
                      <span>{isUser ? t('chat.you') : message.role === 'chief' ? t('chat.chief') : author?.name}</span>
                      <span>·</span>
                      <span>{formatRelative(message.createdAt, language)}</span>
                    </div>
                    <div
                      className={cn(
                        'rounded-xl border px-3 py-2 text-[12.5px] leading-6',
                        isUser ? 'border-brand/25 bg-brand/[0.07] text-ink' : 'border-line bg-surface text-ink',
                      )}
                    >
                      {isUser ? <div className="whitespace-pre-wrap">{message.content}</div> : <Markdown content={message.content} />}
                    </div>
                  </div>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <Composer topicId={topicId} />
    </div>
  );
}
