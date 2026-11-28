import { CalendarClock, Sparkles } from 'lucide-react';
import { useT } from '../i18n';
import { EmptyState } from '../components/ui';

export function StubPage({ ns }: { ns: 'skills' | 'schedules' }) {
  const t = useT();
  const isSkills = ns === 'skills';
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        {isSkills ? <Sparkles className="h-4 w-4 text-brand" /> : <CalendarClock className="h-4 w-4 text-brand" />}
        <span className="text-[13px] font-medium text-ink">{t(`${ns}.title` as never)}</span>
        <span className="rounded border border-line px-1.5 py-[1px] text-[9.5px] uppercase tracking-wide text-faint">soon</span>
      </header>
      <div className="flex flex-1 items-center justify-center">
        <EmptyState icon={isSkills ? <Sparkles className="h-6 w-6" /> : <CalendarClock className="h-6 w-6" />} title={t(`${ns}.empty` as never)} />
      </div>
    </div>
  );
}
