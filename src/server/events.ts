import type { RunEvent } from '../shared/types';
import type { Repo } from '../db/repo';

export interface StoredEvent {
  id: number;
  type: RunEvent['type'];
  runId?: string;
  taskId?: string;
  seq: number;
  at: number;
  payload: Record<string, unknown>;
}

type Listener = (event: StoredEvent) => void;

/**
 * Every live update flows through here: run output, task transitions,
 * machine status and notifications. Events are persisted so an SSE client can
 * reconnect with Last-Event-ID and catch up.
 */
export class EventBus {
  private listeners = new Set<Listener>();

  constructor(private readonly repo: Repo) {}

  publish(input: { type: RunEvent['type']; runId?: string | null; taskId?: string | null; payload?: Record<string, unknown> }): StoredEvent {
    const at = Date.now();
    const id = this.repo.appendEvent({
      runId: input.runId ?? null,
      taskId: input.taskId ?? null,
      seq: 0,
      type: input.type,
      payload: input.payload ?? {},
    });
    const event: StoredEvent = {
      id,
      type: input.type,
      runId: input.runId ?? undefined,
      taskId: input.taskId ?? undefined,
      seq: id,
      at,
      payload: input.payload ?? {},
    };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // a broken client must not break a run
      }
    }
    return event;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  replaySince(lastEventId: number, limit = 400): StoredEvent[] {
    return this.repo.listEventsSince(lastEventId, limit).map((row) => ({
      id: row.id,
      type: row.type as RunEvent['type'],
      runId: row.runId ?? undefined,
      taskId: row.taskId ?? undefined,
      seq: row.id,
      at: row.createdAt,
      payload: (row.payload ?? {}) as Record<string, unknown>,
    }));
  }
}
