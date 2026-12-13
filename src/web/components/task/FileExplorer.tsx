import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Columns2, File, FileCode2, FileText, Folder, FolderOpen, Image, Save, X } from 'lucide-react';
import Editor from '@monaco-editor/react';
import '../../lib/monaco';
import { useSaveWorktreeFile, useWorktreeFile, useWorktreeFiles } from '../../lib/hooks';
import { useT } from '../../i18n';
import { Button, EmptyState, Input, Spinner, cn } from '../ui';
import { Markdown } from '../Markdown';
import { toast } from 'sonner';

interface TreeNode {
  name: string;
  path: string;
  dir: boolean;
  children: TreeNode[];
}

function buildTree(files: string[]): TreeNode[] {
  const root: TreeNode[] = [];
  const dirs = new Map<string, TreeNode>();
  for (const path of files) {
    const segments = path.split('/');
    let list = root;
    let prefix = '';
    segments.forEach((segment, index) => {
      prefix = prefix ? `${prefix}/${segment}` : segment;
      const isFile = index === segments.length - 1;
      if (isFile) {
        list.push({ name: segment, path, dir: false, children: [] });
        return;
      }
      let node = dirs.get(prefix);
      if (!node) {
        node = { name: segment, path: prefix, dir: true, children: [] };
        dirs.set(prefix, node);
        list.push(node);
      }
      list = node.children;
    });
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
    nodes.forEach((node) => sort(node.children));
  };
  sort(root);
  return root;
}

function languageOf(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', json: 'json', css: 'css', scss: 'scss',
    html: 'html', md: 'markdown', yml: 'yaml', yaml: 'yaml', php: 'php', py: 'python', sh: 'shell', sql: 'sql', rs: 'rust', go: 'go',
  };
  return map[extension] ?? 'plaintext';
}

function iconOf(node: TreeNode) {
  if (node.dir) return <Folder className="h-3.5 w-3.5 text-faint" />;
  const extension = node.name.split('.').pop()?.toLowerCase() ?? '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico'].includes(extension)) return <Image className="h-3.5 w-3.5 text-info" />;
  if (extension === 'md') return <FileText className="h-3.5 w-3.5 text-muted" />;
  if (['ts', 'tsx', 'js', 'jsx', 'css', 'json', 'php', 'py'].includes(extension)) return <FileCode2 className="h-3.5 w-3.5 text-brand" />;
  return <File className="h-3.5 w-3.5 text-faint" />;
}

export function FileExplorer({ taskId }: { taskId: string }) {
  const t = useT();
  const treeQuery = useWorktreeFiles(taskId, true);
  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [tabs, setTabs] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(`yfy.files.${taskId}.tabs`) ?? '[]') as string[];
    } catch {
      return [];
    }
  });
  const [selected, setSelected] = useState<string | null>(() => {
    try {
      return localStorage.getItem(`yfy.files.${taskId}.active`);
    } catch {
      return null;
    }
  });
  const [draft, setDraft] = useState('');
  const [preview, setPreview] = useState(false);
  const [split, setSplit] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const filterRef = useRef<HTMLInputElement>(null);
  const fileQuery = useWorktreeFile(taskId, selected, Boolean(selected));
  const save = useSaveWorktreeFile();

  useEffect(() => {
    try {
      localStorage.setItem(`yfy.files.${taskId}.tabs`, JSON.stringify(tabs));
      if (selected) localStorage.setItem(`yfy.files.${taskId}.active`, selected);
    } catch {
      // storage unavailable
    }
  }, [taskId, tabs, selected]);

  const openFile = (path: string) => {
    setSelected(path);
    setTabs((current) => (current.includes(path) ? current : [...current, path]));
  };

  const closeTab = (path: string) => {
    setTabs((current) => {
      const next = current.filter((item) => item !== path);
      if (selected === path) setSelected(next[next.length - 1] ?? null);
      return next;
    });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        filterRef.current?.focus();
        filterRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const tree = useMemo(() => {
    const files = (treeQuery.data?.files ?? []).filter((path) => !filter.trim() || path.toLowerCase().includes(filter.trim().toLowerCase()));
    return buildTree(files);
  }, [treeQuery.data, filter]);

  useEffect(() => {
    if (fileQuery.data) {
      setDraft(fileQuery.data.base64 ? '' : fileQuery.data.content);
      setPreview(fileQuery.data.mime === 'image/png' || fileQuery.data.mime === 'image/jpeg' || fileQuery.data.mime === 'application/pdf');
    }
  }, [fileQuery.data]);

  const dirty = Boolean(fileQuery.data && !fileQuery.data.base64 && draft !== fileQuery.data.content);
  const binary = Boolean(fileQuery.data?.base64);

  const saveFile = () => {
    if (!selected || !fileQuery.data || binary || !dirty) return;
    save.mutate(
      { taskId, path: selected, content: draft },
      {
        onSuccess: () => toast.success(t('task.fileSaved')),
        onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
      },
    );
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveFile();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const renderNodes = (nodes: TreeNode[], depth = 0): React.ReactNode =>
    nodes.map((node) => {
      if (node.dir) {
        const open = expanded.has(node.path);
        return (
          <div key={node.path}>
            <button
              type="button"
              onClick={() =>
                setExpanded((current) => {
                  const next = new Set(current);
                  if (next.has(node.path)) next.delete(node.path);
                  else next.add(node.path);
                  return next;
                })
              }
              className="flex w-full items-center gap-1 rounded px-1.5 py-[3px] text-left text-[11px] text-muted hover:bg-raised/60 hover:text-ink"
              title={node.path}
              style={{ paddingLeft: 6 + depth * 10 }}
            >
              {open ? <ChevronDown className="h-3 w-3 shrink-0" /> : <ChevronRight className="h-3 w-3 shrink-0" />}
              {open ? <FolderOpen className="h-3.5 w-3.5 shrink-0 text-faint" /> : <Folder className="h-3.5 w-3.5 shrink-0 text-faint" />}
              <span className="truncate">{node.name}</span>
            </button>
            {open ? renderNodes(node.children, depth + 1) : null}
          </div>
        );
      }
      return (
        <button
          key={node.path}
          type="button"
          onClick={() => openFile(node.path)}
          className={cn(
            'flex w-full items-center gap-1 rounded px-1.5 py-[3px] text-left text-[11px]',
            selected === node.path ? 'bg-raised text-ink' : 'text-muted hover:bg-raised/60 hover:text-ink',
          )}
          style={{ paddingLeft: 18 + depth * 10 }}
          title={node.path}
        >
          {iconOf(node)}
          <span className="truncate">{node.name}</span>
        </button>
      );
    });

  const onDrop = async (files: FileList | null) => {
    setDragOver(false);
    for (const file of Array.from(files ?? [])) {
      if (file.size > 2 * 1024 * 1024) {
        toast.error(`${file.name}: 文件过大`);
        continue;
      }
      const textual = file.type.startsWith('text/') || /\.(md|txt|json|ts|tsx|js|jsx|css|html|yml|yaml|toml|py|sh|sql)$/i.test(file.name);
      if (!textual) {
        toast.error(`${file.name}: 仅支持文本文件拖入`);
        continue;
      }
      const content = await file.text();
      await new Promise<void>((resolve) => {
        save.mutate(
          { taskId, path: file.name, content },
          {
            onSuccess: () => {
              openFile(file.name);
              toast.success(`${file.name} 已写入`);
              resolve();
            },
            onError: (error) => {
              toast.error(error instanceof Error ? error.message : String(error));
              resolve();
            },
          },
        );
      });
    }
  };

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-[230px] shrink-0 flex-col border-r border-line">
        <div className="border-b border-line p-1.5">
          <Input ref={filterRef} value={filter} onChange={(event) => setFilter(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && tree.length) { const first = tree[0]; openFile(first.dir ? first.children[0]?.path ?? first.path : first.path); } }} placeholder={t('task.searchFiles')} className="h-6 text-[10.5px]" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1 scroll-thin">
          {treeQuery.isLoading ? (
            <div className="flex h-16 items-center justify-center">
              <Spinner />
            </div>
          ) : tree.length ? (
            renderNodes(tree)
          ) : (
            <div className="px-2 py-3 text-[10.5px] text-faint">{t('task.noFiles')}</div>
          )}
        </div>
      </div>

      <div
        className={cn('flex min-w-0 flex-1 flex-col', dragOver && 'ring-1 ring-inset ring-brand/50')}
        onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => { event.preventDefault(); void onDrop(event.dataTransfer.files); }}
      >
        {!selected ? (
          <EmptyState icon={<FileCode2 className="h-5 w-5" />} title={t('task.files')} hint={t('task.pickFile')} />
        ) : fileQuery.isLoading ? (
          <div className="flex h-full items-center justify-center">
            <Spinner />
          </div>
        ) : fileQuery.data ? (
          <>
            {tabs.length ? (
              <div className="flex h-8 shrink-0 items-stretch overflow-x-auto border-b border-line scroll-thin">
                {tabs.map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setSelected(tab)}
                    className={cn(
                      'group flex max-w-[190px] shrink-0 items-center gap-1 border-r border-line px-2 text-[10.5px]',
                      selected === tab ? 'bg-surface text-ink' : 'bg-raised/40 text-muted hover:text-ink',
                    )}
                  >
                    <span className="truncate">{tab.split('/').pop()}</span>
                    <span className="rounded p-0.5 text-faint opacity-0 group-hover:opacity-100" onClick={(event) => { event.stopPropagation(); closeTab(tab); }}>
                      <X className="h-2.5 w-2.5" />
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-2 text-[10.5px] text-faint">
              <span className="min-w-0 flex-1 truncate font-mono text-muted">{fileQuery.data.path}</span>
              {dirty ? <span className="text-waiting">●</span> : null}
              <span>{Math.max(1, Math.round(fileQuery.data.size / 1024))} KB</span>
              {!binary && fileQuery.data.mime === 'text/markdown' ? (
                <>
                  <Button variant="ghost" size="xs" onClick={() => setPreview((value) => !value)}>
                    {preview ? t('task.editFile') : t('task.preview')}
                  </Button>
                  <Button variant={split ? 'primary' : 'ghost'} size="xs" onClick={() => { setPreview(false); setSplit((value) => !value); }}>
                    <Columns2 className="mr-1 h-3 w-3" />
                    {t('task.splitPreview')}
                  </Button>
                </>
              ) : null}
              <Button variant="secondary" size="xs" disabled={!dirty || binary || save.isPending} onClick={saveFile}>
                <Save className="mr-1 h-3 w-3" />
                {t('task.saveFile')}
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              {binary ? (
                fileQuery.data.mime === 'application/pdf' ? (
                  <iframe className="h-full w-full bg-white" src={`data:${fileQuery.data.mime};base64,${fileQuery.data.content}`} title={fileQuery.data.path} />
                ) : fileQuery.data.mime.startsWith('image/') ? (
                  <div className="flex h-full items-center justify-center overflow-auto bg-[#0b0f17] p-4">
                    <img className="max-h-full max-w-full object-contain" src={`data:${fileQuery.data.mime};base64,${fileQuery.data.content}`} alt={fileQuery.data.path} />
                  </div>
                ) : (
                  <div className="px-3 py-3 text-[11px] text-faint">{t('task.binaryFile')}</div>
                )
              ) : preview && fileQuery.data.mime === 'text/markdown' ? (
                <div className="h-full overflow-y-auto px-4 py-3 scroll-thin">
                  <Markdown content={draft} />
                </div>
              ) : split && fileQuery.data.mime === 'text/markdown' ? (
                <div className="grid h-full grid-cols-2 divide-x divide-line">
                  <Editor
                    height="100%"
                    path={fileQuery.data.path}
                    language="markdown"
                    value={draft}
                    onChange={(value) => setDraft(value ?? '')}
                    theme="vs-dark"
                    options={{ fontSize: 12, fontFamily: 'JetBrains Mono, Consolas, monospace', minimap: { enabled: false }, scrollBeyondLastLine: false, wordWrap: 'on', automaticLayout: true, padding: { top: 8 } }}
                  />
                  <div className="h-full overflow-y-auto px-4 py-3 scroll-thin">
                    <Markdown content={draft} />
                  </div>
                </div>
              ) : (
                <Editor
                  height="100%"
                  path={fileQuery.data.path}
                  language={languageOf(fileQuery.data.path)}
                  value={draft}
                  onChange={(value) => setDraft(value ?? '')}
                  theme="vs-dark"
                  options={{
                    fontSize: 12,
                    fontFamily: 'JetBrains Mono, Consolas, monospace',
                    minimap: { enabled: false },
                    scrollBeyondLastLine: false,
                    wordWrap: 'on',
                    automaticLayout: true,
                    padding: { top: 8 },
                  }}
                />
              )}
            </div>
          </>
        ) : (
          <div className="px-3 py-3 text-[11px] text-danger">{t('task.noFiles')}</div>
        )}
      </div>
    </div>
  );
}
