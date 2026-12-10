import { z } from 'zod';
import {
  DomainError,
  idSchema,
  parse,
  typeFilterSchema,
  type Actor,
  type Id,
  type ItemType,
  type Page,
  type Priority,
  type TypeFilter,
} from '@/shared/contracts';
import { digestScope, makeCursor, parseCursor } from '../cursor';
import { db } from '../db';
import { LOCAL_ADMIN_LOGIN } from '../projects/access';
import { eventSelect, type EventRow, type ItemSnapshot } from '../work-items/events';
import { toWorkItem, workItemFrom, workItemSelect, type WorkItem, type WorkItemRow } from '../work-items/types';
import {
  computeIterationBurndown,
  computePeriodDelivered,
  type BurndownItemMeta,
  type BurndownPoint,
  type DailyTrendPoint,
} from './burndown';
import {
  classifyLoadStatus,
  computeIterationCapacityDays,
  computeWeekPeriodCapacity,
  type LoadStatus,
  type MonthCapacityLookup,
} from './capacity-math';
import { loadCapacityResolver } from './capacity';
import { computeSuppressedParentIds, countWeekdays, interpolateEstimateDays, round2 } from './interpolation';
import { reportingPageSize, requireReportScope } from './queries';
import {
  dateRangeToUtcBounds,
  isoWeekBounds,
  monthBounds,
  previousMonth,
  previousWeek,
  resolveTimezone,
  todayInTimezone,
} from './timezone';

export type AnalyticsPeriod = 'iteration' | 'month' | 'week';
export type AnalyticsUnit = 'days' | 'count';
export type DrilldownFilter = 'all' | 'completed' | 'open' | 'overdue' | 'unscheduled' | 'unestimated';

export type CapacityResolver = {
  defaultMonthlyDays: number;
  defaultWeeklyDays: number;
  lookupForMember: (userId: Id) => MonthCapacityLookup;
  lookupCompany: MonthCapacityLookup;
};

export const defaultCapacityResolver: CapacityResolver = {
  defaultMonthlyDays: 21,
  defaultWeeklyDays: 5,
  lookupForMember: () => () => ({ effectiveDays: 21, hasOverride: false }),
  lookupCompany: () => ({ effectiveDays: 21, hasOverride: false }),
};

export type AnalyticsRange = {
  startDate: string;
  endDate: string;
  label: string;
  month: string | null;
  weekStart: string | null;
  previousRange: { startDate: string; endDate: string; label: string } | null;
};

export type AnalyticsKpis = {
  plannedDays: number;
  completedDays: number;
  openDays: number;
  overdueDays: number;
  totalCount: number;
  completedCount: number;
  openCount: number;
  overdueCount: number;
  completionRateDays: number | null;
  completionRateCount: number | null;
  deliveredDays: number;
  deliveredCount: number;
  previousDeliveredDays: number | null;
  previousDeliveredCount: number | null;
};

export type AnalyticsAlerts = {
  unestimatedCount: number;
  unscheduledCount: number;
  unscheduledDays: number;
};

export type StatusBreakdownSlice = {
  key: 'completed' | 'started' | 'unstarted' | 'overdue';
  label: string;
  count: number;
  days: number;
};

export type TypeBreakdownSlice = {
  key: string;
  label: string;
  count: number;
  days: number;
};

export type AnalyticsMemberRow = {
  assigneeId: Id | null;
  displayName: string;
  active: boolean;
  total: number;
  completed: number;
  open: number;
  started: number;
  unstarted: number;
  overdue: number;
  rate: number | null;
  assignedDays: number;
  completedDays: number;
  startedDays: number;
  unstartedDays: number;
  openDays: number;
  capacityDays: number | null;
  loadRate: number | null;
  status: LoadStatus | null;
};

export type IterationAnalytics = {
  projectId: Id;
  iteration: { id: Id; name: string; startsOn: string; endsOn: string };
  period: AnalyticsPeriod;
  type: TypeFilter;
  effectiveUnit: AnalyticsUnit;
  autoFallbackToCount: boolean;
  tz: string;
  today: string;
  range: AnalyticsRange;
  benchmarkCapacityDays: number;
  remainingWorkdays: number;
  requiredDailyBurnDays: number | null;
  requiredDailyBurnCount: number | null;
  kpis: AnalyticsKpis;
  alerts: AnalyticsAlerts;
  statusBreakdown: StatusBreakdownSlice[];
  typeBreakdown: {
    mode: 'type' | 'priority';
    slices: TypeBreakdownSlice[];
  };
  burndown: BurndownPoint[];
  dailyTrend: DailyTrendPoint[];
  members: AnalyticsMemberRow[];
};

export type AnalyticsDrilldownItem = WorkItem & {
  allocatedDays: number;
  suppressedByChildren: boolean;
  childCount: number;
  isOverdue: boolean;
};

const periodSchema = z.enum(['iteration', 'month', 'week']);
const unitSchema = z.enum(['days', 'count']);
const drilldownFilterSchema = z.enum(['all', 'completed', 'open', 'overdue', 'unscheduled', 'unestimated']);

const analyticsInputSchema = z.object({
  period: periodSchema.optional(),
  month: z.string().optional(),
  week: z.string().optional(),
  type: typeFilterSchema.optional(),
  unit: unitSchema.optional(),
  tz: z.string().optional(),
});

const drilldownInputSchema = z.object({
  period: periodSchema.optional(),
  month: z.string().optional(),
  week: z.string().optional(),
  type: typeFilterSchema.optional(),
  assigneeId: idSchema.nullable().optional(),
  filter: drilldownFilterSchema.optional(),
  tz: z.string().optional(),
  cursor: z.string().optional(),
});

const drilldownAnchor = z.object({
  number: z.number().int().min(1).max(2_147_483_647),
  id: idSchema,
});

const TYPE_LABELS: Record<ItemType, string> = {
  requirement: '需求',
  task: '任务',
  defect: '缺陷',
};

const PRIORITY_LABELS: Record<Priority, string> = {
  urgent: '紧急',
  high: '高',
  normal: '普通',
  low: '低',
};

type IterationMetaRow = {
  id: Id;
  name: string;
  startsOn: string;
  endsOn: string;
};

type ProjectMemberRow = { userId: Id; displayName: string; active: boolean; assignable: boolean };

type ItemMetaRow = {
  id: Id;
  parentId: Id | null;
  estimateDays: string | number | null;
};

function effectiveEstimate(estimateDays: number | null): number {
  return estimateDays !== null && Number.isFinite(estimateDays) && estimateDays > 0 ? estimateDays : 0;
}

function resolvePeriodRange(
  period: AnalyticsPeriod,
  iteration: IterationMetaRow,
  today: string,
  requestedMonth?: string,
  requestedWeek?: string,
): AnalyticsRange {
  if (period === 'iteration') {
    return {
      startDate: iteration.startsOn,
      endDate: iteration.endsOn,
      label: iteration.name,
      month: null,
      weekStart: null,
      previousRange: null,
    };
  }

  if (period === 'month') {
    const defaultMonth = today > iteration.endsOn ? iteration.endsOn.slice(0, 7) : today.slice(0, 7);
    const resolvedMonth = requestedMonth?.trim() || defaultMonth;
    const { monthStart, monthEnd } = monthBounds(resolvedMonth);
    const prev = previousMonth(resolvedMonth);
    return {
      startDate: monthStart,
      endDate: monthEnd,
      label: resolvedMonth,
      month: resolvedMonth,
      weekStart: null,
      previousRange: {
        startDate: prev.monthStart,
        endDate: prev.monthEnd,
        label: prev.month,
      },
    };
  }

  const defaultWeekAnchor = today > iteration.endsOn ? iteration.endsOn : today;
  const { weekStart, weekEnd } = isoWeekBounds(requestedWeek?.trim() || defaultWeekAnchor);
  const prev = previousWeek(weekStart);
  return {
    startDate: weekStart,
    endDate: weekEnd,
    label: `${weekStart} ~ ${weekEnd}`,
    month: null,
    weekStart,
    previousRange: {
      startDate: prev.weekStart,
      endDate: prev.weekEnd,
      label: `${prev.weekStart} ~ ${prev.weekEnd}`,
    },
  };
}

function coveredMonthsForPeriod(period: AnalyticsPeriod, range: AnalyticsRange, iteration: IterationMetaRow): string[] {
  if (period === 'month' && range.month) {
    return [range.month];
  }
  const startMonth = (period === 'week' ? range.startDate : iteration.startsOn).slice(0, 7);
  const endMonth = (period === 'week' ? range.endDate : iteration.endsOn).slice(0, 7);
  const [startYear, startM] = startMonth.split('-').map(Number);
  const [endYear, endM] = endMonth.split('-').map(Number);
  const months: string[] = [];
  let year = startYear;
  let month = startM;
  while (year < endYear || (year === endYear && month <= endM)) {
    months.push(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

function computeCapacityForPeriod(
  period: AnalyticsPeriod,
  range: AnalyticsRange,
  iteration: IterationMetaRow,
  defaultWeeklyDays: number,
  lookup: MonthCapacityLookup,
): number {
  if (period === 'month') {
    const resolved = lookup(range.month!);
    return Number.isFinite(resolved.effectiveDays) && resolved.effectiveDays >= 0 ? resolved.effectiveDays : 0;
  }
  if (period === 'week') {
    return computeWeekPeriodCapacity(range.startDate, range.endDate, defaultWeeklyDays, lookup);
  }
  return computeIterationCapacityDays(iteration.startsOn, iteration.endsOn, lookup);
}

type EvaluatedItem = {
  item: WorkItem;
  suppressedByChildren: boolean;
  childCount: number;
  included: boolean;
  allocatedDays: number;
  isOverdue: boolean;
  isUnscheduled: boolean;
  isUnestimated: boolean;
};

function evaluateIterationItems(
  items: readonly WorkItem[],
  period: AnalyticsPeriod,
  range: AnalyticsRange,
  today: string,
): {
  suppressedParentIds: Set<Id>;
  evaluated: EvaluatedItem[];
} {
  const suppressedParentIds = computeSuppressedParentIds(items);
  const childCountByParent = new Map<Id, number>();
  for (const item of items) {
    if (item.parentId !== null) {
      childCountByParent.set(item.parentId, (childCountByParent.get(item.parentId) ?? 0) + 1);
    }
  }

  const evaluated: EvaluatedItem[] = items.map((item) => {
    const suppressedByChildren = suppressedParentIds.has(item.id);
    const childCount = childCountByParent.get(item.id) ?? 0;
    const isOverdue = item.statusCategory !== 'completed' && item.dueDate !== null && item.dueDate < today;
    const isUnscheduled = item.startDate === null && item.dueDate === null;

    if (period === 'iteration') {
      const allocatedDays = suppressedByChildren ? 0 : effectiveEstimate(item.estimateDays);
      return {
        item,
        suppressedByChildren,
        childCount,
        included: true,
        allocatedDays,
        isOverdue,
        isUnscheduled,
        isUnestimated: !suppressedByChildren && item.estimateDays === null,
      };
    }

    const alloc = interpolateEstimateDays(item, range.startDate, range.endDate);
    const allocatedDays = suppressedByChildren ? 0 : alloc.days;
    return {
      item,
      suppressedByChildren,
      childCount,
      included: alloc.overlaps,
      allocatedDays,
      isOverdue,
      isUnscheduled: alloc.unscheduled,
      isUnestimated: !suppressedByChildren && alloc.overlaps && item.estimateDays === null,
    };
  });

  return { suppressedParentIds, evaluated };
}

async function loadIterationAndItems(
  actor: Actor,
  projectId: Id,
  iterationId: Id,
  type: TypeFilter,
): Promise<{ iteration: IterationMetaRow; items: WorkItem[] }> {
  await requireReportScope(actor, projectId, { kind: 'iteration', iterationId });

  const [iterRes, itemsRes] = await Promise.all([
    db.query<IterationMetaRow>(
      `select id, name, starts_on::text as "startsOn", ends_on::text as "endsOn"
       from iterations where project_id=$1 and id=$2`,
      [projectId, iterationId],
    ),
    db.query<WorkItemRow>(
      `select ${workItemSelect} from ${workItemFrom}
       where w.project_id=$1 and w.iteration_id=$2 and w.archived_at is null and ($3='all' or w.type=$3)
       order by w.number asc, w.id asc`,
      [projectId, iterationId, type],
    ),
  ]);

  const iteration = iterRes.rows[0];
  if (!iteration) throw new DomainError('not_found');

  return {
    iteration,
    items: itemsRes.rows.map(toWorkItem),
  };
}

export async function getIterationAnalytics(
  actor: Actor,
  projectId: Id,
  iterationId: Id,
  raw?: {
    period?: AnalyticsPeriod;
    month?: string;
    week?: string;
    type?: TypeFilter;
    unit?: AnalyticsUnit;
    tz?: string;
    now?: Date;
    capacityResolver?: CapacityResolver;
  },
): Promise<IterationAnalytics> {
  const input = parse(analyticsInputSchema, {
    period: raw?.period,
    month: raw?.month,
    week: raw?.week,
    type: raw?.type,
    unit: raw?.unit,
    tz: raw?.tz,
  });

  const period: AnalyticsPeriod = input.period ?? 'iteration';
  const type: TypeFilter = input.type ?? 'task';
  const tz = resolveTimezone(input.tz);
  const today = todayInTimezone(tz, raw?.now ?? new Date());

  const { iteration, items } = await loadIterationAndItems(actor, projectId, iterationId, type);
  const range = resolvePeriodRange(period, iteration, today, input.month, input.week);

  const maxEndDate = iteration.endsOn > range.endDate ? iteration.endsOn : range.endDate;
  const { toUtc } = dateRangeToUtcBounds(maxEndDate, maxEndDate, tz);

  const [membersRes, metaRes, eventsRes] = await Promise.all([
    db.query<ProjectMemberRow>(
      `select a.id as "userId", a.display_name as "displayName",
              (m.exited_at is null and a.disabled_at is null) as active, (a.login <> $2) as assignable
       from project_members m join accounts a on a.id=m.user_id
       where m.project_id=$1
       order by active desc, a.display_name asc, a.id asc`,
      [projectId, LOCAL_ADMIN_LOGIN],
    ),
    db.query<ItemMetaRow>(
      `select id, parent_id as "parentId", estimate_days as "estimateDays"
       from work_items where project_id=$1`,
      [projectId],
    ),
    db.query<EventRow>(
      `select ${eventSelect} from work_item_events e
       where e.project_id=$1 and e.occurred_at < $2::timestamptz
       order by e.occurred_at asc, e.id asc`,
      [projectId, toUtc],
    ),
  ]);

  const activeMemberIds = membersRes.rows.filter((m) => m.active && m.assignable).map((m) => m.userId);
  const resolver =
    raw?.capacityResolver ??
    (await loadCapacityResolver(coveredMonthsForPeriod(period, range, iteration), activeMemberIds));

  const { suppressedParentIds, evaluated } = evaluateIterationItems(items, period, range, today);

  const hasAnyEstimate = items.some((item) => item.estimateDays !== null);
  const effectiveUnit: AnalyticsUnit = input.unit ?? (hasAnyEstimate ? 'days' : 'count');
  const autoFallbackToCount = input.unit === undefined && !hasAnyEstimate;

  let plannedDaysRaw = 0;
  let completedDaysRaw = 0;
  let overdueDaysRaw = 0;
  let totalCount = 0;
  let completedCount = 0;
  let overdueCount = 0;

  let unestimatedCount = 0;
  let unscheduledCount = 0;
  let unscheduledDaysRaw = 0;

  const statusBuckets = {
    completed: { count: 0, daysRaw: 0 },
    started: { count: 0, daysRaw: 0 },
    unstarted: { count: 0, daysRaw: 0 },
    overdue: { count: 0, daysRaw: 0 },
  };

  const breakdownMode: 'type' | 'priority' = type === 'all' ? 'type' : 'priority';
  const breakdownKeys: readonly string[] =
    breakdownMode === 'type'
      ? (['requirement', 'task', 'defect'] as const)
      : (['urgent', 'high', 'normal', 'low'] as const);
  const breakdownBuckets = new Map<string, { count: number; daysRaw: number }>(
    breakdownKeys.map((k) => [k, { count: 0, daysRaw: 0 }]),
  );

  type MemberAccum = {
    total: number;
    completed: number;
    started: number;
    unstarted: number;
    overdue: number;
    assignedDaysRaw: number;
    completedDaysRaw: number;
    startedDaysRaw: number;
    unstartedDaysRaw: number;
  };
  const emptyAccum = (): MemberAccum => ({
    total: 0,
    completed: 0,
    started: 0,
    unstarted: 0,
    overdue: 0,
    assignedDaysRaw: 0,
    completedDaysRaw: 0,
    startedDaysRaw: 0,
    unstartedDaysRaw: 0,
  });

  const byAssignee = new Map<Id | null, MemberAccum>();

  for (const entry of evaluated) {
    if (!entry.suppressedByChildren && entry.isUnscheduled) {
      unscheduledCount += 1;
      unscheduledDaysRaw += effectiveEstimate(entry.item.estimateDays);
    }
    if (entry.isUnestimated) {
      unestimatedCount += 1;
    }

    if (!entry.included) continue;

    const { item, allocatedDays, isOverdue } = entry;
    totalCount += 1;
    plannedDaysRaw += allocatedDays;

    if (item.statusCategory === 'completed') {
      completedCount += 1;
      completedDaysRaw += allocatedDays;
      statusBuckets.completed.count += 1;
      statusBuckets.completed.daysRaw += allocatedDays;
    } else if (isOverdue) {
      overdueCount += 1;
      overdueDaysRaw += allocatedDays;
      statusBuckets.overdue.count += 1;
      statusBuckets.overdue.daysRaw += allocatedDays;
    } else if (item.statusCategory === 'started') {
      statusBuckets.started.count += 1;
      statusBuckets.started.daysRaw += allocatedDays;
    } else {
      statusBuckets.unstarted.count += 1;
      statusBuckets.unstarted.daysRaw += allocatedDays;
    }

    const bkKey = breakdownMode === 'type' ? item.type : item.priority;
    const bk = breakdownBuckets.get(bkKey);
    if (bk) {
      bk.count += 1;
      bk.daysRaw += allocatedDays;
    }

    let acc = byAssignee.get(item.assigneeId);
    if (!acc) {
      acc = emptyAccum();
      byAssignee.set(item.assigneeId, acc);
    }
    acc.total += 1;
    acc.assignedDaysRaw += allocatedDays;
    if (item.statusCategory === 'completed') {
      acc.completed += 1;
      acc.completedDaysRaw += allocatedDays;
    } else if (item.statusCategory === 'started') {
      acc.started += 1;
      acc.startedDaysRaw += allocatedDays;
    } else {
      acc.unstarted += 1;
      acc.unstartedDaysRaw += allocatedDays;
    }
    if (isOverdue) {
      acc.overdue += 1;
    }
  }

  const itemMeta = new Map<Id, BurndownItemMeta>();
  for (const row of metaRes.rows) {
    itemMeta.set(row.id, {
      parentId: row.parentId,
      estimateDays: row.estimateDays === null ? null : Number(row.estimateDays),
    });
  }

  const scopeMatcher = (snap: ItemSnapshot) =>
    snap.scope.kind === 'iteration' && snap.scope.iterationId === iterationId;

  const burndown = computeIterationBurndown({
    startsOn: iteration.startsOn,
    endsOn: iteration.endsOn,
    today,
    tz,
    iterationId,
    type,
    events: eventsRes.rows,
    itemMeta,
  });

  const delivered = computePeriodDelivered({
    startDate: range.startDate,
    endDate: range.endDate,
    today,
    tz,
    scopeMatcher,
    type,
    events: eventsRes.rows,
    itemMeta,
    suppressedParentIds,
  });

  let previousDeliveredDays: number | null = null;
  let previousDeliveredCount: number | null = null;
  if (range.previousRange) {
    const prevDelivered = computePeriodDelivered({
      startDate: range.previousRange.startDate,
      endDate: range.previousRange.endDate,
      today,
      tz,
      scopeMatcher,
      type,
      events: eventsRes.rows,
      itemMeta,
      suppressedParentIds,
    });
    previousDeliveredDays = prevDelivered.deliveredDays;
    previousDeliveredCount = prevDelivered.deliveredCount;
  }

  const plannedDays = round2(plannedDaysRaw);
  const completedDays = round2(completedDaysRaw);
  const openDays = round2(plannedDays - completedDays);
  const overdueDays = round2(overdueDaysRaw);
  const openCount = totalCount - completedCount;

  const remainingWorkdays =
    today > iteration.endsOn
      ? 0
      : countWeekdays(today > iteration.startsOn ? today : iteration.startsOn, iteration.endsOn);
  const requiredDailyBurnDays = remainingWorkdays > 0 ? round2(openDays / remainingWorkdays) : null;
  const requiredDailyBurnCount = remainingWorkdays > 0 ? round2(openCount / remainingWorkdays) : null;

  const benchmarkCapacityDays = round2(
    computeCapacityForPeriod(period, range, iteration, resolver.defaultWeeklyDays, resolver.lookupCompany),
  );

  const members: AnalyticsMemberRow[] = [];

  for (const member of membersRes.rows) {
    const acc = byAssignee.get(member.userId) ?? emptyAccum();
    if ((!member.active || !member.assignable) && acc.total === 0) continue;

    const assignedDays = round2(acc.assignedDaysRaw);
    const mCompletedDays = round2(acc.completedDaysRaw);
    const mStartedDays = round2(acc.startedDaysRaw);
    const mUnstartedDays = round2(acc.unstartedDaysRaw);
    const mOpenDays = round2(assignedDays - mCompletedDays);

    let capacityDays: number | null = null;
    let loadRate: number | null = null;
    let status: LoadStatus | null = null;

    if (member.active && member.assignable) {
      const rawCap = computeCapacityForPeriod(
        period,
        range,
        iteration,
        resolver.defaultWeeklyDays,
        resolver.lookupForMember(member.userId),
      );
      capacityDays = round2(rawCap);
      const classified = classifyLoadStatus(assignedDays, capacityDays);
      loadRate = classified.loadRate;
      status = classified.status;
    }

    members.push({
      assigneeId: member.userId,
      displayName: member.displayName,
      active: member.active,
      total: acc.total,
      completed: acc.completed,
      open: acc.total - acc.completed,
      started: acc.started,
      unstarted: acc.unstarted,
      overdue: acc.overdue,
      rate: acc.total > 0 ? acc.completed / acc.total : null,
      assignedDays,
      completedDays: mCompletedDays,
      startedDays: mStartedDays,
      unstartedDays: mUnstartedDays,
      openDays: mOpenDays,
      capacityDays,
      loadRate,
      status,
    });
  }

  const unassignedAcc = byAssignee.get(null);
  if (unassignedAcc && unassignedAcc.total > 0) {
    const assignedDays = round2(unassignedAcc.assignedDaysRaw);
    const mCompletedDays = round2(unassignedAcc.completedDaysRaw);
    members.push({
      assigneeId: null,
      displayName: '未分配',
      active: true,
      total: unassignedAcc.total,
      completed: unassignedAcc.completed,
      open: unassignedAcc.total - unassignedAcc.completed,
      started: unassignedAcc.started,
      unstarted: unassignedAcc.unstarted,
      overdue: unassignedAcc.overdue,
      rate: unassignedAcc.total > 0 ? unassignedAcc.completed / unassignedAcc.total : null,
      assignedDays,
      completedDays: mCompletedDays,
      startedDays: round2(unassignedAcc.startedDaysRaw),
      unstartedDays: round2(unassignedAcc.unstartedDaysRaw),
      openDays: round2(assignedDays - mCompletedDays),
      capacityDays: null,
      loadRate: null,
      status: null,
    });
  }

  const statusBreakdown: StatusBreakdownSlice[] = [
    {
      key: 'completed',
      label: '已完成',
      count: statusBuckets.completed.count,
      days: round2(statusBuckets.completed.daysRaw),
    },
    {
      key: 'started',
      label: '进行中',
      count: statusBuckets.started.count,
      days: round2(statusBuckets.started.daysRaw),
    },
    {
      key: 'unstarted',
      label: '未开始',
      count: statusBuckets.unstarted.count,
      days: round2(statusBuckets.unstarted.daysRaw),
    },
    {
      key: 'overdue',
      label: '已逾期',
      count: statusBuckets.overdue.count,
      days: round2(statusBuckets.overdue.daysRaw),
    },
  ];

  const typeBreakdownSlices: TypeBreakdownSlice[] = breakdownKeys.map((key) => {
    const bucket = breakdownBuckets.get(key)!;
    const label = breakdownMode === 'type' ? TYPE_LABELS[key as ItemType] : PRIORITY_LABELS[key as Priority];
    return {
      key,
      label,
      count: bucket.count,
      days: round2(bucket.daysRaw),
    };
  });

  return {
    projectId,
    iteration,
    period,
    type,
    effectiveUnit,
    autoFallbackToCount,
    tz,
    today,
    range,
    benchmarkCapacityDays,
    remainingWorkdays,
    requiredDailyBurnDays,
    requiredDailyBurnCount,
    kpis: {
      plannedDays,
      completedDays,
      openDays,
      overdueDays,
      totalCount,
      completedCount,
      openCount,
      overdueCount,
      completionRateDays: plannedDays > 0 ? completedDays / plannedDays : null,
      completionRateCount: totalCount > 0 ? completedCount / totalCount : null,
      deliveredDays: delivered.deliveredDays,
      deliveredCount: delivered.deliveredCount,
      previousDeliveredDays,
      previousDeliveredCount,
    },
    alerts: {
      unestimatedCount,
      unscheduledCount,
      unscheduledDays: round2(unscheduledDaysRaw),
    },
    statusBreakdown,
    typeBreakdown: {
      mode: breakdownMode,
      slices: typeBreakdownSlices,
    },
    burndown,
    dailyTrend: delivered.daily,
    members,
  };
}

export async function listAnalyticsDrilldownItems(
  actor: Actor,
  projectId: Id,
  iterationId: Id,
  raw: {
    period?: AnalyticsPeriod;
    month?: string;
    week?: string;
    type?: TypeFilter;
    assigneeId?: Id | null;
    filter?: DrilldownFilter;
    tz?: string;
    now?: Date;
    cursor?: string;
  },
): Promise<Page<AnalyticsDrilldownItem>> {
  const input = parse(drilldownInputSchema, {
    period: raw.period,
    month: raw.month,
    week: raw.week,
    type: raw.type,
    assigneeId: raw.assigneeId,
    filter: raw.filter,
    tz: raw.tz,
    cursor: raw.cursor,
  });

  const period: AnalyticsPeriod = input.period ?? 'iteration';
  const type: TypeFilter = input.type ?? 'task';
  const filter: DrilldownFilter = input.filter ?? 'all';
  const tz = resolveTimezone(input.tz);
  const today = todayInTimezone(tz, raw.now ?? new Date());

  const { iteration, items } = await loadIterationAndItems(actor, projectId, iterationId, type);
  const range = resolvePeriodRange(period, iteration, today, input.month, input.week);

  const assigneeScopeKey =
    input.assigneeId === undefined ? 'any' : input.assigneeId === null ? 'unassigned' : input.assigneeId;
  const context = digestScope(
    'analytics-drilldown',
    projectId,
    iterationId,
    period,
    range.startDate,
    range.endDate,
    type,
    assigneeScopeKey,
    filter,
  );
  const previous = parseCursor(input.cursor, context, drilldownAnchor);

  const { evaluated } = evaluateIterationItems(items, period, range, today);

  const matched: AnalyticsDrilldownItem[] = [];
  for (const entry of evaluated) {
    if (input.assigneeId !== undefined && entry.item.assigneeId !== input.assigneeId) {
      continue;
    }

    let passes = false;
    switch (filter) {
      case 'all':
        passes = entry.included;
        break;
      case 'completed':
        passes = entry.included && entry.item.statusCategory === 'completed';
        break;
      case 'open':
        passes = entry.included && entry.item.statusCategory !== 'completed';
        break;
      case 'overdue':
        passes = entry.included && entry.isOverdue;
        break;
      case 'unscheduled':
        passes = !entry.suppressedByChildren && entry.isUnscheduled;
        break;
      case 'unestimated':
        passes = entry.isUnestimated;
        break;
    }

    if (!passes) continue;

    if (
      previous &&
      (entry.item.number < previous.number || (entry.item.number === previous.number && entry.item.id <= previous.id))
    ) {
      continue;
    }

    matched.push({
      ...entry.item,
      allocatedDays: round2(entry.allocatedDays),
      suppressedByChildren: entry.suppressedByChildren,
      childCount: entry.childCount,
      isOverdue: entry.isOverdue,
    });
  }

  const pageItems = matched.slice(0, reportingPageSize);
  const last = pageItems.at(-1);
  return {
    items: pageItems,
    nextCursor:
      last && matched.length > reportingPageSize ? makeCursor(context, { number: last.number, id: last.id }) : null,
  };
}
