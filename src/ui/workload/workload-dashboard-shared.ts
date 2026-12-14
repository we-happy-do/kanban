import type { Id, ItemType, TypeFilter } from '@/shared/contracts';
import type { MessageKey } from '@/shared/i18n';
import type { WorkloadPeriod, WorkloadStatusScope } from '@/server/reporting/workload';
import { formatDaysValue } from '@/ui/charts/chart-options';
import type { WorkloadAlertFilter } from '@/ui/workspace/query-parsers';

export type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

export type WorkloadQueryState = {
  period: WorkloadPeriod;
  month: string;
  week: string;
  projectsParam: Id[];
  type: TypeFilter;
  status: WorkloadStatusScope;
  onlyOverloaded: boolean;
  member: string | null;
  weekIdx: number | null;
  projectId: Id | null;
  alert: WorkloadAlertFilter | null;
};

export type WorkloadQueryPatch = Partial<WorkloadQueryState>;

export type WorkloadNavigate = (patch: WorkloadQueryPatch) => void;

export const TYPE_OPTION_KEYS: { value: TypeFilter; key: MessageKey }[] = [
  { value: 'all', key: 'wl.dash.type.all' },
  { value: 'requirement', key: 'wl.dash.type.requirement' },
  { value: 'task', key: 'wl.dash.type.task' },
  { value: 'defect', key: 'wl.dash.type.defect' },
];

export const ITEM_TYPE_KEYS: Record<ItemType, MessageKey> = {
  requirement: 'wl.dash.type.requirement',
  task: 'wl.dash.type.task',
  defect: 'wl.dash.type.defect',
};

export function formatDeltaBadge(
  t: Translate,
  current: number,
  previous: number,
  period: WorkloadPeriod,
): { text: string; tone: 'positive' | 'negative' | 'neutral' } {
  const prefix = t(period === 'month' ? 'wl.dash.delta.prevMonth' : 'wl.dash.delta.prevWeek');
  const flat = { text: t('wl.dash.delta.flat', { prefix }), tone: 'neutral' as const };
  if (previous === 0) {
    if (current === 0) return flat;
    return { text: t('wl.dash.delta.days', { prefix, days: formatDaysValue(current) }), tone: 'positive' };
  }
  const pct = Math.round(((current - previous) / previous) * 1000) / 10;
  if (!Number.isFinite(pct) || pct === 0) return flat;
  if (pct > 0) return { text: t('wl.dash.delta.pct', { prefix, pct: `+${pct}` }), tone: 'positive' };
  return { text: t('wl.dash.delta.pct', { prefix, pct }), tone: 'negative' };
}
