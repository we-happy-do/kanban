import type { AnalyticsPeriod, AnalyticsUnit, DrilldownFilter } from '@/server/reporting/analytics';
import type { MemberRow } from '@/server/reporting/types';
import type { TypeFilter } from '@/shared/contracts';
import type { ChangeCategory } from '@/shared/reporting-types';
import type { EventKind } from '@/server/work-items/events';
import { formatDaysValue } from '@/ui/charts/chart-options';

export const STATS_TYPE_OPTIONS: { value: TypeFilter; label: string }[] = [
  { value: 'task', label: '任务' },
  { value: 'requirement', label: '需求' },
  { value: 'defect', label: '缺陷' },
  { value: 'all', label: '全部（父子防重算）' },
];

export const STATS_FILTER_LABELS: Record<DrilldownFilter, string> = {
  all: '全部',
  completed: '已完成',
  open: '未完成',
  overdue: '已逾期',
  unscheduled: '未排日期',
  unestimated: '未填预估人天',
};

export function formatDeltaBadge(
  current: number,
  previous: number | null,
  period: AnalyticsPeriod,
  unit: AnalyticsUnit,
): { text: string; tone: 'positive' | 'negative' | 'neutral' } | null {
  if (previous === null || !Number.isFinite(previous) || !Number.isFinite(current)) return null;
  const prefix = period === 'month' ? '较上月' : '较上周';
  if (previous === 0) {
    if (current === 0) return { text: `${prefix} 持平`, tone: 'neutral' };
    const unitLabel = unit === 'days' ? `${formatDaysValue(current)}天` : `${Math.round(current)}项`;
    return { text: `${prefix} +${unitLabel}`, tone: 'positive' };
  }
  const pct = Math.round(((current - previous) / previous) * 1000) / 10;
  if (!Number.isFinite(pct) || pct === 0) return { text: `${prefix} 持平`, tone: 'neutral' };
  if (pct > 0) return { text: `${prefix} +${pct}%`, tone: 'positive' };
  return { text: `${prefix} ${pct}%`, tone: 'negative' };
}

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
