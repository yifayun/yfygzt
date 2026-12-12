import { useEffect, useRef } from 'react';
import { PanelRightOpen } from 'lucide-react';
import { Board } from '../components/board/Board';
import { Welcome } from '../components/Welcome';
import { ChiefChat } from '../components/chat/ChiefChat';
import { useBootstrap } from '../lib/hooks';
import { useAppStore } from '../store/app';
import { useT } from '../i18n';
import { Button } from '../components/ui';

export function Workspace() {
  const t = useT();
  const { data } = useBootstrap();
  const { currentTopicId, setTopic, boardVisible, toggleBoard, splitRatio, setSplitRatio } = useAppStore();
  const containerRef = useRef<HTMLDivElement>(null);

  const topicId = currentTopicId ?? data?.topics[0]?.id ?? null;

  useEffect(() => {
    if (!currentTopicId && topicId) setTopic(topicId);
  }, [currentTopicId, setTopic, topicId]);

  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      const element = containerRef.current;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const ratio = (event.clientX - rect.left) / rect.width;
      setSplitRatio(ratio);
    };
    const onUp = () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    const start = () => {
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    };
    const handle = document.getElementById('yfy-split-handle');
    handle?.addEventListener('mousedown', start);
    return () => {
      handle?.removeEventListener('mousedown', start);
      onUp();
    };
  }, [setSplitRatio]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(max-width: 1023px)').matches && boardVisible) toggleBoard();
    // only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!data?.projects.length) {
    return <Welcome />;
  }

  return (
    <div ref={containerRef} className="relative flex h-full min-h-0">
      <section
        className="flex min-w-0 flex-col max-lg:!w-full"
        style={{ width: boardVisible ? `${Math.round(splitRatio * 100)}%` : '100%' }}
      >
        <ChiefChat topicId={topicId} />
      </section>

      {boardVisible ? (
        <>
          <div
            id="yfy-split-handle"
            className="w-[3px] shrink-0 cursor-col-resize bg-line/70 transition-colors hover:bg-brand/50 max-lg:hidden"
            role="separator"
            aria-orientation="vertical"
          />
          <div className="flex min-w-0 flex-1 max-lg:fixed max-lg:inset-0 max-lg:z-40 max-lg:w-full">
            <Board onToggleBoard={toggleBoard} />
          </div>
        </>
      ) : (
        <div className="pointer-events-none absolute right-4 top-3">
          <Button variant="secondary" size="sm" className="pointer-events-auto" onClick={toggleBoard}>
            <PanelRightOpen className="h-3.5 w-3.5" />
            {t('workspace.unfoldBoard')}
          </Button>
        </div>
      )}
    </div>
  );
}
