import { useRef, useState } from 'react';
import { Monitor, MousePointerClick, RefreshCw, Send } from 'lucide-react';
import { useComputerClick, useComputerKey, useComputerScreen, useComputerType } from '../lib/hooks';
import { useT } from '../i18n';
import { Button, Input, Spinner } from '../components/ui';
import { toast } from 'sonner';

export function ComputerPage() {
  const t = useT();
  const screen = useComputerScreen();
  const click = useComputerClick();
  const type = useComputerType();
  const key = useComputerKey();
  const imageRef = useRef<HTMLImageElement>(null);
  const [text, setText] = useState('');
  const [lastAction, setLastAction] = useState('');

  const onScreenClick = (event: React.MouseEvent<HTMLImageElement>) => {
    const image = imageRef.current;
    if (!image || !screen.data) return;
    const rect = image.getBoundingClientRect();
    const x = Math.round(((event.clientX - rect.left) / rect.width) * screen.data.width);
    const y = Math.round(((event.clientY - rect.top) / rect.height) * screen.data.height);
    click.mutate(
      { x, y },
      {
        onSuccess: () => {
          setLastAction(`click ${x},${y}`);
          void screen.refetch();
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-5">
        <Monitor className="h-4 w-4 text-brand" />
        <div className="flex flex-col justify-center">
          <span className="text-[14px] font-semibold tracking-tight text-ink">{t('computer.title')}</span>
          <span className="text-[10.5px] text-faint">{t('computer.subtitle')}</span>
        </div>
        <Button variant="ghost" size="xs" className="ml-auto" onClick={() => void screen.refetch()} disabled={screen.isFetching}>
          <RefreshCw className={screen.isFetching ? 'mr-1 h-3 w-3 animate-spin' : 'mr-1 h-3 w-3'} />
          {t('computer.refresh')}
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        <div className="flex items-center gap-1.5">
          <Input
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && text) {
                type.mutate({ text }, { onSuccess: () => { setText(''); toast.success(t('computer.typed')); }, onError: (error) => toast.error(error.message) });
              }
            }}
            placeholder={t('computer.typePlaceholder')}
            className="h-7 max-w-[420px] text-[11.5px]"
          />
          <Button variant="secondary" size="sm" disabled={!text || type.isPending} onClick={() => type.mutate({ text }, { onSuccess: () => { setText(''); toast.success(t('computer.typed')); }, onError: (error) => toast.error(error.message) })}>
            <Send className="mr-1 h-3 w-3" />
            {t('computer.type')}
          </Button>
          <div className="ml-2 flex items-center gap-1">
            {['enter', 'tab', 'escape', 'backspace', 'up', 'down', 'left', 'right'].map((item) => (
              <Button key={item} variant="ghost" size="xs" onClick={() => key.mutate({ key: item }, { onError: (error) => toast.error(error.message) })}>
                {item}
              </Button>
            ))}
          </div>
          <span className="ml-auto text-[10px] text-faint">{lastAction}</span>
        </div>

        <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-line bg-black/90 p-2 scroll-thin">
          {screen.isLoading ? (
            <div className="flex h-full items-center justify-center"><Spinner /></div>
          ) : screen.data ? (
            <img
              ref={imageRef}
              src={`data:image/png;base64,${screen.data.base64}`}
              className="mx-auto block max-h-full max-w-full cursor-crosshair object-contain"
              onClick={onScreenClick}
              alt="desktop"
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-[11.5px] text-faint">
              <MousePointerClick className="h-5 w-5" />
              <span>{screen.error ? String(screen.error) : t('computer.unavailable')}</span>
              <Button variant="secondary" size="sm" onClick={() => void screen.refetch()}>{t('computer.refresh')}</Button>
            </div>
          )}
        </div>
        <div className="text-[10px] text-faint">{t('computer.hint')}</div>
      </div>
    </div>
  );
}
