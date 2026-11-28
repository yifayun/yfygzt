import { create } from 'zustand';
import type { Task } from '../../shared/types';

/** Lets any page open the shared "start task" dialog for a task. */
export const startDialogTarget = create<{ task: Task | null; open: (task: Task) => void; close: () => void }>((set) => ({
  task: null,
  open: (task) => set({ task }),
  close: () => set({ task: null }),
}));
