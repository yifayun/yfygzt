import type { Agent, Machine, Project, Route, Run, Task } from '../shared/types';
import type { RuntimePreset } from '../shared/runtimes';
import type { Host } from '../host/types';

export type EngineEventType = 'thinking' | 'text' | 'tool' | 'log' | 'usage';

export interface RunContext {
  task: Task;
  run: Run;
  project: Project;
  agent: Agent | null;
  machine: Machine;
  host: Host;
  worktree: string;
  baseSha: string;
  branch: string;
  mode: 'plan' | 'build';
  route: Route;
  preset?: RuntimePreset | null;
  planText: string | null;
  skills?: string | null;
  memory?: string | null;
  knowledge?: string | null;
  feedback: string | null;
  signal: AbortSignal;
  emit: (type: EngineEventType, payload: Record<string, unknown>) => void;
}

export interface EngineResult {
  plan: string | null;
  summary: string;
  tokens: number;
  steps: number;
}

export interface Runner {
  readonly id: string;
  run(context: RunContext): Promise<EngineResult>;
}

/** Optional external tool source (MCP connections) for the API executor. */
export interface Toolbox {
  tools: { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }[];
  call: (name: string, args: Record<string, unknown>) => Promise<string>;
}

export class EngineError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}
