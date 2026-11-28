import { describe, expect, it } from 'vitest';
import { isEnd, isGate, transition } from '../src/shared/state-machine';

const ctx = { hasPlan: true, hasChanges: true };

describe('task state machine', () => {
  it('starts a todo task into the queue', () => {
    const result = transition({ phase: 'todo', gate: null }, 'start-plan', ctx);
    expect(result).toEqual({ ok: true, phase: 'queued', gate: null });
  });

  it('blocks a second start while running', () => {
    const result = transition({ phase: 'building', gate: null }, 'start-run', ctx);
    expect(result.ok).toBe(false);
  });

  it('moves a written plan to the confirm gate', () => {
    const result = transition({ phase: 'planning', gate: null }, 'plan-complete', ctx);
    expect(result).toMatchObject({ ok: true, phase: 'confirm', gate: 'plan' });
  });

  it('refuses to confirm without a plan', () => {
    const result = transition({ phase: 'planning', gate: null }, 'plan-complete', { hasPlan: false, hasChanges: false });
    expect(result).toMatchObject({ ok: false, code: 'missing-plan' });
  });

  it('confirms into building and completes into review', () => {
    expect(transition({ phase: 'confirm', gate: 'plan' }, 'confirm', ctx)).toMatchObject({ phase: 'building' });
    expect(transition({ phase: 'building', gate: null }, 'build-complete', ctx)).toMatchObject({
      phase: 'review',
      gate: 'changes',
    });
  });

  it('sends review back to building when changes are requested', () => {
    expect(transition({ phase: 'review', gate: 'changes' }, 'request-changes', ctx)).toMatchObject({ phase: 'building' });
  });

  it('cannot complete a running task directly', () => {
    expect(transition({ phase: 'building', gate: null }, 'complete', ctx).ok).toBe(false);
  });

  it('retries a failed task into the queue', () => {
    expect(transition({ phase: 'failed', gate: null }, 'retry', ctx)).toMatchObject({ phase: 'queued' });
  });

  it('reopens a finished task to its resting gate', () => {
    expect(transition({ phase: 'done', gate: null }, 'reopen', { hasPlan: true, hasChanges: true })).toMatchObject({
      phase: 'review',
      gate: 'changes',
    });
    expect(transition({ phase: 'closed', gate: null }, 'reopen', { hasPlan: true, hasChanges: false })).toMatchObject({
      phase: 'confirm',
      gate: 'plan',
    });
    expect(transition({ phase: 'done', gate: null }, 'reopen', { hasPlan: false, hasChanges: false })).toMatchObject({
      phase: 'todo',
    });
  });

  it('classifies phases', () => {
    expect(isGate('confirm')).toBe(true);
    expect(isGate('review')).toBe(true);
    expect(isGate('building')).toBe(false);
    expect(isEnd('done')).toBe(true);
    expect(isEnd('closed')).toBe(true);
    expect(isEnd('failed')).toBe(true);
    expect(isEnd('planning')).toBe(false);
  });
});
