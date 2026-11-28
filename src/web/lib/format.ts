import type { Language } from '../i18n';
import type { Phase } from '../../shared/types';

export type Tone = 'neutral' | 'brand' | 'waiting' | 'danger' | 'success' | 'review' | 'info';

export const PHASE_META: Record<Phase, { key: string; tone: Tone; dot: string; column: 'backlog' | 'progress' | 'confirm' | 'done' }> = {
  todo: { key: 'phase.todo', tone: 'neutral', dot: 'bg-faint', column: 'backlog' },
  queued: { key: 'phase.queued', tone: 'info', dot: 'bg-info', column: 'progress' },
  planning: { key: 'phase.planning', tone: 'info', dot: 'bg-info', column: 'progress' },
  building: { key: 'phase.building', tone: 'brand', dot: 'bg-brand', column: 'progress' },
  confirm: { key: 'phase.confirm', tone: 'waiting', dot: 'bg-waiting', column: 'confirm' },
  review: { key: 'phase.review', tone: 'review', dot: 'bg-review', column: 'confirm' },
  done: { key: 'phase.done', tone: 'success', dot: 'bg-success', column: 'done' },
  failed: { key: 'phase.failed', tone: 'danger', dot: 'bg-danger', column: 'confirm' },
  closed: { key: 'phase.closed', tone: 'neutral', dot: 'bg-faint', column: 'done' },
};

export const COLUMNS: { id: 'backlog' | 'progress' | 'confirm' | 'done'; titleKey: string; emptyKey: string }[] = [
  { id: 'backlog', titleKey: 'workspace.backlog', emptyKey: 'workspace.nothingBacklog' },
  { id: 'progress', titleKey: 'workspace.inProgress', emptyKey: 'workspace.nothingProgress' },
  { id: 'confirm', titleKey: 'workspace.toConfirm', emptyKey: 'workspace.nothingConfirm' },
  { id: 'done', titleKey: 'workspace.doneColumn', emptyKey: 'workspace.nothingDone' },
];

export function columnOf(phase: Phase): 'backlog' | 'progress' | 'confirm' | 'done' {
  return PHASE_META[phase].column;
}

export function formatRelative(timestamp: number, language: Language): string {
  const diff = Date.now() - timestamp;
  const formatter = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  if (diff < 60_000) return formatter.format(-Math.round(diff / 1000), 'second');
  if (diff < 3_600_000) return formatter.format(-Math.round(diff / 60_000), 'minute');
  if (diff < 86_400_000) return formatter.format(-Math.round(diff / 3_600_000), 'hour');
  return formatter.format(-Math.round(diff / 86_400_000), 'day');
}

export function formatDateTime(timestamp: number, language: Language): string {
  return new Intl.DateTimeFormat(language, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(timestamp);
}

export function formatDuration(ms: number, language: Language): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 100) / 10;
  if (seconds < 60) return `${seconds}${language === 'en-US' ? 's' : ' 秒'}`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}${language === 'en-US' ? 'm' : ' 分'} ${Math.round(seconds % 60)}${language === 'en-US' ? 's' : ' 秒'}`;
}

export function formatTokens(tokens: number): string {
  if (tokens < 1000) return String(tokens);
  return `${(tokens / 1000).toFixed(1)}k`;
}

export function shortSha(sha: string | null | undefined): string {
  return sha ? sha.slice(0, 7) : '';
}

export function isWaitingOnYou(phase: Phase): boolean {
  return phase === 'confirm' || phase === 'review';
}
