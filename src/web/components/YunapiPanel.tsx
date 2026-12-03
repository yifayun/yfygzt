import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Sparkles } from 'lucide-react';
import { YUNAPI, findYunapiProvider, suggestAgentModelRole } from '../../shared/yunapi';
import { useBootstrap, useConfigureYunapi } from '../lib/hooks';
import { api } from '../lib/api';
import { useT } from '../i18n';
import { Badge, Button, Field, Input, Spinner, Switch } from './ui';
import { toast } from 'sonner';

/** Built-in Yunapi relay: paste a key to wire decision model + multi-agent. */
export function YunapiPanel() {
  const t = useT();
  const { data } = useBootstrap();
  const configure = useConfigureYunapi();
  const existing = findYunapiProvider(data?.providers ?? []);
  const agents = data?.agents ?? [];
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState<string>(YUNAPI.defaultModel);
  const [models, setModels] = useState<string[]>([]);
  const [fetching, setFetching] = useState(false);
  const [useAsDecision, setUseAsDecision] = useState(true);
  const [applyToAgents, setApplyToAgents] = useState(true);
  const [splitModels, setSplitModels] = useState(false);
  const [agentModels, setAgentModels] = useState<Record<string, string>>({});

  useEffect(() => {
    if (existing?.model) setModel(existing.model);
  }, [existing?.id, existing?.model]);

  const agentRosterKey = agents.map((agent) => `${agent.id}:${agent.model ?? ''}`).join('|');
  useEffect(() => {
    setAgentModels((prev) => {
      const next: Record<string, string> = {};
      for (const agent of agents) {
        next[agent.id] = prev[agent.id] || agent.model || model;
      }
      return next;
    });
  }, [agentRosterKey, model, agents]);

  const roleHint = useMemo(
    () =>
      Object.fromEntries(
        agents.map((agent) => {
          const role = suggestAgentModelRole(agent);
          return [agent.id, role === 'chief' ? t('settings.yunapiRoleChief') : role === 'reviewer' ? t('settings.yunapiRoleReviewer') : t('settings.yunapiRoleWorker')];
        }),
      ) as Record<string, string>,
    [agents, t],
  );

  const fetchModels = async () => {
    setFetching(true);
    try {
      const result = await api.post<{ models: string[] }>('/api/providers/models', {
        baseUrl: YUNAPI.baseUrl,
        apiKey: apiKey || undefined,
        providerId: existing?.id,
      });
      setModels(result.models ?? []);
      toast.success(result.models?.length ? `${result.models.length} ${t('settings.modelsFound')}` : t('settings.modelsEmpty'));
      if (result.models?.length && !result.models.includes(model)) {
        setModel(result.models[0]!);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setFetching(false);
    }
  };

  const submit = () => {
    if (!apiKey.trim() && !existing?.hasKey) {
      toast.error(t('settings.yunapiNeedKey'));
      return;
    }
    if (!model.trim()) {
      toast.error(t('settings.yunapiNeedModel'));
      return;
    }
    const overrides =
      applyToAgents && splitModels
        ? Object.fromEntries(
            Object.entries(agentModels)
              .map(([id, value]) => [id, value.trim()])
              .filter(([, value]) => Boolean(value)),
          )
        : undefined;
    configure.mutate(
      {
        apiKey: apiKey.trim() || undefined,
        model: model.trim(),
        useAsDecision,
        applyToAgents,
        agentModels: overrides,
        test: true,
      },
      {
        onSuccess: (result) => {
          setApiKey('');
          if (result.test && !result.test.ok) {
            toast.error(
              `${t('settings.yunapiSaved', { agents: String(result.agentsUpdated), model: result.provider.model })} · ${t('settings.yunapiTestFail', { error: result.test.error ?? 'failed' })}`,
            );
            return;
          }
          toast.success(
            result.test?.ok
              ? t('settings.yunapiSavedOk', {
                  agents: String(result.agentsUpdated),
                  model: result.provider.model,
                })
              : t('settings.yunapiSaved', {
                  agents: String(result.agentsUpdated),
                  model: result.provider.model,
                }),
          );
        },
        onError: (error: Error) => toast.error(error.message),
      },
    );
  };

  return (
    <section className="rounded-xl border border-brand/30 bg-surface p-4">
      <div className="flex items-center gap-2">
        <Sparkles className="h-3.5 w-3.5 text-brand" />
        <h2 className="text-[12px] font-semibold text-ink">{t('settings.yunapi')}</h2>
        <Badge tone={existing?.hasKey ? 'success' : 'neutral'}>{existing?.hasKey ? t('settings.yunapiReady') : t('settings.yunapiBuiltin')}</Badge>
        <a
          href={YUNAPI.siteUrl}
          target="_blank"
          rel="noreferrer"
          className="ml-auto inline-flex items-center gap-1 text-[10.5px] text-faint hover:text-brand"
        >
          api.yunapi.sbs
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>
      <p className="mt-1.5 text-[11px] leading-5 text-faint">{t('settings.yunapiHint')}</p>

      <div className="mt-3 space-y-2.5">
        <Field label={t('settings.apiKey')} hint={existing?.hasKey ? t('settings.keyKeepHint') : t('settings.yunapiKeyHint')}>
          <Input
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder="sk-…"
            autoComplete="off"
          />
        </Field>

        <Field label={t('settings.modelId')} hint={t('settings.modelsHint')}>
          <div className="flex items-center gap-1.5">
            <Input
              className="min-w-0 flex-1"
              list="yunapi-model-options"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder={YUNAPI.defaultModel}
            />
            <datalist id="yunapi-model-options">
              {models.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
            <Button className="shrink-0 whitespace-nowrap" variant="secondary" size="sm" disabled={fetching || (!apiKey.trim() && !existing?.hasKey)} onClick={() => void fetchModels()}>
              {fetching ? <Spinner size={12} /> : null}
              {t('settings.fetchModels')}
            </Button>
          </div>
        </Field>

        <div className="rounded-lg border border-line/70 bg-canvas/40 px-3 py-2.5 space-y-2">
          <div className="flex items-center justify-between text-[12px] text-muted">
            <div>
              <div className="text-ink">{t('settings.yunapiDecision')}</div>
              <div className="text-[10.5px] text-faint">{t('settings.yunapiDecisionHint')}</div>
            </div>
            <Switch checked={useAsDecision} onCheckedChange={setUseAsDecision} />
          </div>
          <div className="flex items-center justify-between border-t border-line/50 pt-2 text-[12px] text-muted">
            <div>
              <div className="text-ink">{t('settings.yunapiAgents')}</div>
              <div className="text-[10.5px] text-faint">{t('settings.yunapiAgentsHint')}</div>
            </div>
            <Switch checked={applyToAgents} onCheckedChange={setApplyToAgents} />
          </div>
          {applyToAgents ? (
            <div className="flex items-center justify-between border-t border-line/50 pt-2 text-[12px] text-muted">
              <div>
                <div className="text-ink">{t('settings.yunapiSplit')}</div>
                <div className="text-[10.5px] text-faint">{t('settings.yunapiSplitHint')}</div>
              </div>
              <Switch checked={splitModels} onCheckedChange={setSplitModels} />
            </div>
          ) : null}
        </div>

        {applyToAgents && splitModels && agents.length ? (
          <div className="space-y-2 rounded-lg border border-line/70 p-2.5">
            <div className="text-[11px] font-medium text-ink">{t('settings.yunapiAgentModels')}</div>
            {agents.map((agent) => (
              <div key={agent.id} className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[11.5px] text-ink">
                    {agent.avatar} {agent.name}
                  </div>
                  <div className="text-[10px] text-faint">{roleHint[agent.id]}</div>
                </div>
                <Input
                  list={`yunapi-agent-model-${agent.id}`}
                  className="h-7 w-[180px] text-[11px]"
                  value={agentModels[agent.id] ?? model}
                  onChange={(event) => setAgentModels((state) => ({ ...state, [agent.id]: event.target.value }))}
                  placeholder={model}
                />
                <datalist id={`yunapi-agent-model-${agent.id}`}>
                  {models.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
              </div>
            ))}
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="text-[10.5px] text-faint font-mono">{YUNAPI.baseUrl}</div>
          <Button
            variant="primary"
            size="sm"
            disabled={configure.isPending || !model.trim() || (!apiKey.trim() && !existing?.hasKey)}
            onClick={submit}
          >
            {configure.isPending ? <Spinner size={12} /> : null}
            {t('settings.yunapiApply')}
          </Button>
        </div>
      </div>
    </section>
  );
}
