import { useState } from 'react';
import { Bot, Copy, RefreshCw, Trash2 } from 'lucide-react';
import { useBotConfig, useCreateBotToken, useDeleteBotToken } from '../lib/hooks';
import { useT } from '../i18n';
import { Button } from './ui';
import { toast } from 'sonner';

export function BotSettings() {
  const t = useT();
  const config = useBotConfig();
  const create = useCreateBotToken();
  const remove = useDeleteBotToken();
  const [token, setToken] = useState('');
  const endpoint = `${window.location.origin}/api/bots/message`;

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-2">
        <Bot className="h-3.5 w-3.5 text-brand" />
        <h2 className="text-[13px] font-semibold text-ink">{t('settings.bots')}</h2>
        <span className={`rounded-full px-1.5 py-[1px] text-[9px] ${config.data?.configured ? 'bg-success/15 text-success' : 'bg-raised text-faint'}`}>
          {config.data?.configured ? t('task.githubConfigured') : t('settings.oauthNotConfigured')}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="secondary"
            size="xs"
            disabled={create.isPending}
            onClick={() =>
              create.mutate(undefined, {
                onSuccess: (result) => setToken(result.token),
                onError: (error) => toast.error(error.message),
              })
            }
          >
            <RefreshCw className="mr-1 h-3 w-3" />
            {config.data?.configured ? t('settings.botRotate') : t('settings.botCreate')}
          </Button>
          {config.data?.configured ? (
            <Button variant="ghost" size="xs" onClick={() => remove.mutate()}>
              <Trash2 className="h-3 w-3 text-danger" />
            </Button>
          ) : null}
        </div>
      </div>
      <p className="mt-1.5 text-[11px] text-faint">{t('settings.botsHint')}</p>
      {token ? (
        <div className="mt-2 rounded-lg border border-brand/30 bg-brand/[0.06] p-2.5">
          <div className="text-[10px] text-faint">{t('settings.botTokenOnce')}</div>
          <div className="mt-1 flex items-center gap-1.5">
            <code className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-brand">{token}</code>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                void navigator.clipboard.writeText(token).catch(() => undefined);
                toast.success(t('common.copied'));
              }}
            >
              <Copy className="h-3 w-3" />
            </Button>
          </div>
        </div>
      ) : null}
      <div className="mt-2 rounded-lg bg-canvas px-2.5 py-2 font-mono text-[10px] text-muted">
        POST {endpoint}
        <br />
        x-yfy-bot-token: &lt;token&gt;
        <br />
        {'{"text":"把首页改版做完","topicId":"可选"}'}
      </div>
    </section>
  );
}
