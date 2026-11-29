import { useState } from 'react';
import { Check, Cpu, HardDrive, Pencil, Plus, RefreshCw, ShieldCheck, Terminal, Trash2, X } from 'lucide-react';
import type { Machine } from '../../shared/types';
import { useBootstrap, useDeleteMachine, useProbeMachine, useVerifyCli } from '../lib/hooks';
import { useT } from '../i18n';
import { Badge, Button, EmptyState, IconButton, Spinner, Tip, cn } from '../components/ui';
import { MachineDialog } from '../components/dialogs/MachineDialog';
import { runtimeName } from '../../shared/runtimes';
import { toast } from 'sonner';

const STATUS_TONE: Record<Machine['status'], { dot: string; tone: 'success' | 'danger' | 'waiting' | 'neutral' }> = {
  online: { dot: 'bg-success', tone: 'success' },
  offline: { dot: 'bg-faint', tone: 'neutral' },
  checking: { dot: 'bg-waiting', tone: 'waiting' },
  error: { dot: 'bg-danger', tone: 'danger' },
  unknown: { dot: 'bg-faint', tone: 'neutral' },
};

export function MachinesPage() {
  const t = useT();
  const { data: bootstrap } = useBootstrap();
  const machines = bootstrap?.machines ?? [];
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Machine | null>(null);
  const [steps, setSteps] = useState<Record<string, { key: string; ok: boolean; detail: string }[]>>({});
  const probe = useProbeMachine();
  const verify = useVerifyCli();
  const remove = useDeleteMachine();

  const runProbe = (machine: Machine) => {
    probe.mutate(machine.id, {
      onSuccess: (result) => {
        setSteps((state) => ({ ...state, [machine.id]: result.steps }));
        if (result.trustRequired) toast.warning(t('machine.trustTitle'));
        else if (result.ok) toast.success(t('machine.probeOk'));
        else toast.error(t('machine.probeFail'));
      },
      onError: (error: Error) => toast.error(error.message),
    });
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <Cpu className="h-4 w-4 text-brand" />
        <span className="text-[13px] font-medium text-ink">{t('machine.title')}</span>
        <span className="text-[11px] text-faint">{machines.length}</span>
        <div className="ml-auto">
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            {t('machine.add')}
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
        {!machines.length ? (
          <EmptyState icon={<Cpu className="h-6 w-6" />} title={t('common.empty')} />
        ) : (
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2 2xl:grid-cols-3">
            {machines.map((machine) => {
              const status = STATUS_TONE[machine.status] ?? STATUS_TONE.unknown;
              const caps = machine.capabilities;
              return (
                <div key={machine.id} className="rounded-xl border border-line bg-surface p-3.5">
                  <div className="flex items-start gap-2.5">
                    <span className={cn('mt-[7px] h-2 w-2 rounded-full', status.dot)} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium text-ink">{machine.name}</span>
                        <Badge tone={machine.kind === 'local' ? 'neutral' : 'info'}>{machine.kind === 'local' ? t('machine.local') : 'SSH'}</Badge>
                        <Badge tone={status.tone}>{t(`machine.${machine.status === 'unknown' ? 'offline' : machine.status}` as never)}</Badge>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10.5px] text-faint">
                        {machine.kind === 'local' ? `${caps.os ?? ''} ${caps.arch ?? ''}` : `${machine.user}@${machine.host}:${machine.port}`}
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5">
                      <Tip label={t('machine.test')} side="top">
                        <IconButton onClick={() => runProbe(machine)} aria-label={t('machine.test')}>
                          {probe.isPending && probe.variables === machine.id ? <Spinner size={12} /> : <RefreshCw className="h-3.5 w-3.5" />}
                        </IconButton>
                      </Tip>
                      <Tip label={t('common.edit')} side="top">
                        <IconButton
                          onClick={() => {
                            setEditing(machine);
                            setDialogOpen(true);
                          }}
                          aria-label={t('common.edit')}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </IconButton>
                      </Tip>
                      {machine.kind !== 'local' ? (
                        <Tip label={t('common.delete')} side="top">
                          <IconButton
                            onClick={() => {
                              if (window.confirm(t('machine.deleteConfirm'))) remove.mutate(machine.id);
                            }}
                            aria-label={t('common.delete')}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-danger" />
                          </IconButton>
                        </Tip>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                    <Chip ok={Boolean(caps.git)} label={`git ${caps.gitVersion?.replace('git version ', '') ?? ''}`} />
                    <Chip ok={Boolean(caps.node)} label={`node ${caps.node ?? ''}`} />
                    {Object.keys(caps.runtimes ?? {}).slice(0, 6).map((runtimeId) => (
                      <Chip
                        key={runtimeId}
                        ok
                        label={runtimeName(runtimeId)}
                        verified={(caps.verifiedRuntimes ?? []).includes(runtimeId)}
                        onVerify={() =>
                          verify.mutate(
                            { id: machine.id, runtime: runtimeId },
                            { onSuccess: (result) => (result.ok ? toast.success(result.detail) : toast.error(result.detail)) },
                          )
                        }
                      />
                    ))}
                    {Object.keys(caps.runtimes ?? {}).length > 6 ? (
                      <span className="rounded border border-line px-1.5 py-[1px] text-faint">+{Object.keys(caps.runtimes ?? {}).length - 6}</span>
                    ) : null}
                    {!Object.keys(caps.runtimes ?? {}).length ? <span className="text-faint">未检测到 CLI</span> : null}
                    {caps.diskFreeGb ? (
                      <span className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-[1px] text-faint">
                        <HardDrive className="h-2.5 w-2.5" />
                        {caps.diskFreeGb} GB
                      </span>
                    ) : null}
                  </div>

                  <div className="mt-2 flex items-center gap-3 border-t border-line/70 pt-2 text-[10.5px] text-faint">
                    <span className="inline-flex items-center gap-1">
                      <Terminal className="h-2.5 w-2.5" />
                      {t('machine.concurrency')} {machine.concurrency}
                    </span>
                    <span className="truncate font-mono">{machine.workRoot}</span>
                    {machine.fingerprint ? (
                      <span className="ml-auto inline-flex items-center gap-1 text-success">
                        <ShieldCheck className="h-2.5 w-2.5" />
                        {t('machine.trusted')}
                      </span>
                    ) : null}
                  </div>

                  {steps[machine.id] ? (
                    <div className="mt-2 space-y-1 rounded-lg border border-line/70 bg-raised/40 p-2">
                      {steps[machine.id]!.map((step) => (
                        <div key={step.key} className="flex items-start gap-1.5 text-[10.5px]">
                          {step.ok ? <Check className="mt-[2px] h-2.5 w-2.5 shrink-0 text-success" /> : <X className="mt-[2px] h-2.5 w-2.5 shrink-0 text-danger" />}
                          <span className="w-[64px] shrink-0 text-faint">{step.key}</span>
                          <span className="min-w-0 flex-1 text-muted">{step.detail}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {machine.statusDetail ? <div className="mt-1.5 text-[10px] text-faint">{machine.statusDetail}</div> : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <MachineDialog open={dialogOpen} machine={editing} onOpenChange={setDialogOpen} />
    </div>
  );
}

function Chip({ ok, label, verified, onVerify }: { ok: boolean; label: string; verified?: boolean; onVerify?: () => void }) {
  const t = useT();
  if (!ok) {
    return <span className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-[1px] text-faint/60 line-through">{label}</span>;
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-[1px] text-muted">
      {label}
      {onVerify ? (
        verified ? (
          <span className="text-success">✓</span>
        ) : (
          <button type="button" onClick={onVerify} className="rounded bg-waiting/15 px-1 text-[9px] text-waiting hover:bg-waiting/25">
            {t('machine.verify')}
          </button>
        )
      ) : null}
    </span>
  );
}
