import { useState } from 'react';
import { FileText, FolderSearch } from 'lucide-react';
import { toast } from 'sonner';
import { DirectoryPicker } from './DirectoryPicker';
import { useBootstrap } from '../../lib/hooks';
import { useT } from '../../i18n';
import { Badge, Button, Checkbox, Dialog, DialogContent, EmptyState, Field, Input, Spinner } from '../ui';

export interface ImportPreviewItem {
  file: string;
  label: string;
  exists: boolean;
}

export interface ImportCommitResult {
  imported: number;
  updated: number;
  skipped: number;
}

/**
 * Two-step import dialog shared by the skills and knowledge pages: pick a folder
 * on a machine, scan it for Markdown, review what will be created or updated,
 * then commit. The pages differ only in how a document becomes a record, which
 * the caller supplies through `scan` / `commit`; `namespace` picks the copy.
 */
export function MarkdownImportDialog({
  open,
  onOpenChange,
  namespace,
  placeholder,
  scan,
  commit,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  namespace: 'skills' | 'knowledge';
  placeholder: string;
  scan: (input: { dir: string; machineId: string | null }) => Promise<{ dir: string; truncated: boolean; items: ImportPreviewItem[] }>;
  commit: (input: { dir: string; machineId: string | null; overwrite: boolean }) => Promise<ImportCommitResult>;
  onDone: () => void;
}) {
  const t = useT();
  const bootstrap = useBootstrap();
  const machines = bootstrap.data?.machines ?? [];
  const [machineId, setMachineId] = useState('');
  const [dir, setDir] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [overwrite, setOverwrite] = useState(false);
  const [preview, setPreview] = useState<{ dir: string; truncated: boolean; items: ImportPreviewItem[] } | null>(null);
  const [error, setError] = useState('');

  const effectiveMachine = machineId || machines[0]?.id || null;
  const copy = (key: string, vars?: Record<string, string | number>) => t(`${namespace}.import${key}`, vars);

  const reset = () => {
    setPreview(null);
    setError('');
    setOverwrite(false);
  };

  const runScan = async () => {
    if (!dir.trim()) return;
    setScanning(true);
    setError('');
    try {
      setPreview(await scan({ dir: dir.trim(), machineId: effectiveMachine }));
    } catch (scanError) {
      setError((scanError as Error).message);
      setPreview(null);
    } finally {
      setScanning(false);
    }
  };

  const runImport = async () => {
    if (!dir.trim()) return;
    setImporting(true);
    setError('');
    try {
      const result = await commit({ dir: dir.trim(), machineId: effectiveMachine, overwrite });
      toast.success(copy('Done', { imported: result.imported, updated: result.updated, skipped: result.skipped }));
      onDone();
      reset();
      setDir('');
      onOpenChange(false);
    } catch (commitError) {
      setError((commitError as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const pending = (preview?.items ?? []).filter((item) => !item.exists || overwrite).length;

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value) reset();
          onOpenChange(value);
        }}
      >
        <DialogContent
          title={copy('Title')}
          description={copy('Hint')}
          width="w-[620px]"
          footer={
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  reset();
                  onOpenChange(false);
                }}
              >
                {t('common.cancel')}
              </Button>
              <Button variant="secondary" size="sm" disabled={!dir.trim() || scanning} onClick={() => void runScan()}>
                <FolderSearch className="h-3.5 w-3.5" />
                {copy('Scan')}
              </Button>
              <Button variant="primary" size="sm" disabled={!preview || pending === 0 || importing} onClick={() => void runImport()}>
                {copy('Do', { count: pending })}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Field label={copy('Dir')}>
                  <Input value={dir} onChange={(event) => setDir(event.target.value)} placeholder={placeholder} className="h-7 font-mono text-[11.5px]" />
                </Field>
              </div>
              <Button variant="secondary" size="sm" className="shrink-0" onClick={() => setBrowsing(true)}>
                {t('common.browse')}
              </Button>
            </div>

            {machines.length > 1 ? (
              <Field label={t('project.machine')}>
                <select
                  value={effectiveMachine ?? ''}
                  onChange={(event) => setMachineId(event.target.value)}
                  className="h-7 w-full rounded-lg border border-line bg-canvas px-2 text-[11.5px] text-ink"
                >
                  {machines.map((machine) => (
                    <option key={machine.id} value={machine.id}>
                      {machine.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}

            <Checkbox checked={overwrite} onChange={setOverwrite} label={copy('Overwrite')} />

            {error ? <div className="text-[11.5px] text-danger">{error}</div> : null}

            {scanning ? (
              <div className="flex items-center gap-2 text-[11.5px] text-faint">
                <Spinner size={12} />
                {copy('Scan')}…
              </div>
            ) : null}

            {preview && !scanning ? (
              preview.items.length === 0 ? (
                <EmptyState icon={<FileText className="h-5 w-5" />} title={copy('None')} />
              ) : (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-[11px] text-faint">
                    <span>{copy('Scanned', { count: preview.items.length })}</span>
                    {preview.truncated ? <Badge tone="waiting">{copy('Truncated')}</Badge> : null}
                  </div>
                  <div className="max-h-[300px] space-y-1 overflow-y-auto scroll-thin">
                    {preview.items.map((item) => (
                      <div key={item.file} className="flex items-center gap-2 rounded-lg border border-line bg-canvas px-2.5 py-1.5">
                        <FileText className="h-3 w-3 shrink-0 text-faint" />
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink">{item.label}</span>
                        <span className="min-w-0 max-w-[45%] truncate font-mono text-[10px] text-faint">{item.file}</span>
                        <Badge tone={!item.exists ? 'success' : overwrite ? 'waiting' : 'neutral'}>
                          {!item.exists ? copy('New') : overwrite ? copy('Update') : copy('Skip')}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </div>
              )
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      <DirectoryPicker
        open={browsing}
        machineId={effectiveMachine}
        initialPath={dir}
        onOpenChange={setBrowsing}
        onPick={(picked) => setDir(picked)}
      />
    </>
  );
}