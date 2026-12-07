import type { MemberRow } from '@/server/reporting/types';
import type { ChangeCategory } from '@/shared/reporting-types';
import type { EventKind } from '@/server/work-items/events';

export type MemberSummary = {
  total: number;
  completed: number;
  rate: number | null;
  ratePercent: number;
};

export type ReportingChipTone = 'primary' | 'success' | 'warn' | 'danger' | 'muted';

/** Aggregate member totals and completion rate while clamping ratePercent to 0..100. */
export function summarizeMemberStats(members: Pick<MemberRow, 'total' | 'completed'>[]): MemberSummary {
  let total = 0;
  let completed = 0;
  for (const member of members) {
    total += member.total;
    completed += member.completed;
  }
  if (total <= 0) {
    return { total: 0, completed: 0, rate: null, ratePercent: 0 };
  }
  const rate = completed / total;
  const ratePercent = Math.min(100, Math.max(0, rate * 100));
  return { total, completed, rate, ratePercent };
}

/** Format a completion ratio in zh-CN percentage notation or an em-dash when empty. */
export function formatCompletionRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return '—';
  return new Intl.NumberFormat('zh-CN', {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(rate);
}

/** Map a reporting change category or raw event kind to a semantic badge tone. */
export function changeCategoryTone(
  category: ChangeCategory | 'created_completed' | EventKind | 'other',
): ReportingChipTone {
  switch (category) {
    case 'completed':
    case 'created_completed':
    case 'restored':
      return 'success';
    case 'archived':
      return 'danger';
    case 'moved_in':
    case 'moved':
    case 'status':
      return 'primary';
    case 'reopened':
    case 'moved_out':
      return 'warn';
    case 'created':
    case 'assignee':
    case 'type':
    case 'other':
    default:
      return 'muted';
  }
}
