import { useEffect, useState } from 'react';
import { useState as useLocalState } from 'react';
import { Eye, EyeOff, FolderOpen, KeyRound, Monitor, Moon, Palette, Pencil, Plug, Plus, Sun, Trash2 } from 'lucide-react';
import {
  useBootstrap,
  useCreateConnection,
  useDeleteConnection,
  useDeleteProvider,
  useConnectorConfig,
  useGithubConfig,
  useGithubIssueConfig,
  useMcpConfig,
  useCreateSchedule,
  useDeleteSchedule,
  useRunDueSchedules,
  useSaveConnectorConfig,
  useSaveGithubIssueConfig,
  useSyncConnectors,
  useSchedules,
  useSyncGithubIssues,
  useAddRemote,
  useBrowseRemote,
  useCheckRemote,
  useDeleteRemote,
  useInstallManifest,
  useInstallPlugin,
  usePluginMarket,
  usePluginRegistry,
  usePluginUpdates,
  useRemotes,
  useNetwork,
  usePlugins,
  useSetPluginEnabled,
  useUninstallPlugin,
  useUpdateAllPlugins,
  useUpdatePlugin,
  useUpdateSchedule,
  useUsageSummary,
  useSaveGithubToken,
  useRotateMcp,
  useSaveSettings,
  useTestConnection,
  useTestProvider,
} from '../lib/hooks';
import { useAppStore, type Theme } from '../store/app';
import type { Provider } from '../../shared/types';
import { useT } from '../i18n';
import { bridge } from '../lib/api';
import { Badge, Button, CopyButton, Field, Input, Select, cn } from '../components/ui';
import { RuntimeTemplates } from '../components/RuntimeTemplates';
import { ProviderDialog } from '../components/dialogs/ProviderDialog';
import { OAuthSettings } from '../components/OAuthSettings';
import { BotSettings } from '../components/BotSettings';
import { DaemonSettings } from '../components/DaemonSettings';
import { SecretSettings } from '../components/SecretSettings';
import { MemberSettings } from '../components/MemberSettings';
import { PushSettings } from '../components/PushSettings';
import { EnterpriseSettings } from '../components/EnterpriseSettings';
import { ConnectorDrawer } from '../components/ConnectorDrawer';
import { YunapiPanel } from '../components/YunapiPanel';
import { UpdatePanel } from '../components/UpdatePanel';
import { toast } from 'sonner';

const THEMES: { value: Theme; icon: React.ReactNode }[] = [
  { value: 'dark', icon: <Moon className="h-3.5 w-3.5" /> },
  { value: 'light', icon: <Sun className="h-3.5 w-3.5" /> },
  { value: 'blue', icon: <Palette className="h-3.5 w-3.5" /> },
  { value: 'system', icon: <Monitor className="h-3.5 w-3.5" /> },
];

export function SettingsPage() {
  const t = useT();
  const { data } = useBootstrap();
  const { theme, setTheme, language, setLanguage } = useAppStore();
  const saveSettings = useSaveSettings();
  const deleteProvider = useDeleteProvider();
  const testProvider = useTestProvider();
  const mcp = useMcpConfig();
  const rotateMcp = useRotateMcp();
  const [showMcpToken, setShowMcpToken] = useLocalState(false);
  const createConnection = useCreateConnection();
  const deleteConnection = useDeleteConnection();
  const testConnection = useTestConnection();
  const [connForm, setConnForm] = useLocalState({ name: '', url: '', token: '' });
  const [connTools, setConnTools] = useLocalState<Record<string, string[]>>({});
  const [providerOpen, setProviderOpen] = useState(false);
  const [license, setLicense] = useState<{ valid: boolean; deviceCode: string | null; expiresAt: string | null; sponsor: boolean; bypass?: boolean } | null>(null);
  const github = useGithubConfig();
  const saveGithubToken = useSaveGithubToken();
  const [githubToken, setGithubToken] = useState('');
  const issueConfig = useGithubIssueConfig();
  const saveIssueConfig = useSaveGithubIssueConfig();
  const syncIssues = useSyncGithubIssues();
  const [issueLabel, setIssueLabel] = useState('');
  const connectors = useConnectorConfig();
  const saveConnectors = useSaveConnectorConfig();
  const syncConnectors = useSyncConnectors();
  const [connProject, setConnProject] = useState('');
  const [browseOpen, setBrowseOpen] = useState(false);
  const [slackToken, setSlackToken] = useState('');
  const [slackChannel, setSlackChannel] = useState('');
  const [linearKey, setLinearKey] = useState('');
  const [linearTeam, setLinearTeam] = useState('');
  const [jiraDomain, setJiraDomain] = useState('');
  const [jiraEmail, setJiraEmail] = useState('');
  const [jiraToken, setJiraToken] = useState('');
  const [jiraJql, setJiraJql] = useState('');
  const usage = useUsageSummary();
  const network = useNetwork();
  const remotes = useRemotes();
  const addRemote = useAddRemote();
  const deleteRemote = useDeleteRemote();
  const checkRemote = useCheckRemote();
  const browseRemote = useBrowseRemote();
  const [remoteBrowse, setRemoteBrowse] = useState<Record<string, { projects: { id: string; name: string }[]; tasks: { id: string; seq: number; title: string; phase: string }[] }>>({});
  const [remoteName, setRemoteName] = useState('');
  const [remoteUrl, setRemoteUrl] = useState('');
  const [remoteToken, setRemoteToken] = useState('');
  const [remoteStatus, setRemoteStatus] = useState<Record<string, string>>({});
  const plugins = usePlugins();
  const installPlugin = useInstallPlugin();
  const setPluginEnabled = useSetPluginEnabled();
  const uninstallPlugin = useUninstallPlugin();
  const pluginMarket = usePluginMarket();
  const pluginUpdates = usePluginUpdates();
  const updatePlugin = useUpdatePlugin();
  const updateAllPlugins = useUpdateAllPlugins();
  const pluginRegistry = usePluginRegistry();
  const installManifest = useInstallManifest();
  const [registryUrl, setRegistryUrl] = useState('https://raw.githubusercontent.com/yifayun/yfygzt/main/plugins/registry.json');
  const [pluginQuery, setPluginQuery] = useState('');
  const [pluginCategory, setPluginCategory] = useState('all');
  const [remotePlugins, setRemotePlugins] = useState<{ id: string; name: string; version: string }[]>([]);
  const [restoreSession, setRestoreSession] = useState(true);
  const [quotaEnabled, setQuotaEnabled] = useState(false);
  const [dailyTokens, setDailyTokens] = useState('0');
  const [monthlyTokens, setMonthlyTokens] = useState('0');
  const schedules = useSchedules();
  const createSchedule = useCreateSchedule();
  const updateSchedule = useUpdateSchedule();
  const deleteSchedule = useDeleteSchedule();
  const runDue = useRunDueSchedules();
  const [scheduleTitle, setScheduleTitle] = useState('');
  const [scheduleSpec, setScheduleSpec] = useState('');
  const [scheduleInterval, setScheduleInterval] = useState('60');
  const [scheduleDailyTime, setScheduleDailyTime] = useState('');
  const [scheduleMode, setScheduleMode] = useState<'plan' | 'run'>('plan');
  const [scheduleProject, setScheduleProject] = useState('');

  useEffect(() => {
    if (!scheduleProject && data?.projects.length) setScheduleProject(data.projects[0].id);
  }, [data?.projects, scheduleProject]);

  useEffect(() => {
    const settings = data?.settings;
    if (!settings) return;
    setRestoreSession(settings.restoreSession !== false);
    setQuotaEnabled(Boolean(settings.usageQuotaEnabled));
    setDailyTokens(String(settings.usageDailyTokens ?? 0));
    setMonthlyTokens(String(settings.usageMonthlyTokens ?? 0));
  }, [data?.settings]);

  useEffect(() => {
    if (!connectors.data) return;
    setConnProject(connectors.data.projectId);
    setSlackChannel(connectors.data.slack.channel);
    setLinearTeam(connectors.data.linear.team);
    setJiraDomain(connectors.data.jira.domain);
    setJiraEmail(connectors.data.jira.email);
    setJiraJql(connectors.data.jira.jql);
  }, [connectors.data]);

  useEffect(() => {
    if (issueConfig.data) setIssueLabel(issueConfig.data.label);
  }, [issueConfig.data]);

  useEffect(() => {
    void window.yfy?.licenseStatus?.().then(setLicense).catch(() => undefined);
  }, []);
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null);

  const providers = data?.providers ?? [];
  const connections = data?.connections ?? [];
  const machine = data?.machines.find((item) => item.kind === 'local');
  const routerMode = data?.settings.routerMode ?? 'heuristic';
  const routerProviderId = data?.settings.routerProviderId ?? '';

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 flex-col justify-center border-b border-line px-5">
        <span className="text-[14px] font-semibold tracking-tight text-ink">{t('settings.title')}</span>
        <span className="text-[10.5px] text-faint">{t('settings.subtitle')}</span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
        <div className="mx-auto max-w-[860px] space-y-4">
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <h2 className="text-[13px] font-semibold text-ink">{t('settings.appearance')}</h2>
            <div className="mt-3 flex items-center justify-between text-[12px] text-muted">
              <span>{t('settings.theme')}</span>
              <div className="flex items-center gap-1 rounded-lg border border-line p-0.5">
                {THEMES.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setTheme(item.value)}
                    className={cn(
                      'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px]',
                      theme === item.value ? 'bg-raised text-ink' : 'text-faint hover:text-muted',
                    )}
                  >
                    {item.icon}
                    {t(`settings.${item.value}` as never)}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-line/60 pt-2.5 text-[12px] text-muted">
              <span>{t('settings.density')}</span>
              <div className="flex items-center gap-1 rounded-lg border border-line p-0.5">
                {(['comfortable', 'compact'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => {
                      document.documentElement.dataset.density = value;
                      saveSettings.mutate({ uiDensity: value });
                    }}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-[11.5px]',
                      (data?.settings.uiDensity ?? 'comfortable') === value ? 'bg-raised text-ink' : 'text-faint hover:text-muted',
                    )}
                  >
                    {t(value === 'compact' ? 'settings.compact' : 'settings.comfortable')}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-line/60 pt-2.5 text-[12px] text-muted">
              <span>{t('settings.language')}</span>
              <div className="flex items-center gap-1 rounded-lg border border-line p-0.5">
                <button
                  type="button"
                  onClick={() => setLanguage('zh-CN')}
                  className={cn('rounded-md px-2.5 py-1 text-[11.5px]', language === 'zh-CN' ? 'bg-raised text-ink' : 'text-faint hover:text-muted')}
                >
                  中文
                </button>
                <button
                  type="button"
                  onClick={() => setLanguage('en-US')}
                  className={cn('rounded-md px-2.5 py-1 text-[11.5px]', language === 'en-US' ? 'bg-raised text-ink' : 'text-faint hover:text-muted')}
                >
                  English
                </button>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <h2 className="text-[13px] font-semibold text-ink">{t('settings.router')}</h2>
            <p className="mt-1.5 text-[11px] leading-5 text-faint">{t('settings.routerHint')}</p>
            <div className="mt-2 space-y-2 text-[12px] text-muted">
              <div className="flex items-center justify-between">
                <span>{t('settings.routerMode')}</span>
                <Select
                  className="h-7 w-[260px] text-[11.5px]"
                  value={routerMode}
                  onChange={(event) => saveSettings.mutate({ routerMode: event.target.value as 'heuristic' | 'llm' })}
                >
                  <option value="heuristic">{t('settings.routerHeuristic')}</option>
                  <option value="llm">{t('settings.routerLlm')}</option>
                </Select>
              </div>
              {routerMode === 'llm' ? (
                <div className="flex items-center justify-between">
                  <span>{t('settings.routerProvider')}</span>
                  <Select
                    className="h-7 w-[260px] text-[11.5px]"
                    value={routerProviderId}
                    onChange={(event) => saveSettings.mutate({ routerProviderId: event.target.value || null })}
                  >
                    <option value="">{t('settings.routerAuto')}</option>
                    {providers.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} · {item.model}
                      </option>
                    ))}
                  </Select>
                </div>
              ) : null}
              {routerMode === 'llm' && providers.length === 0 ? (
                <div className="text-[11px] text-waiting">{t('settings.routerNoProvider')}</div>
              ) : null}
            </div>
          </section>

          {license ? (
            <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
              <h2 className="text-[13px] font-semibold text-ink">{t('license.status')}</h2>
              <div className="mt-2 space-y-2 text-[12px] text-muted">
                <div className="flex items-center justify-between gap-3">
                  <span>{license.bypass ? '开发模式' : license.valid ? (license.sponsor ? t('license.sponsorActive') : t('license.valid')) : '未授权'}</span>
                  <span className="font-mono text-[11px] text-faint">{license.deviceCode ?? '—'}</span>
                </div>
                {license.valid && license.expiresAt ? (
                  <div className="flex items-center justify-between gap-3">
                    <span>{t('license.expires')}</span>
                    <span className="text-[11px]">{new Date(license.expiresAt).toLocaleString()}</span>
                  </div>
                ) : null}
                <div className="flex justify-end">
                  <button
                    type="button"
                    className="rounded-md border border-line px-2.5 py-1 text-[11px] text-muted hover:bg-raised hover:text-ink"
                    onClick={async () => {
                      await window.yfy?.licenseReset?.();
                      window.location.reload();
                    }}
                  >
                    {t('license.reactivate')}
                  </button>
                </div>
              </div>
            </section>
          ) : null}

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-semibold text-ink">{t('task.github')}</h2>
              <span className={cn('rounded-full px-1.5 py-[1px] text-[9.5px]', github.data?.configured ? 'bg-success/15 text-success' : 'bg-raised text-faint')}>
                {github.data?.configured ? t('task.githubConfigured') : t('task.githubNotConfigured')}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-faint">{t('task.githubHint')}</p>
            <div className="mt-2 flex items-center gap-1.5">
              <Input
                type="password"
                value={githubToken}
                onChange={(event) => setGithubToken(event.target.value)}
                placeholder="ghp_…"
                autoComplete="off"
              />
              <Button
                variant="secondary"
                size="sm"
                className="shrink-0 whitespace-nowrap"
                disabled={!githubToken.trim() || saveGithubToken.isPending}
                onClick={() =>
                  saveGithubToken.mutate(githubToken.trim(), {
                    onSuccess: () => {
                      setGithubToken('');
                      toast.success(t('task.githubConfigured'));
                    },
                    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                  })
                }
              >
                {t('task.saveGithubToken')}
              </Button>
            </div>
            <div className="mt-3 border-t border-line pt-3">
              <div className="text-[11px] text-faint">{t('task.githubIssuesHint')}</div>
              <div className="mt-1.5 flex items-center gap-1.5">
                <Select
                  className="h-7 flex-1 text-[11px]"
                  value={issueConfig.data?.projectId ?? ''}
                  onChange={(event) => saveIssueConfig.mutate({ projectId: event.target.value })}
                >
                  <option value="">{t('task.githubIssueProject')}</option>
                  {(data?.projects ?? []).map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </Select>
                <Input
                  value={issueLabel}
                  onChange={(event) => setIssueLabel(event.target.value)}
                  onBlur={() => saveIssueConfig.mutate({ label: issueLabel.trim() })}
                  placeholder={t('task.githubIssueLabel')}
                  className="h-7 w-[120px] text-[11px]"
                />
                <label className="flex shrink-0 items-center gap-1 text-[11px] text-muted">
                  <input
                    type="checkbox"
                    checked={issueConfig.data?.enabled ?? false}
                    onChange={(event) => saveIssueConfig.mutate({ enabled: event.target.checked })}
                  />
                  {t('task.githubIssueEnabled')}
                </label>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={syncIssues.isPending}
                  onClick={() =>
                    syncIssues.mutate(undefined, {
                      onSuccess: (result) =>
                        result.error ? toast.error(result.error) : toast.success(t('task.issuesSynced', { created: result.created, skipped: result.skipped })),
                      onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                    })
                  }
                >
                  {t('task.syncIssues')}
                </Button>
              </div>
            </div>
          </section>

          <PushSettings />
          <EnterpriseSettings />
          <MemberSettings />
          <SecretSettings />
          <DaemonSettings />
          <BotSettings />
          <OAuthSettings />

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <h2 className="text-[13px] font-semibold text-ink">{t('settings.connectors')}</h2>
            <p className="mt-1.5 text-[11px] text-faint">{t('settings.connectorsHint')}</p>
            <div className="mt-3 grid grid-cols-[110px_1fr] items-center gap-x-3 gap-y-2 text-[11.5px]">
              <span className="text-muted">{t('settings.connectorProject')}</span>
              <Select value={connProject} onChange={(event) => setConnProject(event.target.value)} className="h-7 text-[11px]">
                <option value="">{t('settings.connectorProject')}</option>
                {(data?.projects ?? []).map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </Select>

              <span className="text-muted">Slack</span>
              <div className="flex items-center gap-1.5">
                <Input type="password" value={slackToken} onChange={(event) => setSlackToken(event.target.value)} placeholder={t('settings.slackToken')} className="h-7 text-[11px]" autoComplete="off" />
                <Input value={slackChannel} onChange={(event) => setSlackChannel(event.target.value)} placeholder={t('settings.slackChannel')} className="h-7 w-[180px] text-[11px]" />
                {connectors.data?.slack.configured ? <span className="shrink-0 text-[10px] text-success">{t('task.githubConfigured')}</span> : null}
              </div>

              <span className="text-muted">Linear</span>
              <div className="flex items-center gap-1.5">
                <Input type="password" value={linearKey} onChange={(event) => setLinearKey(event.target.value)} placeholder={t('settings.linearKey')} className="h-7 text-[11px]" autoComplete="off" />
                <Input value={linearTeam} onChange={(event) => setLinearTeam(event.target.value)} placeholder={t('settings.linearTeam')} className="h-7 w-[180px] text-[11px]" />
                {connectors.data?.linear.configured ? <span className="shrink-0 text-[10px] text-success">{t('task.githubConfigured')}</span> : null}
              </div>

              <span className="text-muted">Jira</span>
              <div className="flex items-center gap-1.5">
                <Input value={jiraDomain} onChange={(event) => setJiraDomain(event.target.value)} placeholder="your.atlassian.net" className="h-7 w-[190px] text-[11px]" />
                <Input value={jiraEmail} onChange={(event) => setJiraEmail(event.target.value)} placeholder={t('settings.jiraEmail')} className="h-7 text-[11px]" />
                <Input type="password" value={jiraToken} onChange={(event) => setJiraToken(event.target.value)} placeholder={t('settings.jiraToken')} className="h-7 text-[11px]" autoComplete="off" />
              </div>
              <span />
              <div className="flex items-center gap-1.5">
                <Input value={jiraJql} onChange={(event) => setJiraJql(event.target.value)} placeholder={t('settings.jiraJql')} className="h-7 text-[11px]" />
                {connectors.data?.jira.configured ? <span className="shrink-0 text-[10px] text-success">{t('task.githubConfigured')}</span> : null}
              </div>
            </div>
            <div className="mt-3 flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={!connProject || saveConnectors.isPending}
                onClick={() =>
                  saveConnectors.mutate(
                    {
                      projectId: connProject,
                      slackToken: slackToken || undefined,
                      slackChannel,
                      linearKey: linearKey || undefined,
                      linearTeam,
                      jiraDomain,
                      jiraEmail,
                      jiraToken: jiraToken || undefined,
                      jiraJql,
                    },
                    {
                      onSuccess: () => {
                        setSlackToken('');
                        setLinearKey('');
                        setJiraToken('');
                        toast.success(t('task.githubConfigured'));
                      },
                      onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                    },
                  )
                }
              >
                {t('settings.saveConnectors')}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setBrowseOpen(true)}>
                {t('settings.browseConnectors')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={syncConnectors.isPending}
                onClick={() =>
                  syncConnectors.mutate(undefined, {
                    onSuccess: (result) => {
                      const parts = [result.slack, result.linear, result.jira].map((item) => `${item.created}/${item.skipped}${item.error ? ` ⚠ ${item.error}` : ''}`);
                      toast.success(t('settings.connectorsSynced', { slack: parts[0], linear: parts[1], jira: parts[2] }));
                    },
                    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                  })
                }
              >
                {t('settings.syncConnectors')}
              </Button>
            </div>
          </section>

          <ConnectorDrawer open={browseOpen} onOpenChange={setBrowseOpen} />

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-semibold text-ink">{t('settings.automations')}</h2>
              <Button variant="ghost" size="xs" className="ml-auto" disabled={runDue.isPending} onClick={() => runDue.mutate(undefined, { onSuccess: (result) => toast.success(t('settings.automationsRan', { count: result.created.length })) })}>
                {t('settings.runDue')}
              </Button>
            </div>
            <p className="mt-1.5 text-[11px] text-faint">{t('settings.automationsHint')}</p>
            <div className="mt-2 space-y-1">
              {(schedules.data?.schedules ?? []).map((schedule) => (
                <div key={schedule.id} className="flex items-center gap-2 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-[11px]">
                  <button
                    type="button"
                    className={cn('h-3 w-3 shrink-0 rounded-sm border', schedule.enabled ? 'border-brand bg-brand/60' : 'border-line-strong bg-transparent')}
                    onClick={() => updateSchedule.mutate({ id: schedule.id, patch: { enabled: !schedule.enabled } })}
                    aria-label={schedule.enabled ? 'enabled' : 'disabled'}
                  />
                  <span className="min-w-0 flex-1 truncate text-ink">{schedule.title}</span>
                  <span className="text-faint">{schedule.dailyTime ? `${schedule.dailyTime} 每日` : `${schedule.intervalMinutes}min`} · {schedule.mode}</span>
                  <span className="text-faint">{new Date(schedule.nextRunAt).toLocaleString()}</span>
                  <button type="button" className="text-faint hover:text-danger" onClick={() => deleteSchedule.mutate(schedule.id)}>
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
              {!schedules.data?.schedules.length ? <div className="py-2 text-[11px] text-faint">{t('settings.noAutomations')}</div> : null}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <Select value={scheduleProject} onChange={(event) => setScheduleProject(event.target.value)} className="h-7 w-[150px] text-[11px]">
                {(data?.projects ?? []).map((project) => (
                  <option key={project.id} value={project.id}>{project.name}</option>
                ))}
              </Select>
              <Input value={scheduleTitle} onChange={(event) => setScheduleTitle(event.target.value)} placeholder={t('settings.automationTitle')} className="h-7 w-[160px] text-[11px]" />
              <Input value={scheduleSpec} onChange={(event) => setScheduleSpec(event.target.value)} placeholder={t('settings.automationSpec')} className="h-7 flex-1 text-[11px]" />
              <Input type="time" value={scheduleDailyTime} onChange={(event) => setScheduleDailyTime(event.target.value)} className="h-7 w-[100px] text-[11px]" title={t('settings.dailyTime')} />
              <Input value={scheduleInterval} onChange={(event) => setScheduleInterval(event.target.value)} className="h-7 w-[70px] text-[11px]" disabled={Boolean(scheduleDailyTime)} />
              <Select value={scheduleMode} onChange={(event) => setScheduleMode(event.target.value as 'plan' | 'run')} className="h-7 w-[90px] text-[11px]">
                <option value="plan">plan</option>
                <option value="run">run</option>
              </Select>
              <Button
                variant="secondary"
                size="sm"
                disabled={!scheduleTitle.trim() || !scheduleProject || createSchedule.isPending}
                onClick={() =>
                  createSchedule.mutate(
                    {
                      projectId: scheduleProject,
                      title: scheduleTitle.trim(),
                      spec: scheduleSpec,
                      ...(scheduleDailyTime ? { dailyTime: scheduleDailyTime } : { intervalMinutes: Math.max(1, Number(scheduleInterval) || 60) }),
                      mode: scheduleMode,
                    },
                    {
                      onSuccess: () => {
                        setScheduleTitle('');
                        setScheduleSpec('');
                        setScheduleDailyTime('');
                        toast.success(t('settings.automationCreated'));
                      },
                      onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                    },
                  )
                }
              >
                {t('settings.addAutomation')}
              </Button>
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <h2 className="text-[13px] font-semibold text-ink">{t('settings.plugins')}</h2>
            <p className="mt-1.5 text-[11px] text-faint">{t('settings.pluginsHint')}</p>
            <div className="mt-2 space-y-1">
              {(plugins.data?.installed ?? []).map((plugin) => (
                <div key={plugin.id} className="flex items-center gap-2 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-[11px]">
                  <span className="min-w-0 flex-1 truncate text-ink">{plugin.name}</span>
                  <span className="text-[10px] text-faint">v{plugin.version}</span>
                  <Button variant="ghost" size="xs" onClick={() => setPluginEnabled.mutate({ id: plugin.id, enabled: !plugin.enabled })}>
                    {plugin.enabled ? t('settings.pluginEnabled') : t('settings.pluginDisabled')}
                  </Button>
                  <button type="button" className="text-faint hover:text-danger" onClick={() => uninstallPlugin.mutate(plugin.id)}>
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
              {!plugins.data?.installed.length ? <div className="py-1 text-[11px] text-faint">{t('settings.pluginNone')}</div> : null}
            </div>
            <div className="mt-3 flex items-center gap-1.5 border-t border-line/60 pt-2">
              <Input value={registryUrl} onChange={(event) => setRegistryUrl(event.target.value)} placeholder={t('settings.pluginRegistry')} className="h-7 flex-1 font-mono text-[10.5px]" />
              <Button
                variant="secondary"
                size="sm"
                disabled={!registryUrl.trim() || pluginRegistry.isPending}
                onClick={() =>
                  pluginRegistry.mutate(registryUrl.trim(), {
                    onSuccess: (data) => {
                      setRemotePlugins(data.plugins ?? []);
                      toast.success(t('settings.pluginRegistryLoaded', { count: data.plugins?.length ?? 0 }));
                    },
                    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                  })
                }
              >
                {t('settings.pluginRegistryLoad')}
              </Button>
            </div>
            {remotePlugins.length ? (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {remotePlugins.map((remote) => (
                  <Button
                    key={remote.id}
                    variant="ghost"
                    size="sm"
                    disabled={installManifest.isPending}
                    onClick={() => installManifest.mutate(remote as never, { onSuccess: () => toast.success(t('settings.pluginInstalled')), onError: (error) => toast.error(error instanceof Error ? error.message : String(error)) })}
                  >
                    + {remote.name} v{remote.version}
                  </Button>
                ))}
              </div>
            ) : null}
            <div className="mt-3 border-t border-line/60 pt-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-medium text-muted">{t('settings.pluginMarket')}</span>
                <Input value={pluginQuery} onChange={(event) => setPluginQuery(event.target.value)} placeholder={t('settings.pluginSearch')} className="h-6 flex-1 text-[10.5px]" />
                {pluginUpdates.data?.updates.length ? (
                  <Button
                    variant="primary"
                    size="xs"
                    disabled={updateAllPlugins.isPending}
                    onClick={() =>
                      updateAllPlugins.mutate(undefined, {
                        onSuccess: (result) => toast.success(t('settings.pluginUpdatedAll', { count: result.updated.length })),
                        onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                      })
                    }
                  >
                    {t('settings.pluginUpdateAll', { count: pluginUpdates.data.updates.length })}
                  </Button>
                ) : null}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                {['all', ...Array.from(new Set((pluginMarket.data?.plugins ?? []).map((item) => item.category)))].map((category) => (
                  <button
                    key={category}
                    type="button"
                    onClick={() => setPluginCategory(category)}
                    className={cn(
                      'rounded-full border px-2 py-[1px] text-[9.5px] transition-colors',
                      pluginCategory === category ? 'border-brand/40 bg-brand/10 text-brand' : 'border-line text-faint hover:text-muted',
                    )}
                  >
                    {category === 'all' ? t('settings.pluginCategoryAll') : category}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                {(pluginMarket.data?.plugins ?? plugins.data?.catalog ?? [])
                  .filter((item) => pluginCategory === 'all' || (item as { category?: string }).category === pluginCategory)
                  .filter((item) => !pluginQuery.trim() || `${item.name} ${item.description ?? ''} ${((item as { tags?: string[] }).tags ?? []).join(' ')}`.toLowerCase().includes(pluginQuery.trim().toLowerCase()))
                  .map((item) => {
                    const market = item as {
                      category?: string;
                      tags?: string[];
                      featured?: boolean;
                      changelog?: { version: string; notes: string }[];
                      installedVersion?: string | null;
                      updateAvailable?: boolean;
                    };
                    const installed = (plugins.data?.installed ?? []).some((entry) => entry.id === item.id);
                    const latest = market.changelog?.[0];
                    return (
                      <div key={item.id} className="rounded-lg border border-line bg-canvas px-2.5 py-2">
                        <div className="flex items-center gap-1.5">
                          <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-ink">{item.name}</span>
                          {market.featured ? <Badge tone="brand">{t('settings.pluginFeatured')}</Badge> : null}
                          <span className="text-[9.5px] text-faint">v{item.version}</span>
                          <span className="rounded bg-raised px-1 py-[1px] text-[9px] text-faint">{item.templates?.length ?? 0} {t('settings.pluginTemplates')}</span>
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-[10px] leading-relaxed text-faint">{item.description ?? ''}</p>
                        {latest ? (
                          <p className="mt-0.5 truncate text-[9.5px] text-faint" title={latest.notes}>
                            v{latest.version} · {latest.notes}
                          </p>
                        ) : null}
                        {market.tags?.length ? (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {market.tags.map((tag) => (
                              <span key={tag} className="rounded bg-raised px-1 py-[1px] text-[9px] text-faint">{tag}</span>
                            ))}
                          </div>
                        ) : null}
                        <div className="mt-1 flex items-center justify-between">
                          <span className="text-[9px] text-faint">{item.author ?? 'YFY'}</span>
                          {market.updateAvailable ? (
                            <Button
                              variant="primary"
                              size="xs"
                              disabled={updatePlugin.isPending}
                              onClick={() =>
                                updatePlugin.mutate(item.id, {
                                  onSuccess: (plugin) => toast.success(t('settings.pluginUpdated', { name: plugin.name, version: plugin.version })),
                                  onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                                })
                              }
                            >
                              {t('settings.pluginUpdate', { from: market.installedVersion ?? '?', to: item.version })}
                            </Button>
                          ) : installed ? (
                            <span className="text-[9.5px] text-ok">{t('settings.pluginInstalledBadge')}</span>
                          ) : (
                            <Button variant="secondary" size="xs" disabled={installPlugin.isPending} onClick={() => installPlugin.mutate(item.id, { onSuccess: () => toast.success(t('settings.pluginInstalled')), onError: (error) => toast.error(error instanceof Error ? error.message : String(error)) })}>
                              {t('settings.pluginInstall')}
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <h2 className="text-[13px] font-semibold text-ink">{t('settings.remotes')}</h2>
            <p className="mt-1.5 text-[11px] text-faint">{t('settings.remotesHint')}</p>
            <div className="mt-2 space-y-1">
              {(remotes.data?.servers ?? []).map((remote) => (
                <div key={remote.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-[11px]">
                  <span className="min-w-0 flex-1 truncate text-ink">{remote.name}</span>
                  <span className="max-w-[260px] truncate font-mono text-[10px] text-faint">{remote.url}</span>
                  <span className="text-[10px] text-faint">{remoteStatus[remote.id] ?? (remote.hasToken ? t('settings.remoteTokenSet') : '')}</span>
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={checkRemote.isPending}
                    onClick={() =>
                      checkRemote.mutate(remote.id, {
                        onSuccess: (result) =>
                          setRemoteStatus((current) => ({
                            ...current,
                            [remote.id]: result.ok ? `OK · v${result.version ?? '?'}` : `✗ ${result.error ?? ''}`,
                          })),
                        onError: (error) => setRemoteStatus((current) => ({ ...current, [remote.id]: `✗ ${error.message}` })),
                      })
                    }
                  >
                    {t('settings.remoteCheck')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={browseRemote.isPending}
                    onClick={() =>
                      browseRemote.mutate(remote.id, {
                        onSuccess: (data) => {
                          if (!data.ok) {
                            toast.error(data.error ?? 'browse failed');
                            return;
                          }
                          setRemoteBrowse((current) => ({ ...current, [remote.id]: { projects: data.projects, tasks: data.tasks } }));
                        },
                        onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                      })
                    }
                  >
                    {t('settings.remoteBrowse')}
                  </Button>
                  <Button variant="ghost" size="xs" onClick={() => void window.yfy?.openExternal?.(remote.url)}>
                    {t('settings.remoteOpen')}
                  </Button>
                  <button type="button" className="text-faint hover:text-danger" onClick={() => deleteRemote.mutate(remote.id)}>
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
              {!remotes.data?.servers.length ? <div className="py-1 text-[11px] text-faint">{t('settings.remoteEmpty')}</div> : null}
            </div>
            {Object.entries(remoteBrowse).map(([remoteId, data]) => (
              <div key={remoteId} className="mt-2 rounded-lg border border-line bg-canvas p-2 text-[11px]">
                <div className="mb-1 text-[10px] uppercase tracking-wide text-faint">{t('settings.remoteProjects')}</div>
                <div className="flex flex-wrap gap-1">
                  {data.projects.map((project) => (
                    <button
                      key={project.id}
                      type="button"
                      className="rounded border border-line px-1.5 py-0.5 text-muted hover:border-line-strong hover:text-ink"
                      onClick={() => {
                        const token = window.yfy?.token ?? '';
                        void window.yfy?.openExternal?.(`${window.location.origin}/api/remotes/${remoteId}/go?path=${encodeURIComponent(`/p/${project.id}`)}${token ? `&t=${token}` : ''}`);
                      }}
                    >
                      {project.name}
                    </button>
                  ))}
                </div>
                <div className="mb-1 mt-2 text-[10px] uppercase tracking-wide text-faint">{t('settings.remoteTasks')}</div>
                <div className="space-y-0.5">
                  {data.tasks.slice(0, 8).map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      className="block w-full truncate rounded px-1 py-0.5 text-left text-muted hover:bg-raised hover:text-ink"
                      onClick={() => {
                        const token = window.yfy?.token ?? '';
                        void window.yfy?.openExternal?.(`${window.location.origin}/api/remotes/${remoteId}/go?path=${encodeURIComponent(`/t/${task.id}`)}${token ? `&t=${token}` : ''}`);
                      }}
                    >
                      #{task.seq} {task.title} · {task.phase}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <Input value={remoteName} onChange={(event) => setRemoteName(event.target.value)} placeholder={t('settings.remoteName')} className="h-7 w-[140px] text-[11px]" />
              <Input value={remoteUrl} onChange={(event) => setRemoteUrl(event.target.value)} placeholder="https://host:8787" className="h-7 w-[220px] font-mono text-[11px]" />
              <Input type="password" value={remoteToken} onChange={(event) => setRemoteToken(event.target.value)} placeholder={t('settings.remoteToken')} className="h-7 flex-1 text-[11px]" autoComplete="off" />
              <Button
                variant="secondary"
                size="sm"
                disabled={!remoteUrl.trim() || addRemote.isPending}
                onClick={() =>
                  addRemote.mutate(
                    { name: remoteName.trim() || remoteUrl.trim(), url: remoteUrl.trim(), token: remoteToken || undefined },
                    {
                      onSuccess: () => {
                        setRemoteName('');
                        setRemoteUrl('');
                        setRemoteToken('');
                        toast.success(t('settings.remoteAdded'));
                      },
                      onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
                    },
                  )
                }
              >
                {t('settings.remoteAdd')}
              </Button>
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <h2 className="text-[13px] font-semibold text-ink">{t('settings.remoteAccess')}</h2>
            <p className="mt-1.5 text-[11px] text-faint">{t('settings.remoteHint')}</p>
            <div className="mt-2 space-y-1 text-[11px]">
              {(network.data?.addresses ?? []).map((address) => {
                const token = window.yfy?.token ?? '';
                const url = `http://${address}:${network.data?.port ?? 8787}/${token ? `?t=${token}` : ''}`;
                return (
                  <div key={address} className="flex items-center gap-2 rounded-lg border border-line bg-canvas px-2.5 py-1.5">
                    <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-muted">{url}</span>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={async () => {
                        await navigator.clipboard.writeText(url).catch(() => undefined);
                        toast.success(t('common.copied'));
                      }}
                    >
                      {t('common.copy')}
                    </Button>
                  </div>
                );
              })}
              {!network.data?.addresses.length ? <div className="text-faint">{t('settings.remoteNone')}</div> : null}
            </div>
            <pre className="mt-2 overflow-x-auto rounded-lg bg-canvas px-2.5 py-2 text-[10.5px] text-muted scroll-thin">
{`node dist/server/index.js --host=0.0.0.0 --port=8787 --token=<token>`}
            </pre>
          </section>

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <h2 className="text-[13px] font-semibold text-ink">{t('settings.usage')}</h2>
            <p className="mt-1.5 text-[11px] text-faint">{t('settings.usageHint')}</p>
            <div className="mt-3 grid grid-cols-[160px_1fr] items-center gap-x-3 gap-y-2 text-[11.5px]">
              <span className="text-muted">{t('settings.restoreSession')}</span>
              <label className="flex items-center gap-1.5 text-[11px] text-muted">
                <input
                  type="checkbox"
                  checked={restoreSession}
                  onChange={(event) => {
                    setRestoreSession(event.target.checked);
                    saveSettings.mutate({ restoreSession: event.target.checked });
                  }}
                />
                {t('settings.restoreSessionHint')}
              </label>
              <span className="text-muted">{t('settings.quotaEnabled')}</span>
              <label className="flex items-center gap-1.5 text-[11px] text-muted">
                <input
                  type="checkbox"
                  checked={quotaEnabled}
                  onChange={(event) => {
                    setQuotaEnabled(event.target.checked);
                    saveSettings.mutate({ usageQuotaEnabled: event.target.checked });
                  }}
                />
                {t('settings.quotaEnabledHint')}
              </label>
              <span className="text-muted">{t('settings.dailyTokens')}</span>
              <Input
                type="number"
                min={0}
                value={dailyTokens}
                onChange={(event) => setDailyTokens(event.target.value)}
                onBlur={() => saveSettings.mutate({ usageDailyTokens: Math.max(0, Number(dailyTokens) || 0) })}
                className="h-7 w-[160px] text-[11px]"
              />
              <span className="text-muted">{t('settings.monthlyTokens')}</span>
              <Input
                type="number"
                min={0}
                value={monthlyTokens}
                onChange={(event) => setMonthlyTokens(event.target.value)}
                onBlur={() => saveSettings.mutate({ usageMonthlyTokens: Math.max(0, Number(monthlyTokens) || 0) })}
                className="h-7 w-[160px] text-[11px]"
              />
              <span className="text-muted">{t('settings.todayUsage')}</span>
              <span className={cn('text-[11.5px]', usage.data?.blocked ? 'text-danger' : 'text-ink')}>
                {usage.data?.today.tokens ?? 0} tokens · {usage.data?.today.runs ?? 0} runs
              </span>
              <span className="text-muted">{t('settings.monthUsage')}</span>
              <span className={cn('text-[11.5px]', usage.data?.blocked ? 'text-danger' : 'text-ink')}>
                {usage.data?.month.tokens ?? 0} tokens · {usage.data?.month.runs ?? 0} runs
              </span>
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <h2 className="text-[13px] font-semibold text-ink">{t('settings.general')}</h2>
            <div className="mt-3 space-y-2 text-[12px] text-muted">
              <div className="flex items-center justify-between gap-3">
                <span className="shrink-0">{t('settings.dataDir')}</span>
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <code className="min-w-0 flex-1 truncate rounded border border-line bg-canvas px-2 py-1 font-mono text-[10.5px] text-ink">
                    {data?.settings.dataDir ?? '—'}
                  </code>
                  <Button variant="secondary" size="sm" onClick={() => void bridge.openPath(data?.settings.dataDir ?? '')}>
                    <FolderOpen className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-line/60 pt-2">
                <span>{t('settings.gitPath')}</span>
                <code className="truncate font-mono text-[10.5px] text-ink">{machine?.capabilities.git ?? machine?.capabilities.gitVersion ?? '—'}</code>
              </div>
              <div className="flex items-center justify-between border-t border-line/60 pt-2">
                <span>{t('settings.version')}</span>
                <span className="font-mono text-[11px] text-ink">v{data?.settings.version ?? '0.1.0'}</span>
              </div>
            </div>
          </section>

          <UpdatePanel />

          <YunapiPanel />

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <div className="flex items-center gap-2">
              <KeyRound className="h-3.5 w-3.5 text-brand" />
              <h2 className="text-[13px] font-semibold text-ink">{t('settings.providers')}</h2>
              <Badge tone={providers.length ? 'success' : 'neutral'}>{providers.length}</Badge>
              <div className="ml-auto">
                <Button
                  variant="primary"
                  size="xs"
                  onClick={() => {
                    setEditingProvider(null);
                    setProviderOpen(true);
                  }}
                >
                  <Plus className="h-3 w-3" />
                  {t('settings.addProvider')}
                </Button>
              </div>
            </div>
            <p className="mt-1.5 text-[11px] leading-5 text-faint">{t('settings.providersHint')}</p>
            {providers.length ? (
              <div className="mt-2 divide-y divide-line/60">
                {providers.map((item) => (
                  <div key={item.id} className="flex items-center gap-2 py-2 text-[11.5px]">
                    <span className="text-ink">{item.name}</span>
                    <span className="font-mono text-[10px] text-faint">{item.model}</span>
                    <span className="truncate text-[10px] text-faint">{item.baseUrl}</span>
                    <Badge tone={item.hasKey ? 'success' : 'danger'}>{item.hasKey ? 'key' : 'no key'}</Badge>
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={!item.hasKey || testProvider.isPending}
                      onClick={() =>
                        testProvider.mutate(item.id, {
                          onSuccess: (result) =>
                            result.ok ? toast.success(`${t('settings.providerTestOk')} · ${result.model ?? ''}`) : toast.error(result.error ?? 'failed'),
                          onError: (error: Error) => toast.error(error.message),
                        })
                      }
                    >
                      {t('settings.testProvider')}
                    </Button>
                    <button
                      type="button"
                      aria-label={t('common.edit')}
                      className="rounded p-1 text-faint hover:bg-raised hover:text-ink"
                      onClick={() => {
                        setEditingProvider(item);
                        setProviderOpen(true);
                      }}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <IconDelete onClick={() => deleteProvider.mutate(item.id)} />
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-faint">{t('settings.noProviders')}</p>
            )}

          </section>

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <div className="flex items-center gap-2">
              <Plug className="h-3.5 w-3.5 text-brand" />
              <h2 className="text-[13px] font-semibold text-ink">{t('settings.mcp')}</h2>
              <Badge tone="success">HTTP</Badge>
              <span className="ml-auto text-[10px] text-faint">MCP {mcp.data?.protocolVersion ?? ''}</span>
            </div>
            <p className="mt-1.5 text-[11px] leading-5 text-faint">{t('settings.mcpHint')}</p>
            <div className="mt-2.5 space-y-2 text-[11.5px]">
              <div className="flex items-center gap-2">
                <span className="w-[72px] shrink-0 text-faint">{t('settings.mcpUrl')}</span>
                <code className="min-w-0 flex-1 truncate rounded border border-line bg-canvas px-2 py-1 font-mono text-[10.5px] text-ink">
                  {mcp.data?.url ?? '—'}
                </code>
                <CopyButton value={mcp.data?.url ?? ''} label={t('settings.mcpCopy')} />
              </div>
              <div className="flex items-center gap-2">
                <span className="w-[72px] shrink-0 text-faint">{t('settings.mcpToken')}</span>
                <code className="min-w-0 flex-1 truncate rounded border border-line bg-canvas px-2 py-1 font-mono text-[10.5px] text-ink">
                  {showMcpToken ? (mcp.data?.token ?? '') : '••••••••••••••••'}
                </code>
                <button
                  type="button"
                  onClick={() => setShowMcpToken(!showMcpToken)}
                  className="rounded p-1 text-faint hover:bg-raised hover:text-ink"
                  title={showMcpToken ? t('settings.mcpHide') : t('settings.mcpReveal')}
                >
                  {showMcpToken ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                </button>
                <CopyButton value={mcp.data?.token ?? ''} label={t('settings.mcpCopy')} />
                <Button variant="ghost" size="xs" onClick={() => rotateMcp.mutate()} disabled={rotateMcp.isPending}>
                  {t('settings.mcpRotate')}
                </Button>
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between text-[10.5px] text-faint">
                  <span>{t('settings.mcpExample')}</span>
                  <CopyButton value={JSON.stringify(mcp.data?.example ?? {}, null, 2)} label={t('settings.mcpCopy')} />
                </div>
                <pre className="max-h-[180px] overflow-auto rounded-lg border border-line bg-canvas p-2.5 font-mono text-[10px] leading-4 text-muted scroll-thin">
{JSON.stringify(mcp.data?.example ?? {}, null, 2).replace(mcp.data?.token ?? '___none___', '<token>')}
                </pre>
              </div>
              <div className="text-[10px] text-faint">
                {t('settings.mcpTools')}: {(mcp.data?.tools ?? []).join(' · ')}
              </div>
            </div>
          </section>

          <RuntimeTemplates />

          <ProviderDialog open={providerOpen} provider={editingProvider} onOpenChange={setProviderOpen} />

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <div className="flex items-center gap-2">
              <Plug className="h-3.5 w-3.5 text-brand" />
              <h2 className="text-[13px] font-semibold text-ink">{t('settings.connections')}</h2>
              <Badge tone="neutral">{connections.length}</Badge>
            </div>
            <p className="mt-1.5 text-[11px] leading-5 text-faint">{t('settings.connectionsHint')}</p>

            <div className="mt-2 divide-y divide-line/60">
              {connections.map((connection) => {
                const tools = connTools[connection.id];
                return (
                  <div key={connection.id} className="py-2 text-[11.5px]">
                    <div className="flex items-center gap-2">
                      <span className={cn('h-1.5 w-1.5 rounded-full', connection.enabled ? 'bg-success' : 'bg-faint')} />
                      <span className="text-ink">{connection.name}</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-faint">{connection.url}</span>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={testConnection.isPending}
                        onClick={() => {
                          testConnection.mutate(connection.id, {
                            onSuccess: (result) => {
                              setConnTools((state) => ({ ...state, [connection.id]: (result.tools ?? []).map((tool) => tool.name) }));
                              toast.success(`${result.tools?.length ?? 0} tools`);
                            },
                            onError: (error: Error) => toast.error(error.message),
                          });
                        }}
                      >
                        {t('settings.testConnection')}
                      </Button>
                      <IconDelete onClick={() => deleteConnection.mutate(connection.id)} />
                    </div>
                    {tools ? (
                      <div className="mt-1 pl-3.5 text-[10px] text-faint">
                        {tools.length ? `${t('settings.connectionTools')}: ${tools.join(' · ')}` : '(empty)'}
                      </div>
                    ) : null}
                  </div>
                );
              })}
              {!connections.length ? <p className="py-2 text-[11px] text-faint">{t('settings.noConnections')}</p> : null}
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line/60 pt-3">
              <Field label={t('settings.connectionName')}>
                <Input value={connForm.name} onChange={(event) => setConnForm({ ...connForm, name: event.target.value })} placeholder="linear" />
              </Field>
              <Field label={t('settings.connectionUrl')}>
                <Input value={connForm.url} onChange={(event) => setConnForm({ ...connForm, url: event.target.value })} placeholder="https://…/mcp" />
              </Field>
              <Field label={t('settings.connectionToken')}>
                <Input type="password" value={connForm.token} onChange={(event) => setConnForm({ ...connForm, token: event.target.value })} />
              </Field>
              <div className="col-span-3 flex justify-end">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!connForm.name.trim() || !connForm.url.trim() || createConnection.isPending}
                  onClick={() =>
                    createConnection.mutate(
                      { name: connForm.name.trim(), url: connForm.url.trim(), token: connForm.token || undefined },
                      {
                        onSuccess: () => {
                          setConnForm({ name: '', url: '', token: '' });
                          toast.success(t('common.save'));
                        },
                        onError: (error: Error) => toast.error(error.message),
                      },
                    )
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t('settings.addConnection')}
                </Button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function IconDelete({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="ml-auto rounded p-1 text-faint hover:bg-raised hover:text-danger">
      <Trash2 className="h-3 w-3" />
    </button>
  );
}
