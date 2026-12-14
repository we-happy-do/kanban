import type { AnalyticsPeriod, AnalyticsUnit, DrilldownFilter } from '@/server/reporting/analytics';
import type { MemberRow } from '@/server/reporting/types';
import type { TypeFilter } from '@/shared/contracts';
import type { ChangeCategory } from '@/shared/reporting-types';
import type { EventKind } from '@/server/work-items/events';
import type { MessageKey } from '@/shared/i18n';
import { formatDaysValue } from '@/ui/charts/chart-options';

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

export const STATS_TYPE_OPTION_KEYS: { value: TypeFilter; labelKey: MessageKey }[] = [
  { value: 'task', labelKey: 'ins.rep.type.task' },
  { value: 'requirement', labelKey: 'ins.rep.type.requirement' },
  { value: 'defect', labelKey: 'ins.rep.type.defect' },
  { value: 'all', labelKey: 'ins.rep.typeOpt.all' },
];

export function getStatsTypeOptions(t: Translate): { value: TypeFilter; label: string }[] {
  return STATS_TYPE_OPTION_KEYS.map((o) => ({ value: o.value, label: t(o.labelKey) }));
}

export const STATS_FILTER_LABEL_KEYS: Record<DrilldownFilter, MessageKey> = {
  all: 'ins.rep.filter.all',
  completed: 'ins.rep.filter.completed',
  open: 'ins.rep.filter.open',
  overdue: 'ins.rep.filter.overdue',
  unscheduled: 'ins.rep.filter.unscheduled',
  unestimated: 'ins.rep.filter.unestimated',
};

export function formatDeltaBadge(
  current: number,
  previous: number | null,
  period: AnalyticsPeriod,
  unit: AnalyticsUnit,
  t: Translate,
): { text: string; tone: 'positive' | 'negative' | 'neutral' } | null {
  if (previous === null || !Number.isFinite(previous) || !Number.isFinite(current)) return null;
  const prefix = t(period === 'month' ? 'ins.rep.delta.prevMonth' : 'ins.rep.delta.prevWeek');
  const flat = { text: t('ins.rep.delta.flat', { prefix }), tone: 'neutral' as const };
  if (previous === 0) {
    if (current === 0) return flat;
    const unitLabel =
      unit === 'days'
        ? t('ins.rep.delta.unitDays', { value: formatDaysValue(current) })
        : t('ins.rep.delta.unitItems', { value: Math.round(current) });
    return { text: `${prefix} +${unitLabel}`, tone: 'positive' };
  }
  const pct = Math.round(((current - previous) / previous) * 1000) / 10;
  if (!Number.isFinite(pct) || pct === 0) return flat;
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
