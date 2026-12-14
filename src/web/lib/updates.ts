import { useSyncExternalStore } from 'react';
import { IDLE_UPDATE, type UpdateState } from '../../shared/update';

/**
 * One module-level snapshot for the whole window. Both the banner and the
 * settings card read from here, so a background check that lands while the user
 * is on any page updates every surface at once — and the renderer only ever
 * asks the main process for the state once per window.
 */
let snapshot: UpdateState = IDLE_UPDATE;
const listeners = new Set<() => void>();
let started = false;

function emit(next: UpdateState | null | undefined): void {
  if (!next) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

function ensureStarted(): void {
  if (started) return;
  started = true;
  const bridge = window.yfy;
  if (!bridge?.updateState) {
    snapshot = { ...IDLE_UPDATE, phase: 'disabled' };
    return;
  }
  bridge.onUpdateState?.((next) => emit(next));
  void bridge
    .updateState()
    .then((next) => emit(next))
    .catch(() => undefined);
}

function subscribe(listener: () => void): () => void {
  ensureStarted();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function read(): UpdateState {
  ensureStarted();
  return snapshot;
}

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(subscribe, read, read);
}

export function updateSupported(): boolean {
  const bridge = window.yfy;
  return Boolean(bridge?.isDesktop && bridge.updateCheck);
}

export async function checkForUpdate(): Promise<UpdateState | null> {
  const next = await window.yfy?.updateCheck?.();
  emit(next);
  return next ?? null;
}

export async function downloadUpdate(): Promise<UpdateState | null> {
  const next = await window.yfy?.updateDownload?.();
  emit(next);
  return next ?? null;
}

export async function skipUpdate(): Promise<UpdateState | null> {
  const next = await window.yfy?.updateSkip?.();
  emit(next);
  return next ?? null;
}

export async function installUpdate(): Promise<boolean> {
  const result = await window.yfy?.updateInstall?.();
  return Boolean(result);
}
