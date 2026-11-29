import { useNavigate } from 'react-router-dom';
import { ArrowLeft, BookOpen } from 'lucide-react';
import guide from '../content/guide.md?raw';
import { Markdown } from '../components/Markdown';
import { Button } from '../components/ui';
import { useT } from '../i18n';
import { startTour } from '../components/Tour';

export function GuidePage() {
  const t = useT();
  const navigate = useNavigate();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-[52px] shrink-0 items-center gap-3 border-b border-line px-5">
        <Button variant="ghost" size="sm" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-3.5 w-3.5" />
          {t('common.back')}
        </Button>
        <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
          <BookOpen className="h-4 w-4 text-brand" />
          {t('guide.title')}
        </div>
        <Button variant="secondary" size="sm" className="ml-auto" onClick={startTour}>
          {t('tour.start')}
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-[760px] rounded-xl border border-line bg-surface px-7 py-6">
          <Markdown content={guide} />
        </div>
      </div>
    </div>
  );
}
