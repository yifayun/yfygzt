import { create } from 'zustand';
import type { RunEvent } from '../../shared/types';

export interface LiveEvent {
  type: RunEvent['type'];
  runId?: string;
  taskId?: string;
  at: number;
  payload: Record<string, unknown>;
}

interface LiveState {
  byRun: Record<string, LiveEvent[]>;
  lastRunByTask: Record<string, string>;
  push: (event: LiveEvent) => void;
  reset: (runId: string) => void;
}

const MAX_EVENTS = 400;

export const useLiveStore = create<LiveState>((set) => ({
  byRun: {},
  lastRunByTask: {},
  push(event) {
    if (!event.runId) return;
    set((state) => {
      const list = state.byRun[event.runId!] ?? [];
      const next = [...list, event].slice(-MAX_EVENTS);
      return {
        byRun: { ...state.byRun, [event.runId!]: next },
        lastRunByTask: event.taskId ? { ...state.lastRunByTask, [event.taskId]: event.runId! } : state.lastRunByTask,
      };
    });
  },
  reset(runId) {
    set((state) => {
      const next = { ...state.byRun };
      delete next[runId];
      return { byRun: next };
    });
  },
}));
