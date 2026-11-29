import { useCallback, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { useT } from '../i18n';
import { useBootstrap, useSaveSettings } from '../lib/hooks';
import { Button } from './ui';

interface TourStep {
  id: string;
  selector: string;
  titleKey: string;
  bodyKey: string;
}

const ALL_STEPS: TourStep[] = [
  { id: 'welcome', selector: '[data-tour="welcome"]', titleKey: 'tour.welcome', bodyKey: 'tour.welcomeBody' },
  { id: 'projects', selector: '[data-tour="projects"]', titleKey: 'tour.projects', bodyKey: 'tour.projectsBody' },
  { id: 'topics', selector: '[data-tour="topics"]', titleKey: 'tour.topics', bodyKey: 'tour.topicsBody' },
  { id: 'new-task', selector: '[data-tour="rail-new"]', titleKey: 'tour.newTask', bodyKey: 'tour.newTaskBody' },
  { id: 'machines', selector: '[data-tour="rail-machines"]', titleKey: 'tour.machines', bodyKey: 'tour.machinesBody' },
  { id: 'team', selector: '[data-tour="rail-team"]', titleKey: 'tour.team', bodyKey: 'tour.teamBody' },
  { id: 'settings', selector: '[data-tour="rail-settings"]', titleKey: 'tour.settings', bodyKey: 'tour.settingsBody' },
];

export function startTour(): void {
  window.dispatchEvent(new CustomEvent('yfy:start-tour'));
}

function rectOf(selector: string): DOMRect | null {
  const element = document.querySelector(selector);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  return rect;
}

/** Spotlight onboarding: highlights real UI elements with a step-by-step card. */
export function Tour() {
  const t = useT();
  const { data: bootstrap } = useBootstrap();
  const saveSettings = useSaveSettings();
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const steps = useMemo(() => ALL_STEPS.filter((step) => document.querySelector(step.selector)), [open]);

  const finish = useCallback(() => {
    try {
      localStorage.setItem('yfy.tour.done', '1');
    } catch {
      // storage may be unavailable
    }
    setOpen(false);
    saveSettings.mutate({ tourCompleted: true });
  }, [saveSettings]);

  const begin = useCallback(() => {
    const available = ALL_STEPS.filter((step) => document.querySelector(step.selector));
    if (!available.length) return;
    setIndex(0);
    setOpen(true);
  }, []);

  useEffect(() => {
    const onStart = () => begin();
    window.addEventListener('yfy:start-tour', onStart);
    let timer: number | null = null;
    return () => {
      window.removeEventListener('yfy:start-tour', onStart);
      if (timer) window.clearTimeout(timer);
    };
  }, [begin]);

  // Auto-start once, based on the persisted setting (the app origin changes
  // every launch because the port is random, so localStorage is not reliable).
  useEffect(() => {
    if (!bootstrap || bootstrap.settings.tourCompleted) return;
    let localDone = false;
    try {
      localDone = Boolean(localStorage.getItem('yfy.tour.done'));
    } catch {
      localDone = false;
    }
    if (localDone) return;
    const timer = window.setTimeout(begin, 900);
    return () => window.clearTimeout(timer);
  }, [bootstrap, begin]);

  useEffect(() => {
    if (!open) return;
    const update = () => setRect(rectOf(steps[index]?.selector ?? ''));
    update();
    const timer = window.setInterval(update, 400);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, index, steps]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finish();
      else if (event.key === 'ArrowRight') setIndex((value) => Math.min(steps.length - 1, value + 1));
      else if (event.key === 'ArrowLeft') setIndex((value) => Math.max(0, value - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, steps.length, finish]);

  if (!open) return null;

  const step = steps[index];
  if (!step) return null;
  const pad = 8;
  const width = 360;
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const target = rect ?? { left: viewportW / 2 - 40, top: viewportH / 2 - 40, right: viewportW / 2 + 40, bottom: viewportH / 2 + 40, width: 80, height: 80 };
  const rightSide = target.right + pad + width + 24 < viewportW;
  const left = rightSide ? target.right + pad + 14 : Math.max(16, target.left - pad - width - 14);
  const top = Math.min(Math.max(16, target.top - 12), viewportH - 250);
  const cut = {
    left: target.left - pad,
    top: target.top - pad,
    width: target.width + pad * 2,
    height: target.height + pad * 2,
  };

  return (
    <div className="fixed inset-0 z-[80]" role="dialog" aria-modal="true">
      {/* Dim everything except the highlighted element. */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute bg-black/55" style={{ left: 0, top: 0, right: 0, height: Math.max(0, cut.top) }} />
        <div className="absolute bg-black/55" style={{ left: 0, top: cut.top + cut.height, right: 0, bottom: 0 }} />
        <div className="absolute bg-black/55" style={{ left: 0, top: cut.top, width: Math.max(0, cut.left), height: cut.height }} />
        <div className="absolute bg-black/55" style={{ left: cut.left + cut.width, top: cut.top, right: 0, height: cut.height }} />
        <div
          className="absolute rounded-lg ring-2 ring-brand/80 shadow-[0_0_0_3px_rgba(52,211,180,0.25)]"
          style={{ left: cut.left, top: cut.top, width: cut.width, height: cut.height }}
        />
      </div>
      <div className="absolute inset-0" onClick={finish} />
      <div
        className="absolute w-[360px] rounded-xl border border-line bg-surface p-4 shadow-2xl"
        style={{ left, top }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <span className="text-[10.5px] font-medium text-faint">
            {t('tour.step')} {index + 1} / {steps.length}
          </span>
          <div className="ml-auto flex h-1 w-24 overflow-hidden rounded-full bg-line">
            <span className="h-full rounded-full bg-brand transition-all" style={{ width: `${((index + 1) / steps.length) * 100}%` }} />
          </div>
          <button type="button" aria-label={t('tour.close')} className="rounded p-0.5 text-faint hover:text-ink" onClick={finish}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <h3 className="mt-2 text-[14px] font-semibold text-ink">{t(step.titleKey)}</h3>
        <p className="mt-1 text-[12px] leading-5 text-muted">{t(step.bodyKey)}</p>
        <div className="mt-4 flex items-center gap-2">
          <Button variant="ghost" size="xs" onClick={finish}>
            {t('tour.skip')}
          </Button>
          <div className="ml-auto flex items-center gap-2">
            {index > 0 ? (
              <Button variant="secondary" size="xs" onClick={() => setIndex((value) => Math.max(0, value - 1))}>
                {t('tour.prev')}
              </Button>
            ) : null}
            <Button
              variant="primary"
              size="xs"
              onClick={() => {
                if (index >= steps.length - 1) finish();
                else setIndex((value) => value + 1);
              }}
            >
              {index >= steps.length - 1 ? t('tour.done') : t('tour.next')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
