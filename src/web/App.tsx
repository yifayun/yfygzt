import { useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { TooltipProvider } from './components/ui';
import { Rail } from './components/Rail';
import { UpdateBanner } from './components/UpdateBanner';
import { Sidebar } from './components/Sidebar';
import { CommandPalette } from './components/CommandPalette';
import { NewTaskDialog } from './components/dialogs/NewTaskDialog';
import { StartDialog } from './components/dialogs/StartDialog';
import { startDialogTarget } from './lib/dialog-bus';
import { BrandMark } from './components/Brand';
import { Workspace } from './pages/Workspace';
import { GuidePage } from './pages/GuidePage';
import { TaskPage } from './pages/TaskPage';
import { TeamPage } from './pages/TeamPage';
import { AgentPage } from './pages/AgentPage';
import { MachinesPage } from './pages/MachinesPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { ProjectPage } from './pages/ProjectPage';
import { InboxPage } from './pages/InboxPage';
import { SettingsPage } from './pages/SettingsPage';
import { RuntimePage } from './pages/RuntimePage';
import { SkillsPage } from './pages/SkillsPage';
import { KnowledgePage } from './pages/KnowledgePage';
import { DrivePage } from './pages/DrivePage';
import { RunsPage } from './pages/RunsPage';
import { ComputerPage } from './pages/ComputerPage';
import { SchedulesPage } from './pages/SchedulesPage';
import { useBootstrap, useEventStream } from './lib/hooks';
import { useAppStore } from './store/app';
import { useT } from './i18n';
import { Toaster } from 'sonner';
import { Tour } from './components/Tour';
import { ActivationGate } from './components/ActivationGate';
import { LoginGate } from './components/LoginGate';
import { api, ApiError } from './lib/api';
import { queryClient } from './lib/query';

function SessionRestore() {
  const location = useLocation();
  const navigate = useNavigate();
  const bootstrap = useBootstrap();
  const restored = useRef(false);
  const restoreEnabled = bootstrap.data?.settings.restoreSession !== false;

  useEffect(() => {
    if (!location.pathname.startsWith('/t/') && !location.pathname.startsWith('/p/')) return;
    try {
      localStorage.setItem('yfy.lastRoute', `${location.pathname}${location.search}`);
    } catch {
      // storage unavailable
    }
  }, [location]);

  useEffect(() => {
    if (restored.current || !bootstrap.data) return;
    restored.current = true;
    if (!restoreEnabled || location.pathname !== '/') return;
    let last: string | null = null;
    try {
      last = localStorage.getItem('yfy.lastRoute');
    } catch {
      last = null;
    }
    if (!last || !last.startsWith('/')) return;
    if (last.startsWith('/t/') || last.startsWith('/p/')) navigate(last, { replace: true });
  }, [bootstrap.data, location.pathname, navigate, restoreEnabled]);

  return null;
}

function Shortcuts() {
  const navigate = useNavigate();
  const { setPaletteOpen, toggleSidebar, openCompose } = useAppStore();
  const language = useAppStore((state) => state.language);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      const modifier = event.metaKey || event.ctrlKey;
      if (modifier && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(true);
        return;
      }
      if (modifier && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        toggleSidebar();
        return;
      }
      if (!typing && !modifier && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        openCompose();
      }
      if (!typing && !modifier && event.key === '?' ) {
        event.preventDefault();
        navigate('/settings');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [navigate, openCompose, setPaletteOpen, toggleSidebar]);

  // Keep the native menu in sync with the UI language.
  useEffect(() => {
    void window.yfy?.setMenuLanguage?.(language);
  }, [language]);

  // Native menu items are forwarded here so they can drive the SPA.
  useEffect(() => {
    const off = window.yfy?.onCommand?.((command) => {
      if (command === 'new-task') openCompose();
      else if (command === 'settings') navigate('/settings');
      else if (command === 'guide') navigate('/guide');
    });
    return () => off?.();
  }, [navigate, openCompose]);

  return null;
}

function StartDialogHost() {
  const task = startDialogTarget((state) => state.task);
  return (
    <StartDialog
      task={task}
      open={Boolean(task)}
      onOpenChange={(open) => {
        if (!open) startDialogTarget.getState().close();
      }}
    />
  );
}

function LicenseGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<'loading' | 'valid' | 'invalid'>('loading');
  useEffect(() => {
    if (!window.yfy?.licenseStatus) {
      setState('valid');
      return;
    }
    let alive = true;
    void window.yfy
      .licenseStatus()
      .then((snapshot) => {
        if (alive) setState(snapshot.valid ? 'valid' : 'invalid');
      })
      .catch(() => {
        if (alive) setState('invalid');
      });
    return () => {
      alive = false;
    };
  }, []);
  if (state === 'loading') {
    return (
      <div className="flex h-full items-center justify-center bg-canvas text-faint">
        <BrandMark size={30} />
      </div>
    );
  }
  if (state === 'invalid') return <ActivationGate onActivated={() => setState('valid')} />;
  return <>{children}</>;
}

function Layout() {
  const { theme } = useAppStore();
  return (
    <div className="flex h-full overflow-hidden bg-canvas text-ink">
      <Rail />
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <UpdateBanner />
        <Routes>
          <Route path="/" element={<Workspace />} />
          <Route path="/t/:id" element={<TaskPage />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/p/:id" element={<ProjectPage />} />
          <Route path="/team" element={<TeamPage />} />
          <Route path="/agents/:id" element={<AgentPage />} />
          <Route path="/machines" element={<MachinesPage />} />
          <Route path="/runtime" element={<RuntimePage />} />
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        <Route path="/guide" element={<GuidePage />} />
      <Route path="/skills" element={<SkillsPage />} />
      <Route path="/knowledge" element={<KnowledgePage />} />
      <Route path="/drive" element={<DrivePage />} />
          <Route path="/runs" element={<RunsPage />} />
          <Route path="/computer" element={<ComputerPage />} />
      <Route path="/schedules" element={<SchedulesPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <CommandPalette />
      <Tour />
      <NewTaskDialog />
      <StartDialogHost />
      <Toaster
        position="bottom-right"
        theme={theme === 'dark' ? 'dark' : theme === 'system' ? 'system' : 'light'}
        toastOptions={{
          style: {
            background: 'var(--surface)',
            border: '1px solid var(--line)',
            color: 'var(--ink)',
            fontSize: '12.5px',
          },
        }}
      />
    </div>
  );
}

export function App() {
  const t = useT();
  const bootstrap = useBootstrap();
  const hydrate = useAppStore((state) => state.hydrate);
  const theme = useAppStore((state) => state.theme);

  useEffect(() => {
    if (!bootstrap.data) return;
    hydrate({ theme: bootstrap.data.settings.theme, language: bootstrap.data.settings.language });
    document.documentElement.dataset.density = bootstrap.data.settings.uiDensity ?? 'comfortable';
  }, [bootstrap.data, hydrate]);

  useEffect(() => {
    if (!bootstrap.data) return;
    document.documentElement.dataset.density = bootstrap.data.settings.uiDensity ?? 'comfortable';
  }, [bootstrap.data]);

  useEffect(() => {
    if (theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      document.documentElement.dataset.theme = media.matches ? 'light' : 'dark';
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  useEventStream(Boolean(bootstrap.data));

  // A 401 means this browser has no session yet: show the sign-in card and
  // keep the rest of the app unmounted so nothing polls a URL it cannot read.
  if (bootstrap.isError && bootstrap.error instanceof ApiError && bootstrap.error.status === 401) {
    return (
      <TooltipProvider delayDuration={250}>
        <LoginGate
          expired={Boolean(api.currentSession())}
          onSignedIn={() => {
            void queryClient.invalidateQueries();
            void bootstrap.refetch();
          }}
        />
      </TooltipProvider>
    );
  }

  if (bootstrap.isLoading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-canvas text-muted">
        <BrandMark size={34} />
        <div className="text-[12px]">{t('status.loadingApp')}</div>
      </div>
    );
  }

  if (bootstrap.isError || !bootstrap.data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-canvas text-muted">
        <BrandMark size={34} />
        <div className="text-[12.5px] text-danger">{t('status.offline')}</div>
        <button
          type="button"
          className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink hover:bg-raised"
          onClick={() => void bootstrap.refetch()}
        >
          {t('status.retry')}
        </button>
      </div>
    );
  }

  return (
    <TooltipProvider delayDuration={250}>
      <BrowserRouter>
        <SessionRestore />
        <Shortcuts />
        <LicenseGate>
          <Layout />
        </LicenseGate>
      </BrowserRouter>
    </TooltipProvider>
  );
}
