import { useRef, useState } from 'react';
import { Download, File as FileIcon, Folder, FolderPlus, RotateCcw, Trash2, Upload, Users } from 'lucide-react';
import {
  useCreateDriveFolder,
  useDriveContent,
  useDriveItems,
  useRestoreDriveItem,
  useTrashDriveItem,
  useUploadDriveFile,
  type DriveItem,
} from '../lib/hooks';
import { useT } from '../i18n';
import { Button, Dialog, DialogContent, EmptyState, Field, Input, Spinner, cn } from '../components/ui';
import { FilePreview } from '../components/FilePreview';
import { toast } from 'sonner';

function sizeLabel(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

export function DrivePage() {
  const t = useT();
  const [crumbs, setCrumbs] = useState<{ id: string | null; name: string }[]>([{ id: null, name: 'Team Drive' }]);
  const [trash, setTrash] = useState(false);
  const [selected, setSelected] = useState<DriveItem | null>(null);
  const [folderOpen, setFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const parent = crumbs[crumbs.length - 1]?.id ?? null;
  const items = useDriveItems(parent, trash);
  const content = useDriveContent(selected?.kind === 'file' ? selected.id : null);
  const createFolder = useCreateDriveFolder();
  const upload = useUploadDriveFile();
  const trashItem = useTrashDriveItem();
  const restoreItem = useRestoreDriveItem();

  const openFolder = (item: DriveItem) => {
    setCrumbs((current) => [...current, { id: item.id, name: item.name }]);
    setSelected(null);
  };

  const onFiles = async (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      await new Promise<void>((resolve) => {
        upload.mutate(
          { name: file.name, parentId: parent, mime: file.type || 'application/octet-stream', dataBase64: base64 },
          { onSuccess: () => resolve(), onError: (error) => { toast.error(error.message); resolve(); } },
        );
      });
    }
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 flex-col justify-center border-b border-line px-5">
        <span className="text-[14px] font-semibold tracking-tight text-ink">{t('drive.title')}</span>
        <span className="text-[10.5px] text-faint">{t('drive.subtitle')}</span>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="flex w-[320px] shrink-0 flex-col border-r border-line">
          <div className="flex items-center gap-1 border-b border-line px-2 py-1.5">
            <Button variant="secondary" size="xs" onClick={() => inputRef.current?.click()} disabled={trash}>
              <Upload className="mr-1 h-3 w-3" />
              {t('drive.upload')}
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setFolderOpen(true)} disabled={trash}>
              <FolderPlus className="mr-1 h-3 w-3" />
              {t('drive.newFolder')}
            </Button>
            <Button variant={trash ? 'primary' : 'ghost'} size="xs" className="ml-auto" onClick={() => { setTrash((value) => !value); setSelected(null); setCrumbs([{ id: null, name: 'Team Drive' }]); }}>
              <Trash2 className="mr-1 h-3 w-3" />
              {t('drive.trash')}
            </Button>
            <input ref={inputRef} type="file" multiple className="hidden" onChange={(event) => void onFiles(event.target.files)} />
          </div>

          {!trash ? (
            <div className="flex flex-wrap items-center gap-0.5 border-b border-line px-2 py-1 text-[10.5px] text-faint">
              {crumbs.map((crumb, index) => (
                <span key={`${crumb.id ?? 'root'}-${index}`} className="flex items-center gap-0.5">
                  {index > 0 ? <span>/</span> : null}
                  <button type="button" className="hover:text-ink" onClick={() => { setCrumbs(crumbs.slice(0, index + 1)); setSelected(null); }}>
                    {crumb.name}
                  </button>
                </span>
              ))}
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto p-1 scroll-thin">
            {items.isLoading ? (
              <div className="flex h-20 items-center justify-center"><Spinner /></div>
            ) : (items.data?.items ?? []).length ? (
              (items.data?.items ?? []).map((item) => (
                <div
                  key={item.id}
                  className={cn('group flex items-center gap-2 rounded-md px-2 py-1.5 text-[11.5px]', selected?.id === item.id ? 'bg-raised text-ink' : 'text-muted hover:bg-raised/60')}
                >
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => (item.kind === 'folder' ? openFolder(item) : setSelected(item))}>
                    {item.kind === 'folder' ? <Folder className="h-3.5 w-3.5 shrink-0 text-faint" /> : <FileIcon className="h-3.5 w-3.5 shrink-0 text-faint" />}
                    <span className="truncate">{item.name}</span>
                    {item.kind === 'file' ? <span className="ml-auto shrink-0 text-[9.5px] text-faint">{sizeLabel(item.size)}</span> : null}
                  </button>
                  {trash ? (
                    <>
                      <button type="button" title={t('drive.restore')} className="text-faint hover:text-brand" onClick={() => restoreItem.mutate(item.id)}><RotateCcw className="h-3 w-3" /></button>
                      <button type="button" title={t('common.delete')} className="text-faint hover:text-danger" onClick={() => trashItem.mutate({ id: item.id, forever: true })}><Trash2 className="h-3 w-3" /></button>
                    </>
                  ) : (
                    <button type="button" title={t('common.delete')} className="text-faint opacity-0 hover:text-danger group-hover:opacity-100" onClick={() => trashItem.mutate({ id: item.id })}><Trash2 className="h-3 w-3" /></button>
                  )}
                </div>
              ))
            ) : (
              <EmptyState icon={<Users className="h-5 w-5" />} title={trash ? t('drive.trashEmpty') : t('drive.empty')} />
            )}
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col bg-surface">
          {selected?.kind === 'file' ? (
            <>
              <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3 text-[11px]">
                <FileIcon className="h-3.5 w-3.5 text-faint" />
                <span className="min-w-0 flex-1 truncate text-ink">{selected.name}</span>
                <span className="text-faint">{selected.mime}</span>
                <span className="text-faint">{sizeLabel(selected.size)}</span>
                <a className="rounded p-1 text-faint hover:text-ink" href={`/api/drive/${selected.id}/download`} title={t('common.download')}>
                  <Download className="h-3.5 w-3.5" />
                </a>
              </div>
              <div className="min-h-0 flex-1">
                {content.isLoading ? <div className="flex h-full items-center justify-center"><Spinner /></div> : content.data ? <FilePreview name={content.data.name} mime={content.data.mime} base64={content.data.base64} /> : null}
              </div>
            </>
          ) : (
            <EmptyState icon={<Folder className="h-5 w-5" />} title={t('drive.pickFile')} />
          )}
        </div>
      </div>

      <Dialog open={folderOpen} onOpenChange={setFolderOpen}>
        <DialogContent
          title={t('drive.newFolder')}
          width="w-[420px]"
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setFolderOpen(false)}>{t('common.cancel')}</Button>
              <Button
                variant="primary"
                size="sm"
                disabled={!folderName.trim() || createFolder.isPending}
                onClick={() =>
                  createFolder.mutate(
                    { name: folderName.trim(), parentId: parent },
                    { onSuccess: () => { setFolderName(''); setFolderOpen(false); }, onError: (error) => toast.error(error.message) },
                  )
                }
              >
                {t('common.save')}
              </Button>
            </>
          }
        >
          <Field label={t('drive.folderName')}>
            <Input value={folderName} onChange={(event) => setFolderName(event.target.value)} className="h-7 text-[12px]" />
          </Field>
        </DialogContent>
      </Dialog>
    </div>
  );
}
