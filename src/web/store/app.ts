import { create } from 'zustand';
import type { Language } from '../i18n';
import { api } from '../lib/api';

export type Theme = 'dark' | 'light' | 'blue' | 'system';

export interface BoardFilters {
  waitingOnly: boolean;
  agentId: string | null;
  projectId: string | null;
}

interface AppState {
  theme: Theme;
  language: Language;
  sidebarCollapsed: boolean;
  boardVisible: boolean;
  splitRatio: number;
  filters: BoardFilters;
  currentTopicId: string | null;
  paletteOpen: boolean;
  composeOpen: boolean;
  composeProjectId: string | null;
  hydrated: boolean;

  hydrate: (settings: { theme?: Theme; language?: Language }) => void;
  setTheme: (theme: Theme) => void;
  setLanguage: (language: Language) => void;
  toggleSidebar: () => void;
  toggleBoard: () => void;
  setSplitRatio: (ratio: number) => void;
  setFilters: (patch: Partial<BoardFilters>) => void;
  clearFilters: () => void;
  setTopic: (id: string | null) => void;
  setPaletteOpen: (open: boolean) => void;
  openCompose: (projectId?: string | null) => void;
  closeCompose: () => void;
}

const STORAGE_KEY = 'yfy.settings';

function readStored(): { theme?: Theme; language?: Language } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as { theme?: Theme; language?: Language }) : {};
  } catch {
    return {};
  }
}

function applyTheme(theme: Theme): void {
  const resolved =
    theme === 'system'
      ? window.matchMedia('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark'
      : theme;
  document.documentElement.dataset.theme = resolved;
}

function persist(theme: Theme, language: Language): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme, language }));
  } catch {
    // storage can be unavailable in private windows
  }
}

const stored = readStored();

export const useAppStore = create<AppState>((set, get) => ({
  theme: stored.theme ?? 'dark',
  language: stored.language ?? 'zh-CN',
  sidebarCollapsed: false,
  boardVisible: true,
  splitRatio: 0.38,
  filters: { waitingOnly: false, agentId: null, projectId: null },
  currentTopicId: null,
  paletteOpen: false,
  composeOpen: false,
  composeProjectId: null,
  hydrated: false,

  hydrate(settings) {
    const theme = settings.theme ?? get().theme;
    const language = settings.language ?? get().language;
    applyTheme(theme);
    document.documentElement.lang = language;
    persist(theme, language);
    set({ theme, language, hydrated: true });
  },

  setTheme(theme) {
    applyTheme(theme);
    persist(theme, get().language);
    set({ theme });
    void api.patch('/api/settings', { theme }).catch(() => undefined);
  },

  setLanguage(language) {
    document.documentElement.lang = language;
    persist(get().theme, language);
    set({ language });
    void api.patch('/api/settings', { language }).catch(() => undefined);
  },

  toggleSidebar() {
    set({ sidebarCollapsed: !get().sidebarCollapsed });
  },

  toggleBoard() {
    set({ boardVisible: !get().boardVisible });
  },

  setSplitRatio(ratio) {
    set({ splitRatio: Math.min(0.72, Math.max(0.28, ratio)) });
  },

  setFilters(patch) {
    set({ filters: { ...get().filters, ...patch } });
  },

  clearFilters() {
    set({ filters: { waitingOnly: false, agentId: null, projectId: null } });
  },

  setTopic(id) {
    set({ currentTopicId: id });
  },

  setPaletteOpen(open) {
    set({ paletteOpen: open });
  },

  openCompose(projectId) {
    set({ composeOpen: true, composeProjectId: projectId ?? null });
  },

  closeCompose() {
    set({ composeOpen: false });
  },
}));
