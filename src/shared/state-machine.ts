import type { Gate, Phase, Task } from './types';

/** Actions that can move a task between phases. */
export type TaskAction =
  | 'start-plan'
  | 'start-run'
  | 'plan-complete'
  | 'request-plan-changes'
  | 'confirm'
  | 'build-complete'
  | 'request-changes'
  | 'complete'
  | 'fail'
  | 'stop'
  | 'retry'
  | 'close'
  | 'reopen';

export interface TransitionOk {
  ok: true;
  phase: Phase;
  gate: Gate | null;
  note?: string;
}

export interface TransitionError {
  ok: false;
  code: 'illegal-transition' | 'missing-plan' | 'missing-changes';
  message: string;
}

export type Transition = TransitionOk | TransitionError;

const RUNNING: Phase[] = ['queued', 'planning', 'building'];

export function isRunning(phase: Phase): boolean {
  return RUNNING.includes(phase);
}

export function isEnd(phase: Phase): boolean {
  return phase === 'done' || phase === 'failed' || phase === 'closed';
}

export function isGate(phase: Phase): boolean {
  return phase === 'confirm' || phase === 'review';
}

/**
 * The single authority on phase changes. Both the HTTP routes and the
 * orchestrator go through this function so an illegal move is impossible
 * regardless of which entry point triggered it.
 */
export function transition(
  task: Pick<Task, 'phase' | 'gate'>,
  action: TaskAction,
  ctx: { hasPlan: boolean; hasChanges: boolean },
): Transition {
  const phase = task.phase;

  switch (action) {
    case 'start-plan':
    case 'start-run': {
      if (phase === 'closed') {
        return err('illegal-transition', '已关闭的任务需要先重新打开');
      }
      if (phase === 'queued' || phase === 'planning' || phase === 'building') {
        return err('illegal-transition', '任务已在运行中');
      }
      return ok('queued', null);
    }
    case 'plan-complete': {
      if (phase !== 'queued' && phase !== 'planning') {
        return err('illegal-transition', '只有排队或规划中的任务可以完成规划');
      }
      if (!ctx.hasPlan) {
        return err('missing-plan', '没有找到计划文档，无法进入确认');
      }
      return ok('confirm', 'plan');
    }
    case 'request-plan-changes': {
      if (phase !== 'confirm') {
        return err('illegal-transition', '只有待确认的计划可以退回修改');
      }
      return ok('queued', null);
    }
    case 'confirm': {
      if (phase !== 'confirm') {
        return err('illegal-transition', '只有待确认的计划可以确认');
      }
      return ok('building', null);
    }
    case 'build-complete': {
      if (phase !== 'building') {
        return err('illegal-transition', '只有构建中的任务可以完成构建');
      }
      return ok('review', 'changes');
    }
    case 'request-changes': {
      if (phase !== 'review') {
        return err('illegal-transition', '只有待验收的变更可以退回修改');
      }
      if (!ctx.hasChanges) {
        return err('missing-changes', '没有可退回的变更');
      }
      return ok('building', null);
    }
    case 'complete': {
      if (phase !== 'review' && phase !== 'confirm') {
        return err('illegal-transition', '运行中的任务不能直接标记完成');
      }
      return ok('done', null);
    }
    case 'fail': {
      if (!isRunning(phase)) {
        return err('illegal-transition', '只有运行中的任务可以失败');
      }
      return ok('failed', null);
    }
    case 'stop': {
      if (!isRunning(phase)) {
        return err('illegal-transition', '只有运行中的任务可以停止');
      }
      return ok('failed', null, 'stopped');
    }
    case 'retry': {
      if (phase !== 'failed') {
        return err('illegal-transition', '只有失败的任务可以重试');
      }
      return ok('queued', null);
    }
    case 'close': {
      if (phase === 'closed') {
        return err('illegal-transition', '任务已经关闭');
      }
      if (isRunning(phase)) {
        return err('illegal-transition', '运行中的任务不能关闭，请先停止');
      }
      return ok('closed', null);
    }
    case 'reopen': {
      if (phase !== 'done' && phase !== 'closed' && phase !== 'failed') {
        return err('illegal-transition', '只有已结束的任务可以重新打开');
      }
      if (ctx.hasChanges) return ok('review', 'changes');
      if (ctx.hasPlan) return ok('confirm', 'plan');
      return ok('todo', null);
    }
    default:
      return err('illegal-transition', `未知操作: ${String(action)}`);
  }
}

function ok(phase: Phase, gate: Gate | null, note?: string): TransitionOk {
  return { ok: true, phase, gate, note };
}

function err(code: TransitionError['code'], message: string): TransitionError {
  return { ok: false, code, message };
}
