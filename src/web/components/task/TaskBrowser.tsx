import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ExternalLink, Globe, MousePointer2, RefreshCw, X } from 'lucide-react';
import type { Task } from '../../../shared/types';
import { useT } from '../../i18n';
import { Button, Input, cn } from '../ui';
import { toast } from 'sonner';

const Webview = 'webview' as unknown as React.ComponentType<Record<string, unknown>>;

const DESIGN_SCRIPT = `(function () {
  if (window.__yfyDesign) return true;
  window.__yfyDesign = true;
  window.__yfyPick = null;
  var style = document.createElement('style');
  style.id = 'yfy-design-style';
  style.textContent = '*:hover { outline: 2px solid #34d3b4 !important; outline-offset: -2px !important; cursor: crosshair !important; }';
  document.head.appendChild(style);
  function selectorFor(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return '#' + (window.CSS && CSS.escape ? CSS.escape(el.id) : el.id);
    var parts = [];
    var node = el;
    while (node && node.nodeType === 1 && parts.length < 6) {
      var part = node.tagName.toLowerCase();
      if (node.classList && node.classList.length) {
        part += '.' + Array.prototype.slice.call(node.classList, 0, 2).map(function (name) {
          return window.CSS && CSS.escape ? CSS.escape(name) : name;
        }).join('.');
      }
      var parent = node.parentElement;
      if (parent) {
        var siblings = Array.prototype.filter.call(parent.children, function (item) { return item.tagName === node.tagName; });
        if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ');
  }
  function onClick(event) {
    event.preventDefault();
    event.stopPropagation();
    var el = event.target;
    window.__yfyPick = {
      selector: selectorFor(el),
      tag: el && el.tagName ? el.tagName.toLowerCase() : '',
      text: el && el.innerText ? String(el.innerText).trim().slice(0, 200) : '',
      html: el && el.outerHTML ? String(el.outerHTML).slice(0, 500) : ''
    };
  }
  window.__yfyDesignOff = function () {
    window.__yfyDesign = false;
    var node = document.getElementById('yfy-design-style');
    if (node) node.remove();
    document.removeEventListener('click', onClick, true);
  };
  document.addEventListener('click', onClick, true);
  return true;
})()`;

/** Per-worktree browser tab with a basic design-mode element picker (desktop only). */
export function TaskBrowser({ task, open, onClose, onSend }: { task: Task; open: boolean; onClose: () => void; onSend: (text: string) => void }) {
  const t = useT();
  const storageKey = `yfy.browser.${task.id}.url`;
  const [url, setUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(storageKey) ?? '';
    } catch {
      return '';
    }
  });
  const [draft, setDraft] = useState(url);
  const [src, setSrc] = useState(url);
  const [loading, setLoading] = useState(false);
  const [design, setDesign] = useState(false);
  const [picked, setPicked] = useState<{ selector: string; tag: string; text: string; html: string } | null>(null);
  const viewRef = useRef<HTMLElement & { executeJavaScript?: (code: string) => Promise<unknown> }>(null);
  const desktop = Boolean(window.yfy?.isDesktop);

  const navigate = (raw: string) => {
    let next = raw.trim();
    if (!next) return;
    if (!/^https?:\/\//i.test(next)) next = `http://${next}`;
    setUrl(next);
    setDraft(next);
    setSrc(next);
    setPicked(null);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // storage unavailable
    }
  };

  useEffect(() => {
    if (!open) return;
    const view = viewRef.current;
    if (!view || !view.addEventListener) return;
    const onStart = () => setLoading(true);
    const onStop = () => {
      setLoading(false);
      const current = (view as unknown as { getURL?: () => string }).getURL?.();
      if (current) {
        setDraft(current);
        setUrl(current);
      }
    };
    view.addEventListener('did-start-loading', onStart);
    view.addEventListener('did-stop-loading', onStop);
    view.addEventListener('did-fail-load', onStop);
    return () => {
      view.removeEventListener('did-start-loading', onStart);
      view.removeEventListener('did-stop-loading', onStop);
      view.removeEventListener('did-fail-load', onStop);
    };
  }, [open, src]);

  useEffect(() => {
    if (!design) return;
    const timer = window.setInterval(async () => {
      const view = viewRef.current;
      if (!view?.executeJavaScript) return;
      try {
        const raw = await view.executeJavaScript('window.__yfyPick ? JSON.stringify(window.__yfyPick) : null');
        if (typeof raw === 'string' && raw) {
          setPicked(JSON.parse(raw) as { selector: string; tag: string; text: string; html: string });
          setDesign(false);
          await view.executeJavaScript('window.__yfyDesignOff && window.__yfyDesignOff()');
        }
      } catch {
        // page may still be loading
      }
    }, 400);
    return () => window.clearInterval(timer);
  }, [design]);

  const toggleDesign = async () => {
    const view = viewRef.current;
    if (!view?.executeJavaScript) {
      toast.error(t('task.browserDesktopOnly'));
      return;
    }
    if (design) {
      setDesign(false);
      await view.executeJavaScript('window.__yfyDesignOff && window.__yfyDesignOff()').catch(() => undefined);
      return;
    }
    try {
      await view.executeJavaScript(DESIGN_SCRIPT);
      setPicked(null);
      setDesign(true);
      toast.success(t('task.browserDesignOn'));
    } catch {
      toast.error(t('task.browserDesktopOnly'));
    }
  };

  if (!open) return null;

  const call = (method: 'goBack' | 'goForward' | 'reload') => {
    const view = viewRef.current as unknown as Record<string, (() => void) | undefined> | null;
    view?.[method]?.();
  };

  return (
    <div className="fixed inset-y-0 right-0 z-[70] flex w-[720px] max-w-[85vw] flex-col border-l border-line bg-surface shadow-[var(--shadow-pop)]">
      <header className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line px-2">
        <Globe className="h-3.5 w-3.5 text-brand" />
        <span className="text-[12px] font-medium text-ink">{t('task.browser')}</span>
        <span className="text-[10px] text-faint">worktree · {task.title.slice(0, 24)}</span>
        <div className="ml-auto flex items-center gap-1">
          {url ? (
            <Button variant="ghost" size="xs" onClick={() => void window.yfy?.openExternal?.(url)}>
              <ExternalLink className="h-3 w-3" />
            </Button>
          ) : null}
          <Button variant="ghost" size="xs" onClick={onClose} aria-label={t('common.close')}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </header>

      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-2">
        <Button variant="ghost" size="icon" onClick={() => call('goBack')} aria-label="back">
          <ArrowLeft className="h-3.5 w-3.5" />
        </Button>
        <Button variant="ghost" size="icon" onClick={() => call('goForward')} aria-label="forward">
          <ArrowRight className="h-3.5 w-3.5" />
        </Button>
        <Button variant="ghost" size="icon" onClick={() => call('reload')} aria-label="reload">
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
        </Button>
        <Input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') navigate(draft);
          }}
          placeholder={t('task.browserUrl')}
          className="h-6 font-mono text-[11px]"
        />
        <Button size="xs" variant="secondary" onClick={() => navigate(draft)}>
          {t('common.open')}
        </Button>
        <Button
          size="xs"
          variant={design ? 'primary' : 'ghost'}
          className="shrink-0 whitespace-nowrap"
          onClick={() => void toggleDesign()}
          disabled={!desktop || !url}
        >
          <MousePointer2 className="mr-1 h-3 w-3" />
          {design ? t('task.browserDesignOn') : t('task.browserDesign')}
        </Button>
      </div>

      <div className="relative min-h-0 flex-1 bg-[#0b0f17]">
        {!desktop ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-[11.5px] text-faint">{t('task.browserDesktopOnly')}</div>
        ) : !src ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-[11.5px] text-faint">
            <Globe className="h-6 w-6" />
            {t('task.browserHint')}
          </div>
        ) : (
          <Webview
            ref={viewRef as never}
            src={src}
            partition={`persist:yfy-task-${task.id}`}
            allowpopups="false"
            className="h-full w-full"
            style={{ display: 'flex' }}
          />
        )}
        {picked ? (
          <div className="absolute inset-x-2 bottom-2 rounded-xl border border-brand/40 bg-surface/95 p-2.5 shadow-[var(--shadow-pop)] backdrop-blur">
            <div className="flex items-center gap-2 text-[11px]">
              <MousePointer2 className="h-3 w-3 text-brand" />
              <span className="font-mono text-brand">{picked.selector}</span>
              <span className="ml-auto text-faint">{picked.tag}</span>
            </div>
            {picked.text ? <div className="mt-1 line-clamp-2 text-[10.5px] text-muted">{picked.text}</div> : null}
            <div className="mt-2 flex items-center gap-1.5">
              <Button
                size="xs"
                variant="primary"
                onClick={() => {
                  onSend(`请修改页面元素 \`${picked.selector}\`：${picked.text ? `当前内容「${picked.text}」；` : ''}要求：`);
                  setPicked(null);
                  toast.success(t('task.browserPicked'));
                }}
              >
                {t('task.browserSend')}
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setPicked(null)}>
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
