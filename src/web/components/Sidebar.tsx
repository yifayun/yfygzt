import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronRight, FolderGit2, MessageSquare, PanelLeftClose, Plus, Radio, Trash2 } from 'lucide-react';
import { useBootstrap, useCreateTopic, useDeleteTopic, useTasks } from '../lib/hooks';
import { useAppStore } from '../store/app';
import { useT } from '../i18n';
import { toast } from 'sonner';
import { cn, IconButton, Spinner } from './ui';

export function Sidebar() {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const { data } = useBootstrap();
  const { data: tasks } = useTasks();
  const { sidebarCollapsed, toggleSidebar, currentTopicId, setTopic } = useAppStore();
  const createTopic = useCreateTopic();
  const deleteTopic = useDeleteTopic();
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [topicsOpen, setTopicsOpen] = useState(true);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(max-width: 1023px)').matches && !sidebarCollapsed) toggleSidebar();
    // only react to route changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  if (sidebarCollapsed) return null;

  const projects = data?.projects ?? [];
  const topics = data?.topics ?? [];
  const counts = data?.counts;

  const taskCount = (projectId: string) => (tasks ?? []).filter((task) => task.projectId === projectId && task.phase !== 'done').length;

  return (
    <aside className="flex w-[236px] shrink-0 flex-col border-r border-line bg-canvas max-lg:fixed max-lg:inset-y-0 max-lg:left-[52px] max-lg:z-40 max-lg:shadow-[var(--shadow-pop)]">
      <div className="flex h-12 items-center justify-between gap-2 border-b border-line px-3">
        <button type="button" onClick={() => navigate('/settings')} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
          <span className="min-w-0 truncate text-[12px] font-semibold text-ink">{data?.team.name ?? 'YFY'}</span>
          <span className="shrink-0 rounded border border-line px-1 py-[0px] text-[9px] uppercase tracking-wide text-faint">local</span>
        </button>
        <IconButton onClick={toggleSidebar} title={t('nav.collapse')} aria-label={t('nav.collapse')}>
          <PanelLeftClose className="h-4 w-4" />
        </IconButton>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3 scroll-thin">
        <section data-tour="projects">
          <button
            type="button"
            onClick={() => setProjectsOpen((open) => !open)}
            className="group flex w-full items-center gap-1 px-1.5 py-1 text-[10.5px] font-medium uppercase tracking-wider text-faint hover:text-muted"
          >
            {projectsOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            {t('nav.projects')}
            <span className="ml-1 text-[10px] normal-case tracking-normal text-faint/70">{projects.length}</span>
            <span
              role="button"
              tabIndex={0}
              className="ml-auto rounded p-0.5 opacity-0 transition-opacity hover:bg-raised group-hover:opacity-100"
              onClick={(event) => {
                event.stopPropagation();
                navigate('/projects?new=1');
              }}
              onKeyDown={() => undefined}
            >
              <Plus className="h-3 w-3" />
            </span>
          </button>
          {projectsOpen ? (
            <ul className="mt-1 space-y-0.5">
              {projects.map((project) => {
                const active = location.pathname === `/p/${project.id}`;
                return (
                  <li key={project.id}>
                    <button
                      type="button"
                      onClick={() => navigate(`/p/${project.id}`)}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] transition-colors',
                        active ? 'bg-raised text-ink' : 'text-muted hover:bg-raised/60 hover:text-ink',
                      )}
                    >
                      <span className="text-[13px]">{project.icon}</span>
                      <span className="min-w-0 flex-1 truncate">{project.name}</span>
                      {taskCount(project.id) ? <span className="text-[10.5px] text-faint">{taskCount(project.id)}</span> : null}
                    </button>
                  </li>
                );
              })}
              {!projects.length ? (
                <li>
                  <button
                    type="button"
                    onClick={() => navigate('/projects?new=1')}
                    className="flex w-full items-center gap-2 rounded-md border border-dashed border-line px-2 py-1.5 text-left text-[12px] text-faint hover:border-line-strong hover:text-muted"
                  >
                    <FolderGit2 className="h-3.5 w-3.5" />
                    {t('project.addTitle')}
                  </button>
                </li>
              ) : null}
            </ul>
          ) : null}
        </section>

        <section data-tour="topics" className="mt-4">
          <div className="group flex w-full items-center gap-1 px-1.5 py-1 text-[10.5px] font-medium uppercase tracking-wider text-faint">
            <button type="button" onClick={() => setTopicsOpen((open) => !open)} className="flex items-center gap-1 hover:text-muted">
              {topicsOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              {t('nav.topics')}
              <span className="ml-1 text-[10px] normal-case tracking-normal text-faint/70">{topics.length}</span>
            </button>
            <button
              type="button"
              className="ml-auto rounded p-0.5 opacity-0 transition-opacity hover:bg-raised group-hover:opacity-100"
              onClick={() => {
                createTopic.mutate(t('workspace.newTopicTitle'), {
                  onSuccess: (topic) => {
                    setTopic(topic.id);
                    navigate('/');
                  },
                });
              }}
              title={t('nav.newTopic')}
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>
          {topicsOpen ? (
            <ul className="mt-1 space-y-0.5">
              {topics.map((topic) => {
                const active = location.pathname === '/' && currentTopicId === topic.id;
                const waiting = topic.brief?.waiting ?? 0;
                return (
                  <li key={topic.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => {
                        setTopic(topic.id);
                        navigate('/');
                      }}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 pr-7 text-left text-[12.5px] transition-colors',
                        active ? 'bg-raised text-ink' : 'text-muted hover:bg-raised/60 hover:text-ink',
                      )}
                    >
                      <MessageSquare className={cn('h-3.5 w-3.5 shrink-0', active ? 'text-brand' : 'text-faint')} />
                      <span className="min-w-0 flex-1 truncate">{topic.title}</span>
                      {waiting ? <span className="h-1.5 w-1.5 rounded-full bg-waiting" /> : null}
                    </button>
                    <button
                      type="button"
                      aria-label={t('settings.deleteTopic')}
                      title={t('settings.deleteTopic')}
                      className="absolute right-1 top-1/2 hidden -translate-y-1/2 rounded p-1 text-faint hover:bg-raised hover:text-danger group-hover:block"
                      onClick={(event) => {
                        event.stopPropagation();
                        if (!window.confirm(t('settings.deleteTopicConfirm'))) return;
                        deleteTopic.mutate(topic.id, {
                          onSuccess: () => {
                            if (currentTopicId === topic.id) {
                              const next = topics.find((item) => item.id !== topic.id) ?? null;
                              setTopic(next?.id ?? null);
                            }
                          },
                          onError: (error: Error) => toast.error(error.message),
                        });
                      }}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </section>
      </div>

      <div className="border-t border-line px-3 py-2.5">
        <div className="flex items-center justify-between text-[11px] text-faint">
          <span className="inline-flex items-center gap-1.5">
            <Radio className="h-3 w-3 text-brand" />
            {counts ? `${counts.running} ${t('workspace.runningNow')}` : '—'}
          </span>
          {createTopic.isPending ? <Spinner size={11} /> : null}
        </div>
      </div>
    </aside>
  );
}
