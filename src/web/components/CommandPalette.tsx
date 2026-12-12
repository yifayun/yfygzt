import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Command } from 'cmdk';
import { ArrowRight, Cpu, FileText, FolderGit2, Inbox, LayoutDashboard, MessageSquare, Plus, Search, Settings, Sparkles, UserRound } from 'lucide-react';
import { useBootstrap, useSearch, useTasks } from '../lib/hooks';
import { useAppStore } from '../store/app';
import { useT } from '../i18n';
import { cn } from './ui';

export function CommandPalette() {
  const t = useT();
  const navigate = useNavigate();
  const { paletteOpen, setPaletteOpen, openCompose } = useAppStore();
  const [query, setQuery] = useState('');
  const { data: bootstrap } = useBootstrap();
  const { data: tasks } = useTasks();
  const search = useSearch(query);

  useEffect(() => {
    if (!paletteOpen) setQuery('');
  }, [paletteOpen]);

  const go = (path: string) => {
    setPaletteOpen(false);
    navigate(path);
  };

  const action = (fn: () => void) => {
    setPaletteOpen(false);
    fn();
  };

  const recentTasks = useMemo(() => (tasks ?? []).slice(0, 6), [tasks]);
  const foundTasks = query ? (search.data?.tasks ?? []) : recentTasks;
  const topics = query ? (search.data?.topics ?? []) : (bootstrap?.topics ?? []).slice(0, 6);
  const projects = query ? (search.data?.projects ?? []) : (bootstrap?.projects ?? []);
  const agents = query ? (search.data?.agents ?? []) : (bootstrap?.agents ?? []);

  return (
    <DialogPrimitive.Root open={paletteOpen} onOpenChange={setPaletteOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[90] bg-black/45 backdrop-blur-[3px]" />
        <DialogPrimitive.Content className="fixed left-1/2 top-[15%] z-[91] w-[640px] max-w-[92vw] -translate-x-1/2 overflow-hidden rounded-2xl border border-line-strong/70 bg-surface shadow-[var(--shadow-pop)] animate-rise">
          <DialogPrimitive.Title className="sr-only">{t('nav.search')}</DialogPrimitive.Title>
          <Command shouldFilter={false} loop className="[&_[cmdk-group-heading]]:px-2">
            <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
              <Search className="h-4 w-4 text-faint" />
              <Command.Input
                autoFocus
                value={query}
                onValueChange={setQuery}
                placeholder={t('search.placeholder')}
                className="h-6 w-full bg-transparent text-[13px] text-ink placeholder:text-faint focus:outline-none"
              />
              <span className="rounded border border-line px-1.5 py-[1px] text-[9.5px] text-faint">ESC</span>
            </div>
            <Command.List className="max-h-[440px] overflow-y-auto p-2 scroll-thin">
              <Command.Empty className="px-3 py-6 text-center text-[12px] text-faint">{t('search.empty')}</Command.Empty>

              {!query ? (
                <Command.Group heading={t('nav.new')} className="mb-1">
                  <Item icon={<Plus className="h-3.5 w-3.5" />} label={t('nav.newTask')} hint="N" onSelect={() => action(() => openCompose())} />
                  <Item icon={<FolderGit2 className="h-3.5 w-3.5" />} label={t('nav.newProject')} onSelect={() => go('/projects?new=1')} />
                </Command.Group>
              ) : null}

              {foundTasks.length ? (
                <Command.Group heading={t('search.tasks')} className="mb-1">
                  {foundTasks.map((task) => (
                    <Item
                      key={task.id}
                      icon={<FileText className="h-3.5 w-3.5" />}
                      label={`#${task.seq} ${task.title}`}
                      hint={task.phase}
                      onSelect={() => go(`/t/${task.id}`)}
                    />
                  ))}
                </Command.Group>
              ) : null}

              {topics.length ? (
                <Command.Group heading={t('search.topics')} className="mb-1">
                  {topics.map((topic) => (
                    <Item
                      key={topic.id}
                      icon={<MessageSquare className="h-3.5 w-3.5" />}
                      label={topic.title}
                      onSelect={() =>
                        action(() => {
                          useAppStore.getState().setTopic(topic.id);
                          navigate('/');
                        })
                      }
                    />
                  ))}
                </Command.Group>
              ) : null}

              {projects.length ? (
                <Command.Group heading={t('search.projects')} className="mb-1">
                  {projects.map((project) => (
                    <Item key={project.id} icon={<span>{project.icon}</span>} label={project.name} onSelect={() => go(`/p/${project.id}`)} />
                  ))}
                </Command.Group>
              ) : null}

              {agents.length ? (
                <Command.Group heading={t('search.agents')} className="mb-1">
                  {agents.map((agent) => (
                    <Item key={agent.id} icon={<UserRound className="h-3.5 w-3.5" />} label={agent.name} hint={agent.runtime} onSelect={() => go(`/agents/${agent.id}`)} />
                  ))}
                </Command.Group>
              ) : null}

              <Command.Group heading={t('nav.workspace')} className="mb-1">
                <Item icon={<LayoutDashboard className="h-3.5 w-3.5" />} label={t('nav.workspace')} onSelect={() => go('/')} />
                <Item icon={<Inbox className="h-3.5 w-3.5" />} label={t('nav.inbox')} onSelect={() => go('/inbox')} />
                <Item icon={<Cpu className="h-3.5 w-3.5" />} label={t('nav.machines')} onSelect={() => go('/machines')} />
                <Item icon={<Sparkles className="h-3.5 w-3.5" />} label={t('nav.runtime')} onSelect={() => go('/runtime')} />
                <Item icon={<Settings className="h-3.5 w-3.5" />} label={t('nav.settings')} onSelect={() => go('/settings')} />
              </Command.Group>
            </Command.List>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Item({ icon, label, hint, onSelect }: { icon: React.ReactNode; label: string; hint?: string; onSelect: () => void }) {
  return (
    <Command.Item
      onSelect={onSelect}
      className={cn(
        'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] text-ink outline-none',
        'data-[selected=true]:bg-raised',
      )}
    >
      <span className="text-faint">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint ? <span className="text-[10px] text-faint">{hint}</span> : null}
      <ArrowRight className="h-3 w-3 text-transparent" />
    </Command.Item>
  );
}
