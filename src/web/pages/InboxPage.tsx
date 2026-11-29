import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Inbox, UserRound } from 'lucide-react';
import { useMarkNotificationsRead, useNotifications } from '../lib/hooks';
import { useT } from '../i18n';
import { useAppStore } from '../store/app';
import { Badge, Button, EmptyState, cn } from '../components/ui';
import { formatRelative } from '../lib/format';
import type { Notification } from '../../shared/types';

const BODY_LABEL: Record<string, 'gate.plan' | 'gate.changes' | 'run.failed' | 'done' | string> = {
  'gate.plan': '计划待确认',
  'gate.changes': '变更待验收',
  'run.failed': '运行失败',
  'review.ready': '复审完成',
  done: '已完成',
};

export function InboxPage() {
  const t = useT();
  const navigate = useNavigate();
  const language = useAppStore((state) => state.language);
  const { data } = useNotifications();
  const markRead = useMarkNotificationsRead();
  const items = data ?? [];

  const icon = (item: Notification) => {
    if (item.kind === 'failed') return <AlertTriangle className="h-3.5 w-3.5 text-danger" />;
    if (item.kind === 'done') return <CheckCircle2 className="h-3.5 w-3.5 text-success" />;
    if (item.kind === 'info') return <CheckCircle2 className="h-3.5 w-3.5 text-review" />;
    return <UserRound className="h-3.5 w-3.5 text-waiting" />;
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <Inbox className="h-4 w-4 text-brand" />
        <span className="text-[13px] font-medium text-ink">{t('inbox.title')}</span>
        <span className="text-[11px] text-faint">{items.filter((item) => !item.read).length}</span>
        <div className="ml-auto">
          <Button variant="ghost" size="sm" onClick={() => markRead.mutate(undefined)}>
            {t('inbox.markAll')}
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
        {!items.length ? (
          <EmptyState icon={<Inbox className="h-6 w-6" />} title={t('inbox.empty')} />
        ) : (
          <div className="mx-auto max-w-[820px] overflow-hidden rounded-xl border border-line bg-surface">
            {items.map((item, index) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (!item.read) markRead.mutate(item.id);
                  if (item.taskId) navigate(`/t/${item.taskId}`);
                }}
                className={cn(
                  'flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left hover:bg-raised/60',
                  index > 0 && 'border-t border-line/60',
                  !item.read && 'bg-raised/30',
                )}
              >
                {icon(item)}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] text-ink">{item.title}</span>
                  <span className="block text-[10.5px] text-faint">{BODY_LABEL[item.body] ?? item.body}</span>
                </span>
                {!item.read ? <span className="h-1.5 w-1.5 rounded-full bg-brand" /> : null}
                <span className="w-[76px] text-right text-[10.5px] text-faint">{formatRelative(item.createdAt, language)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function InboxBadge({ count }: { count: number }) {
  return <Badge tone="waiting">{count}</Badge>;
}
