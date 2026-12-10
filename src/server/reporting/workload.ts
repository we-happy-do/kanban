import { z } from 'zod';
import {
  DomainError,
  idSchema,
  itemTypeSchema,
  parse,
  typeFilterSchema,
  type Actor,
  type Id,
  type ItemType,
  type StatusCategory,
  type StatusColor,
  type TypeFilter,
} from '@/shared/contracts';
import { db } from '../db';
import { LOCAL_ADMIN_LOGIN, listVisibleProjects, type ProjectRef } from '../projects/access';
import { getMonthCapacitySnapshot, loadCapacityResolver, type MonthCapacitySnapshot } from './capacity';
import {
  classifyLoadStatus,
  computeMonthWeeks,
  computeWeekCellCapacity,
  computeWeekPeriodCapacity,
  type LoadStatus,
  type MonthWeekBucket,
} from './capacity-math';
import { computeSuppressedParentIds, countWeekdays, interpolateEstimateDays, round2 } from './interpolation';
import { isoWeekBounds, monthBounds, previousMonth, previousWeek, resolveTimezone, todayInTimezone } from './timezone';

export type WorkloadPeriod = 'month' | 'week';
export type WorkloadStatusScope = 'active' | 'open';

export type WorkloadWeekCell = {
  weekIndex: number;
  label: string;
  clippedStart: string;
  clippedEnd: string;
  workdaysInMonth: number;
  assignedDays: number;
  capacityDays: number | null;
  loadRate: number | null;
  status: LoadStatus | null;
};

export type WorkloadMemberRow = {
  assigneeId: Id | null;
  displayName: string;
  active: boolean;
  assignedDays: number;
  capacityDays: number | null;
  capacityNote: string;
  hasPersonalOverride: boolean;
  loadRate: number | null;
  status: LoadStatus | null;
  byProject: Record<Id, number>;
  weeks: WorkloadWeekCell[];
  itemCount: number;
};

export type TeamWorkloadResult = {
  period: WorkloadPeriod;
  month: string;
  weekStart: string;
  range: { startDate: string; endDate: string };
  timezone: string;
  visibleProjects: ProjectRef[];
  selectedProjectIds: Id[];
  type: TypeFilter;
  statusScope: WorkloadStatusScope;
  onlyOverloaded: boolean;
  companyStandardDays: number;
  kpis: {
    totalAvailableDays: number;
    activeMemberCount: number;
    overriddenMemberCount: number;
    totalScheduledDays: number;
    unassignedDays: number;
    previousScheduledDays: number;
    teamLoadRate: number | null;
    overloadedCount: number;
  };
  alerts: {
    unscheduledCount: number;
    unscheduledDays: number;
    unestimatedCount: number;
  };
  weekColumns: MonthWeekBucket[];
  members: WorkloadMemberRow[];
  projectBreakdown: { projectId: Id; code: string; name: string; days: number; share: number }[];
  typeBreakdown: { type: ItemType; days: number; share: number; previousShare: number | null }[];
  capacitySnapshot: MonthCapacitySnapshot & { canEditWorkspace: boolean; editableMemberIds: Id[] };
};

export type WorkloadDrilldownItem = {
  id: Id;
  projectId: Id;
  projectCode: string;
  projectName: string;
  number: number;
  title: string;
  type: ItemType;
  statusName: string;
  statusCategory: StatusCategory;
  statusColor: StatusColor | null;
  assigneeId: Id | null;
  assigneeName: string | null;
  startDate: string | null;
  dueDate: string | null;
  totalEstimateDays: number | null;
  periodDays: number;
  suppressedByChildren: boolean;
  childCount: number;
};

const periodSchema = z.enum(['month', 'week']);
const statusScopeSchema = z.enum(['active', 'open']);
const alertSchema = z.enum(['unscheduled', 'unestimated']);

const teamWorkloadInputSchema = z.object({
  period: periodSchema.optional(),
  month: z.string().optional(),
  week: z.string().optional(),
  projectIds: z.array(idSchema).optional(),
  type: typeFilterSchema.optional(),
  statusScope: statusScopeSchema.optional(),
  onlyOverloaded: z.boolean().optional(),
  tz: z.string().optional(),
});

const drilldownInputSchema = z.object({
  period: periodSchema.optional(),
  month: z.string().optional(),
  week: z.string().optional(),
  projectIds: z.array(idSchema).optional(),
  type: typeFilterSchema.optional(),
  statusScope: statusScopeSchema.optional(),
  member: z.union([z.literal('unassigned'), idSchema]).optional(),
  weekIndex: z.number().int().min(1).max(6).optional(),
  projectId: idSchema.optional(),
  alert: alertSchema.optional(),
  tz: z.string().optional(),
});

type RawWorkloadItemRow = {
  id: Id;
  projectId: Id;
  projectCode: string;
  projectName: string;
  number: number;
  title: string;
  type: ItemType;
  parentId: Id | null;
  assigneeId: Id | null;
  assigneeName: string | null;
  statusName: string;
  statusCategory: StatusCategory;
  statusColor: StatusColor | null;
  startDate: string | null;
  dueDate: string | null;
  estimateDays: string | number | null;
  iterationId: Id | null;
  iterationStartsOn: string | null;
  iterationEndsOn: string | null;
};

type WorkloadItem = Omit<RawWorkloadItemRow, 'estimateDays'> & {
  estimateDays: number | null;
};

type ScopeMemberRow = {
  userId: Id;
  displayName: string;
  active: boolean;
};

type ResolvedPeriod = {
  month: string;
  weekStart: string;
  range: { startDate: string; endDate: string };
  prevRange: { startDate: string; endDate: string };
  weekColumns: MonthWeekBucket[];
  coveredMonths: string[];
};

const UNASSIGNED_KEY = '__unassigned__';

function effectiveEstimate(estimateDays: number | null): number {
  return estimateDays !== null && Number.isFinite(estimateDays) && estimateDays > 0 ? estimateDays : 0;
}

function resolveWorkloadPeriod(
  period: WorkloadPeriod,
  today: string,
  requestedMonth?: string,
  requestedWeek?: string,
): ResolvedPeriod {
  if (period === 'month') {
    const month = requestedMonth?.trim() || today.slice(0, 7);
    const { monthStart, monthEnd } = monthBounds(month);
    const weekStart =
      today.slice(0, 7) === month ? isoWeekBounds(today).weekStart : isoWeekBounds(monthStart).weekStart;
    const prev = previousMonth(month);
    return {
      month,
      weekStart,
      range: { startDate: monthStart, endDate: monthEnd },
      prevRange: { startDate: prev.monthStart, endDate: prev.monthEnd },
      weekColumns: computeMonthWeeks(month),
      coveredMonths: [month],
    };
  }

  const anchor = requestedWeek?.trim() || today;
  const { weekStart, weekEnd } = isoWeekBounds(anchor);
  const month = weekStart.slice(0, 7);
  const endMonth = weekEnd.slice(0, 7);
  const prev = previousWeek(weekStart);
  return {
    month,
    weekStart,
    range: { startDate: weekStart, endDate: weekEnd },
    prevRange: { startDate: prev.weekStart, endDate: prev.weekEnd },
    weekColumns: [],
    coveredMonths: month === endMonth ? [month] : [month, endMonth],
  };
}

async function loadActiveScopeItems(projectIds: readonly Id[], type: TypeFilter): Promise<WorkloadItem[]> {
  if (projectIds.length === 0) return [];
  const { rows } = await db.query<RawWorkloadItemRow>(
    `select
       w.id,
       w.project_id as "projectId",
       p.code as "projectCode",
       p.name as "projectName",
       w.number,
       w.title,
       w.type,
       w.parent_id as "parentId",
       w.assignee_id as "assigneeId",
       a.display_name as "assigneeName",
       s.name as "statusName",
       s.category as "statusCategory",
       s.color as "statusColor",
       w.start_date::text as "startDate",
       w.due_date::text as "dueDate",
       w.estimate_days as "estimateDays",
       w.iteration_id as "iterationId",
       i.starts_on::text as "iterationStartsOn",
       i.ends_on::text as "iterationEndsOn"
     from work_items w
     join projects p on p.id = w.project_id
     join statuses s on s.id = w.status_id
     left join accounts a on a.id = w.assignee_id
     left join iterations i on i.id = w.iteration_id
     where w.project_id = any($1::uuid[])
       and w.archived_at is null
       and (
         (w.iteration_id is not null and i.archived_at is null)
         or (w.iteration_id is null and (w.start_date is not null or w.due_date is not null))
       )
       and ($2::text = 'all' or w.type = $2)
     order by p.code, w.number, w.id`,
    [projectIds, type],
  );
  return rows.map((row) => ({
    ...row,
    estimateDays: row.estimateDays === null ? null : Number(row.estimateDays),
  }));
}

async function loadScopeMembers(projectIds: readonly Id[]): Promise<ScopeMemberRow[]> {
  if (projectIds.length === 0) return [];
  const { rows } = await db.query<ScopeMemberRow>(
    `select
       a.id as "userId",
       a.display_name as "displayName",
       bool_or(pm.exited_at is null and a.disabled_at is null) as active
     from project_members pm
     join accounts a on a.id = pm.user_id
     where pm.project_id = any($1::uuid[]) and a.login <> $2
     group by a.id, a.display_name
     order by a.display_name, a.id`,
    [projectIds, LOCAL_ADMIN_LOGIN],
  );
  return rows;
}

function isUnscheduledAlertItem(
  item: WorkloadItem,
  suppressedParentIds: ReadonlySet<Id>,
  range: { startDate: string; endDate: string },
): boolean {
  if (suppressedParentIds.has(item.id)) return false;
  if (item.startDate !== null || item.dueDate !== null) return false;
  if (item.iterationId === null || item.iterationStartsOn === null || item.iterationEndsOn === null) {
    return false;
  }
  return item.iterationStartsOn <= range.endDate && item.iterationEndsOn >= range.startDate;
}

function reconcileWeekAssignedDays(rawWeekDays: readonly number[], rawMonthTotal: number): number[] {
  if (rawWeekDays.length === 0) return [];
  const rawWeekSum = rawWeekDays.reduce((acc, v) => acc + v, 0);
  if (Math.abs(rawMonthTotal - rawWeekSum) >= 1e-6) {
    return rawWeekDays.map(round2);
  }

  const targetCents = Math.round(rawMonthTotal * 100);
  const cents = rawWeekDays.map((v) => Math.round(v * 100));
  let diff = targetCents - cents.reduce((acc, v) => acc + v, 0);

  while (diff !== 0) {
    let bestIdx = -1;
    let bestScore = -Infinity;

    for (let i = 0; i < rawWeekDays.length; i += 1) {
      const exactCents = rawWeekDays[i] * 100;
      if (diff > 0) {
        if (rawWeekDays[i] <= 0) continue;
        const score = exactCents - cents[i];
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      } else {
        if (cents[i] <= 0) continue;
        const score = cents[i] - exactCents;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
    }

    if (bestIdx === -1) break;
    cents[bestIdx] += diff > 0 ? 1 : -1;
    diff += diff > 0 ? -1 : 1;
  }

  return cents.map((c) => (c === 0 ? 0 : c / 100));
}

function memberSortGroup(row: WorkloadMemberRow): number {
  if (row.active) return 0;
  if (row.assigneeId !== null) return 1;
  return 2;
}

function compareMemberRows(a: WorkloadMemberRow, b: WorkloadMemberRow): number {
  const groupDiff = memberSortGroup(a) - memberSortGroup(b);
  if (groupDiff !== 0) return groupDiff;

  if (a.active && b.active) {
    const aOver = a.status === 'overloaded' ? 1 : 0;
    const bOver = b.status === 'overloaded' ? 1 : 0;
    if (aOver !== bOver) return bOver - aOver;

    if (aOver === 1) {
      // Zero-capacity overloaded (loadRate === null) ranks above finite loadRate
      const aInf = a.loadRate === null ? 1 : 0;
      const bInf = b.loadRate === null ? 1 : 0;
      if (aInf !== bInf) return bInf - aInf;
    }

    const rateDiff = (b.loadRate ?? -1) - (a.loadRate ?? -1);
    if (Math.abs(rateDiff) > 1e-9) return rateDiff;
  }

  const daysDiff = b.assignedDays - a.assignedDays;
  if (Math.abs(daysDiff) > 1e-9) return daysDiff;

  const nameDiff = a.displayName.localeCompare(b.displayName, 'zh-CN');
  if (nameDiff !== 0) return nameDiff;

  return (a.assigneeId ?? '').localeCompare(b.assigneeId ?? '');
}

function selectVisibleProjectIds(visibleProjects: readonly ProjectRef[], requested?: readonly Id[]): Id[] {
  if (!requested || requested.length === 0) {
    return visibleProjects.map((p) => p.id);
  }
  const visibleSet = new Set(visibleProjects.map((p) => p.id));
  const seen = new Set<Id>();
  const selected: Id[] = [];
  for (const id of requested) {
    if (visibleSet.has(id) && !seen.has(id)) {
      seen.add(id);
      selected.push(id);
    }
  }
  return selected;
}

type MemberAccum = {
  assignedDaysRaw: number;
  byProjectRaw: Map<Id, number>;
  weekDaysRaw: number[];
  itemCount: number;
};

function createMemberAccum(weekCount: number): MemberAccum {
  return {
    assignedDaysRaw: 0,
    byProjectRaw: new Map<Id, number>(),
    weekDaysRaw: Array.from({ length: weekCount }, () => 0),
    itemCount: 0,
  };
}

export async function getTeamWorkload(
  actor: Actor,
  raw?: {
    period?: WorkloadPeriod;
    month?: string;
    week?: string;
    projectIds?: Id[];
    type?: TypeFilter;
    statusScope?: WorkloadStatusScope;
    onlyOverloaded?: boolean;
    tz?: string;
    now?: Date;
  },
): Promise<TeamWorkloadResult> {
  if (actor.kind !== 'user') {
    throw new DomainError('forbidden');
  }

  const input = parse(teamWorkloadInputSchema, {
    period: raw?.period,
    month: raw?.month,
    week: raw?.week,
    projectIds: raw?.projectIds,
    type: raw?.type,
    statusScope: raw?.statusScope,
    onlyOverloaded: raw?.onlyOverloaded,
    tz: raw?.tz,
  });

  const period: WorkloadPeriod = input.period ?? 'month';
  const type: TypeFilter = input.type ?? 'all';
  const statusScope: WorkloadStatusScope = input.statusScope ?? 'active';
  const onlyOverloaded = input.onlyOverloaded ?? false;
  const timezone = resolveTimezone(input.tz);
  const today = todayInTimezone(timezone, raw?.now ?? new Date());
  const resolved = resolveWorkloadPeriod(period, today, input.month, input.week);

  const visibleProjects = await listVisibleProjects(actor);
  const selectedProjectIds = selectVisibleProjectIds(visibleProjects, input.projectIds);
  const projectById = new Map(visibleProjects.map((p) => [p.id, p]));

  if (selectedProjectIds.length === 0) {
    const [resolver, capacitySnapshot] = await Promise.all([
      loadCapacityResolver(resolved.coveredMonths, []),
      getMonthCapacitySnapshot(actor, resolved.month, []),
    ]);
    const companyStandardDays =
      period === 'month'
        ? round2(resolver.lookupCompany(resolved.month).effectiveDays)
        : round2(
            computeWeekPeriodCapacity(
              resolved.range.startDate,
              resolved.range.endDate,
              resolver.defaultWeeklyDays,
              resolver.lookupCompany,
            ),
          );

    return {
      period,
      month: resolved.month,
      weekStart: resolved.weekStart,
      range: resolved.range,
      timezone,
      visibleProjects,
      selectedProjectIds: [],
      type,
      statusScope,
      onlyOverloaded,
      companyStandardDays,
      kpis: {
        totalAvailableDays: 0,
        activeMemberCount: 0,
        overriddenMemberCount: 0,
        totalScheduledDays: 0,
        unassignedDays: 0,
        previousScheduledDays: 0,
        teamLoadRate: null,
        overloadedCount: 0,
      },
      alerts: {
        unscheduledCount: 0,
        unscheduledDays: 0,
        unestimatedCount: 0,
      },
      weekColumns: resolved.weekColumns,
      members: [],
      projectBreakdown: [],
      typeBreakdown: itemTypeSchema.options.map((t) => ({
        type: t,
        days: 0,
        share: 0,
        previousShare: null,
      })),
      capacitySnapshot,
    };
  }

  const [allActiveScopeItems, scopeMembers] = await Promise.all([
    loadActiveScopeItems(selectedProjectIds, type),
    loadScopeMembers(selectedProjectIds),
  ]);

  const activeMemberIds = scopeMembers.filter((m) => m.active).map((m) => m.userId);
  const [resolver, capacitySnapshot] = await Promise.all([
    loadCapacityResolver(resolved.coveredMonths, activeMemberIds),
    getMonthCapacitySnapshot(actor, resolved.month, activeMemberIds),
  ]);

  // Compute parent/child suppression ONCE on full active scope BEFORE any slicing
  const suppressedParentIds = computeSuppressedParentIds(allActiveScopeItems);
  const scopedItems =
    statusScope === 'open'
      ? allActiveScopeItems.filter((item) => item.statusCategory !== 'completed')
      : allActiveScopeItems;

  const memberAccums = new Map<string, MemberAccum>();
  const getOrCreateAccum = (key: string): MemberAccum => {
    let acc = memberAccums.get(key);
    if (!acc) {
      acc = createMemberAccum(resolved.weekColumns.length);
      memberAccums.set(key, acc);
    }
    return acc;
  };

  const projectDaysRaw = new Map<Id, number>();
  const typeDaysRaw: Record<ItemType, number> = { requirement: 0, task: 0, defect: 0 };
  const prevTypeDaysRaw: Record<ItemType, number> = { requirement: 0, task: 0, defect: 0 };

  let totalScheduledDaysRaw = 0;
  let unassignedDaysRaw = 0;
  let previousScheduledDaysRaw = 0;

  let unscheduledCount = 0;
  let unscheduledDaysRaw = 0;
  let unestimatedCount = 0;

  // Fallback display names for assignees not present in project_members
  const fallbackDisplayNames = new Map<Id, string>();

  for (const item of scopedItems) {
    const isSuppressed = suppressedParentIds.has(item.id);
    if (item.assigneeId && item.assigneeName) {
      fallbackDisplayNames.set(item.assigneeId, item.assigneeName);
    }

    // Alerts
    if (isUnscheduledAlertItem(item, suppressedParentIds, resolved.range)) {
      unscheduledCount += 1;
      unscheduledDaysRaw += effectiveEstimate(item.estimateDays);
    }

    // Current period allocation
    const currentAlloc = interpolateEstimateDays(item, resolved.range.startDate, resolved.range.endDate);
    if (currentAlloc.overlaps) {
      if (!isSuppressed && item.estimateDays === null) {
        unestimatedCount += 1;
      }

      const key = item.assigneeId ?? UNASSIGNED_KEY;
      const acc = getOrCreateAccum(key);
      acc.itemCount += 1;

      if (!isSuppressed) {
        const days = currentAlloc.days;
        acc.assignedDaysRaw += days;
        acc.byProjectRaw.set(item.projectId, (acc.byProjectRaw.get(item.projectId) ?? 0) + days);

        projectDaysRaw.set(item.projectId, (projectDaysRaw.get(item.projectId) ?? 0) + days);
        typeDaysRaw[item.type] += days;
        totalScheduledDaysRaw += days;
        if (item.assigneeId === null) {
          unassignedDaysRaw += days;
        }

        if (resolved.weekColumns.length > 0 && days > 0) {
          for (let i = 0; i < resolved.weekColumns.length; i += 1) {
            const bucket = resolved.weekColumns[i];
            const weekAlloc = interpolateEstimateDays(item, bucket.clippedStart, bucket.clippedEnd);
            if (weekAlloc.overlaps && weekAlloc.days > 0) {
              acc.weekDaysRaw[i] += weekAlloc.days;
            }
          }
        }
      }
    }

    // Previous period allocation (same suppressedParentIds)
    if (!isSuppressed) {
      const prevAlloc = interpolateEstimateDays(item, resolved.prevRange.startDate, resolved.prevRange.endDate);
      if (prevAlloc.overlaps && prevAlloc.days > 0) {
        previousScheduledDaysRaw += prevAlloc.days;
        prevTypeDaysRaw[item.type] += prevAlloc.days;
      }
    }
  }

  const companyStandardDays =
    period === 'month'
      ? round2(resolver.lookupCompany(resolved.month).effectiveDays)
      : round2(
          computeWeekPeriodCapacity(
            resolved.range.startDate,
            resolved.range.endDate,
            resolver.defaultWeeklyDays,
            resolver.lookupCompany,
          ),
        );

  const monthTotalWorkdays = period === 'month' ? countWeekdays(resolved.range.startDate, resolved.range.endDate) : 0;

  const memberById = new Map(scopeMembers.map((m) => [m.userId, m]));
  const allMembers: WorkloadMemberRow[] = [];

  let totalAvailableDaysRaw = 0;
  let activeMemberCount = 0;
  let overriddenMemberCount = 0;
  let overloadedCount = 0;

  const buildMemberRow = (
    assigneeId: Id | null,
    displayName: string,
    active: boolean,
    acc: MemberAccum,
  ): WorkloadMemberRow => {
    const assignedDays = round2(acc.assignedDaysRaw);
    const byProject: Record<Id, number> = {};
    for (const [projId, rawDays] of acc.byProjectRaw.entries()) {
      const rounded = round2(rawDays);
      if (rounded > 0) {
        byProject[projId] = rounded;
      }
    }

    const reconciledWeekDays = reconcileWeekAssignedDays(acc.weekDaysRaw, acc.assignedDaysRaw);

    let capacityDays: number | null = null;
    let loadRate: number | null = null;
    let status: LoadStatus | null = null;
    let capacityNote = '';
    let hasPersonalOverride = false;
    let memberMonthRawCap: number | null = null;

    if (active && assigneeId !== null) {
      activeMemberCount += 1;
      const override = capacitySnapshot.memberOverrides[assigneeId];
      hasPersonalOverride = Boolean(override);
      if (hasPersonalOverride) {
        overriddenMemberCount += 1;
      }
      capacityNote = override?.note ?? '';

      const memberLookup = resolver.lookupForMember(assigneeId);
      const rawPeriodCap =
        period === 'month'
          ? memberLookup(resolved.month).effectiveDays
          : computeWeekPeriodCapacity(
              resolved.range.startDate,
              resolved.range.endDate,
              resolver.defaultWeeklyDays,
              memberLookup,
            );

      memberMonthRawCap = period === 'month' ? rawPeriodCap : null;
      totalAvailableDaysRaw += rawPeriodCap;
      capacityDays = round2(rawPeriodCap);
      const classified = classifyLoadStatus(assignedDays, capacityDays);
      loadRate = classified.loadRate;
      status = classified.status;
      if (status === 'overloaded') {
        overloadedCount += 1;
      }
    }

    const weeks: WorkloadWeekCell[] = resolved.weekColumns.map((bucket, idx) => {
      const cellAssigned = reconciledWeekDays[idx] ?? 0;
      if (!active || memberMonthRawCap === null) {
        return {
          weekIndex: bucket.index,
          label: bucket.label,
          clippedStart: bucket.clippedStart,
          clippedEnd: bucket.clippedEnd,
          workdaysInMonth: bucket.workdaysInMonth,
          assignedDays: cellAssigned,
          capacityDays: null,
          loadRate: null,
          status: null,
        };
      }
      const cellCap = round2(computeWeekCellCapacity(memberMonthRawCap, monthTotalWorkdays, bucket.workdaysInMonth));
      const cellClass = classifyLoadStatus(cellAssigned, cellCap);
      return {
        weekIndex: bucket.index,
        label: bucket.label,
        clippedStart: bucket.clippedStart,
        clippedEnd: bucket.clippedEnd,
        workdaysInMonth: bucket.workdaysInMonth,
        assignedDays: cellAssigned,
        capacityDays: cellCap,
        loadRate: cellClass.loadRate,
        status: cellClass.status,
      };
    });

    return {
      assigneeId,
      displayName,
      active,
      assignedDays,
      capacityDays,
      capacityNote,
      hasPersonalOverride,
      loadRate,
      status,
      byProject,
      weeks,
      itemCount: acc.itemCount,
    };
  };

  // 1. All scope members (active always included; exited only if they have overlapping items)
  for (const member of scopeMembers) {
    const acc = memberAccums.get(member.userId) ?? createMemberAccum(resolved.weekColumns.length);
    if (!member.active && acc.itemCount === 0) continue;
    allMembers.push(buildMemberRow(member.userId, member.displayName, member.active, acc));
  }

  // 2. Any assignee with overlapping items who is not in project_members
  for (const [key, acc] of memberAccums.entries()) {
    if (key === UNASSIGNED_KEY) continue;
    if (memberById.has(key)) continue;
    if (acc.itemCount === 0) continue;
    allMembers.push(buildMemberRow(key, fallbackDisplayNames.get(key) ?? '历史成员', false, acc));
  }

  // 3. Unassigned row if any unassigned overlapping items exist
  const unassignedAcc = memberAccums.get(UNASSIGNED_KEY);
  if (unassignedAcc && unassignedAcc.itemCount > 0) {
    allMembers.push(buildMemberRow(null, '未分配', false, unassignedAcc));
  }

  allMembers.sort(compareMemberRows);
  const members = onlyOverloaded ? allMembers.filter((m) => m.active && m.status === 'overloaded') : allMembers;

  const totalAvailableDays = round2(totalAvailableDaysRaw);
  const totalScheduledDays = round2(totalScheduledDaysRaw);
  const unassignedDays = round2(unassignedDaysRaw);
  const previousScheduledDays = round2(previousScheduledDaysRaw);
  const teamLoadRate = totalAvailableDays > 0 ? totalScheduledDays / totalAvailableDays : null;

  const projectBreakdown = selectedProjectIds
    .map((projId) => {
      const ref = projectById.get(projId)!;
      const rawDays = projectDaysRaw.get(projId) ?? 0;
      const days = round2(rawDays);
      const share = totalScheduledDaysRaw > 0 ? rawDays / totalScheduledDaysRaw : 0;
      return { projectId: projId, code: ref.code, name: ref.name, days, share };
    })
    .filter((p) => p.days > 0)
    .sort((a, b) => b.days - a.days || a.code.localeCompare(b.code));

  const typeBreakdown = itemTypeSchema.options.map((t) => {
    const rawDays = typeDaysRaw[t];
    const days = round2(rawDays);
    const share = totalScheduledDaysRaw > 0 ? rawDays / totalScheduledDaysRaw : 0;
    const previousShare = previousScheduledDaysRaw > 0 ? prevTypeDaysRaw[t] / previousScheduledDaysRaw : null;
    return { type: t, days, share, previousShare };
  });

  return {
    period,
    month: resolved.month,
    weekStart: resolved.weekStart,
    range: resolved.range,
    timezone,
    visibleProjects,
    selectedProjectIds,
    type,
    statusScope,
    onlyOverloaded,
    companyStandardDays,
    kpis: {
      totalAvailableDays,
      activeMemberCount,
      overriddenMemberCount,
      totalScheduledDays,
      unassignedDays,
      previousScheduledDays,
      teamLoadRate,
      overloadedCount,
    },
    alerts: {
      unscheduledCount,
      unscheduledDays: round2(unscheduledDaysRaw),
      unestimatedCount,
    },
    weekColumns: resolved.weekColumns,
    members,
    projectBreakdown,
    typeBreakdown,
    capacitySnapshot,
  };
}

export async function listWorkloadDrilldownItems(
  actor: Actor,
  raw: {
    period?: WorkloadPeriod;
    month?: string;
    week?: string;
    projectIds?: Id[];
    type?: TypeFilter;
    statusScope?: WorkloadStatusScope;
    member?: Id | 'unassigned';
    weekIndex?: number;
    projectId?: Id;
    alert?: 'unscheduled' | 'unestimated';
    tz?: string;
    now?: Date;
  },
): Promise<WorkloadDrilldownItem[]> {
  if (actor.kind !== 'user') {
    throw new DomainError('forbidden');
  }

  const input = parse(drilldownInputSchema, {
    period: raw.period,
    month: raw.month,
    week: raw.week,
    projectIds: raw.projectIds,
    type: raw.type,
    statusScope: raw.statusScope,
    member: raw.member,
    weekIndex: raw.weekIndex,
    projectId: raw.projectId,
    alert: raw.alert,
    tz: raw.tz,
  });

  const period: WorkloadPeriod = input.period ?? 'month';
  const type: TypeFilter = input.type ?? 'all';
  const statusScope: WorkloadStatusScope = input.statusScope ?? 'active';
  const timezone = resolveTimezone(input.tz);
  const today = todayInTimezone(timezone, raw.now ?? new Date());
  const resolved = resolveWorkloadPeriod(period, today, input.month, input.week);

  const visibleProjects = await listVisibleProjects(actor);
  const selectedProjectIds = selectVisibleProjectIds(visibleProjects, input.projectIds);
  if (selectedProjectIds.length === 0) return [];

  if (input.projectId !== undefined && !selectedProjectIds.includes(input.projectId)) {
    return [];
  }

  let windowStart = resolved.range.startDate;
  let windowEnd = resolved.range.endDate;
  if (input.weekIndex !== undefined && period === 'month') {
    const bucket = resolved.weekColumns.find((w) => w.index === input.weekIndex);
    if (!bucket) return [];
    windowStart = bucket.clippedStart;
    windowEnd = bucket.clippedEnd;
  }

  const allActiveScopeItems = await loadActiveScopeItems(selectedProjectIds, type);

  // Compute parent/child suppression & child counts ONCE on full active scope
  const suppressedParentIds = computeSuppressedParentIds(allActiveScopeItems);
  const childCountByParent = new Map<Id, number>();
  for (const item of allActiveScopeItems) {
    if (item.parentId !== null) {
      childCountByParent.set(item.parentId, (childCountByParent.get(item.parentId) ?? 0) + 1);
    }
  }

  const scopedItems =
    statusScope === 'open'
      ? allActiveScopeItems.filter((item) => item.statusCategory !== 'completed')
      : allActiveScopeItems;

  const result: WorkloadDrilldownItem[] = [];

  for (const item of scopedItems) {
    if (input.projectId !== undefined && item.projectId !== input.projectId) continue;

    if (input.member === 'unassigned') {
      if (item.assigneeId !== null) continue;
    } else if (input.member !== undefined) {
      if (item.assigneeId !== input.member) continue;
    }

    const suppressed = suppressedParentIds.has(item.id);
    let periodDays = 0;

    if (input.alert === 'unscheduled') {
      if (!isUnscheduledAlertItem(item, suppressedParentIds, resolved.range)) continue;
      periodDays = 0;
    } else if (input.alert === 'unestimated') {
      if (suppressed || item.estimateDays !== null) continue;
      const alloc = interpolateEstimateDays(item, windowStart, windowEnd);
      if (!alloc.overlaps) continue;
      periodDays = 0;
    } else {
      const alloc = interpolateEstimateDays(item, windowStart, windowEnd);
      if (!alloc.overlaps) continue;
      periodDays = suppressed ? 0 : round2(alloc.days);
    }

    result.push({
      id: item.id,
      projectId: item.projectId,
      projectCode: item.projectCode,
      projectName: item.projectName,
      number: item.number,
      title: item.title,
      type: item.type,
      statusName: item.statusName,
      statusCategory: item.statusCategory,
      statusColor: item.statusColor,
      assigneeId: item.assigneeId,
      assigneeName: item.assigneeName,
      startDate: item.startDate,
      dueDate: item.dueDate,
      totalEstimateDays: item.estimateDays,
      periodDays,
      suppressedByChildren: suppressed,
      childCount: childCountByParent.get(item.id) ?? 0,
    });
  }

  result.sort((a, b) => {
    const daysDiff = b.periodDays - a.periodDays;
    if (Math.abs(daysDiff) > 1e-9) return daysDiff;
    if (a.dueDate !== b.dueDate) {
      if (a.dueDate === null) return 1;
      if (b.dueDate === null) return -1;
      return a.dueDate.localeCompare(b.dueDate);
    }
    const codeDiff = a.projectCode.localeCompare(b.projectCode);
    if (codeDiff !== 0) return codeDiff;
    if (a.number !== b.number) return a.number - b.number;
    return a.id.localeCompare(b.id);
  });

  return result;
}
