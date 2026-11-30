import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, FolderPlus, KeyRound, Sparkles } from 'lucide-react';
import { useLoadDemo } from '../lib/hooks';
import { startTour } from './Tour';
import { useT } from '../i18n';
import { ProjectDialog } from './dialogs/ProjectDialog';
import { Button, Spinner } from './ui';
import { toast } from 'sonner';

/** First-run screen: no demo data, just the three ways to get started. */
export function Welcome() {
  const t = useT();
  const navigate = useNavigate();
  const demo = useLoadDemo();
  const [projectOpen, setProjectOpen] = useState(false);

  return (
    <div className="flex h-full min-h-0 items-center justify-center overflow-y-auto px-6 py-10">
      <div data-tour="welcome" className="w-full max-w-[640px] rounded-2xl border border-line bg-surface p-8">
        <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">{t('welcome.eyebrow')}</div>
        <h1 className="mt-2 text-[24px] font-semibold leading-tight text-ink">{t('welcome.title')}</h1>
        <p className="mt-2 text-[12.5px] leading-6 text-muted">{t('welcome.subtitle')}</p>

        <ol className="mt-6 space-y-3">
          {[
            { index: 1, title: t('welcome.step1Title'), body: t('welcome.step1Body') },
            { index: 2, title: t('welcome.step2Title'), body: t('welcome.step2Body') },
            { index: 3, title: t('welcome.step3Title'), body: t('welcome.step3Body') },
          ].map((step) => (
            <li key={step.index} className="flex gap-3">
              <span className="mt-[1px] flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-line text-[10.5px] font-semibold text-muted">
                {step.index}
              </span>
              <div>
                <div className="text-[12.5px] font-medium text-ink">{step.title}</div>
                <div className="mt-0.5 text-[11.5px] leading-5 text-faint">{step.body}</div>
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-7 flex flex-wrap items-center gap-2">
          <Button variant="primary" onClick={() => setProjectOpen(true)}>
            <FolderPlus className="h-3.5 w-3.5" />
            {t('welcome.createProject')}
          </Button>
          <Button
            variant="secondary"
            disabled={demo.isPending}
            onClick={() =>
              demo.mutate(undefined, {
                onSuccess: () => toast.success(t('welcome.demoLoaded')),
                onError: (error: Error) => toast.error(error.message),
              })
            }
          >
            {demo.isPending ? <Spinner size={14} /> : <Sparkles className="h-3.5 w-3.5" />}
            {t('welcome.loadDemo')}
          </Button>
          <Button variant="secondary" onClick={() => navigate('/settings')}>
            <KeyRound className="h-3.5 w-3.5" />
            {t('welcome.configureYunapi')}
          </Button>
          <Button variant="ghost" onClick={() => navigate('/guide')}>
            <BookOpen className="h-3.5 w-3.5" />
            {t('welcome.guide')}
          </Button>
          <Button variant="ghost" onClick={startTour}>
            {t('tour.start')}
          </Button>
        </div>
        <p className="mt-3 text-[10.5px] leading-5 text-faint">{t('welcome.demoHint')}</p>
      </div>
      <ProjectDialog open={projectOpen} onOpenChange={setProjectOpen} />
    </div>
  );
}
