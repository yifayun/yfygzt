import { useEffect, useState } from 'react';
import { ArrowUp, Check, Folder, FolderGit2 } from 'lucide-react';
import { useBrowseDir } from '../../lib/hooks';
import { useT } from '../../i18n';
import { Badge, Button, Dialog, DialogContent, Input, Spinner } from '../ui';

export function DirectoryPicker({
  open,
  machineId,
  initialPath,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  machineId: string | null;
  initialPath: string;
  onOpenChange: (open: boolean) => void;
  onPick: (path: string) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(initialPath);
  const [current, setCurrent] = useState<string | null>(initialPath || null);
  const { data, isFetching, error } = useBrowseDir(machineId, current, open);

  useEffect(() => {
    if (!open) return;
    setDraft(initialPath);
    setCurrent(initialPath || null);
  }, [open, initialPath]);

  useEffect(() => {
    if (data?.path) setDraft(data.path);
  }, [data?.path]);

  const go = (target: string | null) => {
    if (!target) return;
    setCurrent(target);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('project.browseTitle')}
        description={t('project.browseHint')}
        width="w-[560px]"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!data?.path}
              onClick={() => {
                if (!data?.path) return;
                onPick(data.path);
                onOpenChange(false);
              }}
            >
              {data?.isRepo ? <Check className="h-3.5 w-3.5" /> : <FolderGit2 className="h-3.5 w-3.5" />}
              {t('project.pickDir')}
            </Button>
          </>
        }
      >
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('project.parentDir')}
              disabled={!data?.parent}
              onClick={() => go(data?.parent ?? null)}
            >
              <ArrowUp className="h-4 w-4" />
            </Button>
            <Input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') go(draft.trim() || null);
              }}
              className="h-8 font-mono text-[11px]"
            />
            <Button variant="secondary" size="sm" className="shrink-0 whitespace-nowrap" onClick={() => go(draft.trim() || null)}>
              {t('common.open')}
            </Button>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-faint">
            <span className="truncate font-mono">{data?.path ?? '—'}</span>
            {data?.isRepo ? <Badge tone="success">{t('project.gitRepo')}</Badge> : <Badge tone="neutral">{t('project.notRepo')}</Badge>}
            {isFetching ? <Spinner size={11} /> : null}
          </div>

          <div className="h-[280px] overflow-y-auto rounded-lg border border-line bg-canvas/40 scroll-thin">
            {error ? <div className="p-3 text-[11.5px] text-danger">{(error as Error).message}</div> : null}
            {!error && data?.dirs.length === 0 ? <div className="p-3 text-[11.5px] text-faint">{t('project.noDirs')}</div> : null}
            {data?.dirs.map((dir) => (
              <button
                key={dir.path}
                type="button"
                onClick={() => go(dir.path)}
                className="flex w-full items-center gap-2 border-b border-line/40 px-3 py-2 text-left text-[12px] text-muted hover:bg-raised hover:text-ink"
              >
                <Folder className="h-3.5 w-3.5 shrink-0 text-faint" />
                <span className="min-w-0 flex-1 truncate">{dir.name}</span>
              </button>
            ))}
          </div>
          <div className="text-[10.5px] text-faint">{t('project.browseNote')}</div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
