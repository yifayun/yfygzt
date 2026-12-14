import { useLocation, useNavigate } from 'react-router-dom';
import { Activity, BookOpen, CalendarClock, Cpu, HardDrive, History, Inbox, LibraryBig, LogOut, Monitor, Moon, PanelLeft, Plus, Search, Settings, Sun, Users } from 'lucide-react';
import { useBootstrap, useSession } from '../lib/hooks';
import { useAppStore } from '../store/app';
import { useT } from '../i18n';
import { BrandMark } from './Brand';
import { Avatar, Tip } from './ui';
import { cn } from './ui';
import { api, setSession } from '../lib/api';

function RailButton({
  label,
  icon,
  active,
  badge,
  onClick,
  primary,
  tour,
}: {
  label: string;
  icon: React.ReactNode;
  active?: boolean;
  badge?: number;
  onClick: () => void;
  primary?: boolean;
  tour?: string;
}) {
  return (
    <Tip label={label} side="right">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        data-tour={tour}
        className={cn(
          'relative flex h-9 w-9 items-center justify-center rounded-lg transition-colors',
          primary
            ? 'bg-brand text-brand-ink hover:brightness-105'
            : active
              ? 'bg-raised text-ink'
              : 'text-muted hover:bg-raised hover:text-ink',
        )}
      >
        {icon}
        {active && !primary ? <span className="absolute -left-2 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-brand" /> : null}
        {badge ? (
          <span className="absolute -right-0.5 -top-0.5 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-waiting px-1 text-[9px] font-semibold text-black">
            {badge > 9 ? '9+' : badge}
          </span>
        ) : null}
      </button>
    </Tip>
  );
}

export function Rail() {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const { data } = useBootstrap();
  const session = useSession();
  const identity = session.data?.identity;
  const { openCompose, setPaletteOpen, theme, setTheme, sidebarCollapsed, toggleSidebar } = useAppStore();
  const unread = data?.counts.inboxUnread ?? 0;
  const path = location.pathname;
  const isDark = theme === 'dark' || (theme === 'system' && !window.matchMedia('(prefers-color-scheme: light)').matches);

  return (
    <nav className="flex w-[54px] shrink-0 flex-col items-center gap-1 border-r border-line bg-surface py-3">
      <button type="button" onClick={() => navigate('/')} aria-label={t('app.name')} className="mb-1 rounded-lg">
        <BrandMark size={26} />
      </button>
      <button
        type="button"
        onClick={toggleSidebar}
        title={sidebarCollapsed ? t('nav.expand') : t('nav.collapse')}
        aria-label={sidebarCollapsed ? t('nav.expand') : t('nav.collapse')}
        aria-expanded={!sidebarCollapsed}
        className="mb-2 flex h-7 w-7 items-center justify-center rounded-md text-faint transition-colors hover:bg-raised hover:text-ink"
      >
        <PanelLeft className="h-3.5 w-3.5" />
      </button>

      <RailButton label={`${t('nav.new')} · ${t('newTask.title')}`} icon={<Plus className="h-[17px] w-[17px]" />} primary tour="rail-new" onClick={() => openCompose()} />
      <RailButton label={`${t('nav.search')} ⌘K`} icon={<Search className="h-[16px] w-[16px]" />} onClick={() => setPaletteOpen(true)} />
      <RailButton
        label={t('nav.inbox')}
        icon={<Inbox className="h-[16px] w-[16px]" />}
        active={path.startsWith('/inbox')}
        badge={unread}
        onClick={() => navigate('/inbox')}
      />
      <RailButton label={t('drive.title')} icon={<HardDrive className="h-[16px] w-[16px]" />} active={path.startsWith('/drive')} onClick={() => navigate('/drive')} />
      <RailButton label={t('computer.title')} icon={<Monitor className="h-[16px] w-[16px]" />} active={path.startsWith('/computer')} onClick={() => navigate('/computer')} />
      <RailButton label={t('runs.title')} icon={<History className="h-[16px] w-[16px]" />} active={path.startsWith('/runs')} onClick={() => navigate('/runs')} />
      <RailButton label={t('schedules.title')} icon={<CalendarClock className="h-[16px] w-[16px]" />} active={path.startsWith('/schedules')} onClick={() => navigate('/schedules')} />
      <RailButton label={t('knowledge.title')} icon={<LibraryBig className="h-[16px] w-[16px]" />} active={path.startsWith('/knowledge')} onClick={() => navigate('/knowledge')} />
      <RailButton label={t('nav.machines')} tour="rail-machines" icon={<Cpu className="h-[16px] w-[16px]" />} active={path.startsWith('/machines')} onClick={() => navigate('/machines')} />
      <RailButton label={t('team.title')} tour="rail-team" icon={<Users className="h-[16px] w-[16px]" />} active={path.startsWith('/team') || path.startsWith('/agents')} onClick={() => navigate('/team')} />
      <RailButton label={t('nav.runtime')} icon={<Activity className="h-[16px] w-[16px]" />} active={path.startsWith('/runtime')} onClick={() => navigate('/runtime')} />

      <div className="mt-auto flex flex-col items-center gap-1">
        <RailButton
          label={t('nav.guide')}
          icon={<BookOpen className="h-[16px] w-[16px]" />}
          active={path.startsWith('/guide')}
          onClick={() => navigate('/guide')}
        />
        <RailButton
          label={isDark ? t('settings.light') : t('settings.dark')}
          icon={isDark ? <Sun className="h-[16px] w-[16px]" /> : <Moon className="h-[16px] w-[16px]" />}
          onClick={() => setTheme(isDark ? 'light' : 'dark')}
        />
        <RailButton label={t('nav.settings')} tour="rail-settings" icon={<Settings className="h-[16px] w-[16px]" />} active={path.startsWith('/settings')} onClick={() => navigate('/settings')} />
        <button
          type="button"
          onClick={() => navigate('/settings')}
          className="mt-1"
          aria-label={identity?.name ?? 'account'}
          title={identity ? `${identity.name} · ${identity.role}` : undefined}
        >
          <Avatar name={identity?.name ?? data?.members[0]?.name ?? 'Y'} size={26} color="#A78BFA" />
        </button>
        {identity && !identity.owner ? (
          <button
            type="button"
            title={t('license.signOut')}
            aria-label={t('license.signOut')}
            className="flex h-6 w-6 items-center justify-center rounded-md text-faint transition-colors hover:bg-raised hover:text-ink"
            onClick={async () => {
              await api.post('/api/auth/logout').catch(() => undefined);
              setSession(null);
              window.location.reload();
            }}
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>
    </nav>
  );
}
