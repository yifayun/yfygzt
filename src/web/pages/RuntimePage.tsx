import { useNavigate } from 'react-router-dom';
import { Activity, Cpu, KeyRound, Sparkles, Terminal, Zap } from 'lucide-react';
import { useBootstrap, useTasks } from '../lib/hooks';
import { useT } from '../i18n';
import { Badge, Button, EmptyState } from '../components/ui';

export function RuntimePage() {
  const t = useT();
  const navigate = useNavigate();
  const { data } = useBootstrap();
  const { data: tasks } = useTasks();
  const machines = data?.machines ?? [];
  const providers = data?.providers ?? [];
  const all = tasks ?? [];
  const running = all.filter((task) => ['queued', 'planning', 'building'].includes(task.phase));

  const detectedCli = [...new Set(machines.flatMap((machine) => Object.keys(machine.capabilities.runtimes ?? {})))];
  const verifiedCli = [...new Set(machines.flatMap((machine) => machine.capabilities.verifiedRuntimes ?? []))];
  const cliReady = verifiedCli.length > 0;

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <Activity className="h-4 w-4 text-brand" />
        <span className="text-[13px] font-medium text-ink">{t('nav.runtime')}</span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
        <div className="mx-auto max-w-[900px] space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat icon={<Cpu className="h-4 w-4 text-brand" />} label={t('machine.title')} value={`${machines.filter((machine) => machine.status === 'online').length}/${machines.length}`} />
            <Stat icon={<KeyRound className="h-4 w-4 text-review" />} label={t('settings.providers')} value={String(providers.length)} />
            <Stat icon={<Zap className="h-4 w-4 text-waiting" />} label={t('workspace.runningNow')} value={String(running.length)} />
          </div>

          <section className="rounded-xl border border-line bg-surface p-4">
            <div className="flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 text-brand" />
              <h2 className="text-[12px] font-semibold text-ink">Executors</h2>
            </div>
            <div className="mt-2.5 space-y-2">
              <ExecutorRow
                name="内置模拟器"
                desc="无需任何 Key，按任务脚本生成真实文件与 diff，用来验证完整闭环。"
                ready
                onOpen={() => navigate('/')}
              />
              <ExecutorRow
                name="Claude Code / Codex"
                desc={
                  cliReady
                    ? `已验证 ${verifiedCli.length} 个 CLI，路由会自动优先使用。`
                    : detectedCli.length
                      ? `检测到 ${detectedCli.length} 个 CLI，但还没验证登录；到「机器」页点「验证」后启用。`
                      : '没有检测到 CLI Agent；可在机器上安装 Claude Code / Codex 等后重新探测。'
                }
                ready={cliReady}
                onOpen={() => navigate('/machines')}
              />
              <ExecutorRow
                name="API 模型"
                desc={providers.length ? '已配置 Provider，可用于 API 执行器。' : '未配置 Provider；到「设置 → 模型 Provider」填入 OpenAI 兼容的 Key。'}
                ready={providers.length > 0}
                onOpen={() => navigate('/settings')}
              />
            </div>
          </section>

          <section className="rounded-xl border border-line bg-surface p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Terminal className="h-3.5 w-3.5 text-brand" />
                <h2 className="text-[12px] font-semibold text-ink">{t('machine.title')}</h2>
              </div>
              <Button variant="ghost" size="sm" onClick={() => navigate('/machines')}>
                {t('common.view')} →
              </Button>
            </div>
            {machines.length ? (
              <div className="mt-2 space-y-1.5">
                {machines.map((machine) => (
                  <div key={machine.id} className="flex items-center gap-2 rounded-lg border border-line/70 bg-raised/30 px-2.5 py-1.5 text-[11.5px]">
                    <span className={`h-1.5 w-1.5 rounded-full ${machine.status === 'online' ? 'bg-success' : 'bg-danger'}`} />
                    <span className="text-ink">{machine.name}</span>
                    <span className="text-faint">{machine.kind === 'ssh' ? `${machine.user}@${machine.host}` : t('machine.local')}</span>
                    <span className="ml-auto flex items-center gap-1">
                      {machine.capabilities.gitVersion ? <Badge tone="success">git</Badge> : <Badge tone="danger">no git</Badge>}
                      {machine.capabilities.claudeVerified ? <Badge tone="success">claude</Badge> : null}
                      {machine.capabilities.codexVerified ? <Badge tone="success">codex</Badge> : null}
                      {machine.capabilities.claudeVerified || machine.capabilities.codexVerified ? null : <Badge tone="neutral">mock</Badge>}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState title={t('common.empty')} />
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-3.5">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-faint">
        {icon}
        {label}
      </div>
      <div className="mt-1 text-[20px] font-semibold text-ink">{value}</div>
    </div>
  );
}

function ExecutorRow({ name, desc, ready, onOpen }: { name: string; desc: string; ready: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-start gap-2.5 rounded-lg border border-line/70 bg-raised/20 px-3 py-2 text-left hover:border-line-strong">
      <span className={`mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full ${ready ? 'bg-success' : 'bg-faint'}`} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[12px] text-ink">
          {name}
          {ready ? <Badge tone="success">ready</Badge> : <Badge tone="neutral">fallback</Badge>}
        </span>
        <span className="mt-0.5 block text-[10.5px] leading-4 text-faint">{desc}</span>
      </span>
    </button>
  );
}
