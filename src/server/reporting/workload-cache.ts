import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod';
import { idSchema, parse, type Actor, type Id, type TypeFilter } from '@/shared/contracts';
import { db } from '../db';
import { LOCAL_ADMIN_LOGIN, type ProjectRef } from '../projects/access';
import type { AnalyticsPeriod, CapacityResolver } from './analytics';
import type {
  MemberMonthCapacityOverride,
  MonthCapacityOverride,
  MonthCapacitySnapshot,
  WorkspaceCapacityDefaults,
} from './capacity';
import type { MonthCapacityLookup } from './capacity-math';
import { isoWeekBounds, monthBounds } from './timezone';

type WorkloadRequestCache = {
  visibleProjects?: Promise<ProjectRef[]>;
  activeScopeItems: Map<string, Promise<unknown>>;
};

const workloadScopeStorage = new AsyncLocalStorage<WorkloadRequestCache>();

/**
 * Deduplicates `listVisibleProjects` and `loadActiveScopeItems` between
 * `getTeamWorkload` and `listWorkloadDrilldownItems` within a single page render.
 */
export function withWorkloadScopeCache<T>(fn: () => Promise<T>): Promise<T> {
  if (workloadScopeStorage.getStore()) return fn();
  return workloadScopeStorage.run({ activeScopeItems: new Map() }, fn);
}

export function reuseVisibleProjects(load: () => Promise<ProjectRef[]>): Promise<ProjectRef[]> {
  const store = workloadScopeStorage.getStore();
  if (!store) return load();
  if (!store.visibleProjects) {
    store.visibleProjects = load().catch((err) => {
      store.visibleProjects = undefined;
      throw err;
    });
  }
  return store.visibleProjects;
}

export function reuseActiveScopeItems<T>(
  projectIds: readonly Id[],
  type: TypeFilter,
  load: () => Promise<T>,
): Promise<T> {
  const store = workloadScopeStorage.getStore();
  if (!store) return load();
  const key = `${type}:${projectIds.join(',')}`;
  const existing = store.activeScopeItems.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const pending = load().catch((err) => {
    store.activeScopeItems.delete(key);
    throw err;
  });
  store.activeScopeItems.set(key, pending);
  return pending;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthSchema = z.string().regex(MONTH_RE);

type CapacityBundleRow = {
  defaults: { defaultMonthlyCapacity: string | number; defaultWeeklyCapacity: string | number } | null;
  monthOverrides: { month: string; workingDays: string | number }[];
  memberOverrides: { userId: Id; month: string; availableDays: string | number; note: string }[];
  isWorkspaceAdmin: boolean;
  editableMemberIds: Id[];
};

/**
 * Loads both `CapacityResolver` (for all covered months) and `MonthCapacitySnapshot`
 * (for the focused month) in a single PostgreSQL round-trip, scoped to active
 * members of `projectIds` so it can run in parallel with `loadScopeMembers`.
 */
export async function loadWorkloadCapacityBundle(
  actor: Actor,
  coveredMonths: readonly string[],
  month: string,
  projectIds: readonly Id[],
): Promise<{
  resolver: CapacityResolver;
  capacitySnapshot: MonthCapacitySnapshot & { canEditWorkspace: boolean; editableMemberIds: Id[] };
}> {
  const validMonth = parse(monthSchema, month);
  const validProjectIds = [...new Set(parse(z.array(idSchema), [...projectIds]))];
  const uniqueMonths = [...new Set([...coveredMonths.filter((m) => MONTH_RE.test(m)), validMonth])];
  const actorUserId = actor.kind === 'user' ? actor.userId : null;

  const { rows } = await db.query<CapacityBundleRow>(
    `with active_members as (
       select distinct pm.user_id as id
       from project_members pm
       join accounts a on a.id = pm.user_id
       where pm.project_id = any($2::uuid[])
         and pm.exited_at is null
         and a.disabled_at is null
         and a.login <> $4
     )
     select
       (select json_build_object(
          'defaultMonthlyCapacity', w.default_monthly_capacity,
          'defaultWeeklyCapacity', w.default_weekly_capacity
        ) from workspace w where w.id = true) as defaults,
       coalesce((
         select json_agg(json_build_object('month', m.month, 'workingDays', m.working_days))
         from workspace_month_capacities m
         where m.month = any($1::text[])
       ), '[]'::json) as "monthOverrides",
       coalesce((
         select json_agg(json_build_object(
           'userId', mm.user_id,
           'month', mm.month,
           'availableDays', mm.available_days,
           'note', mm.note
         ))
         from member_month_capacities mm
         where mm.month = any($1::text[])
           and mm.user_id in (select id from active_members)
       ), '[]'::json) as "memberOverrides",
       exists (
         select 1 from accounts wa
         where $3::uuid is not null
           and wa.id = $3::uuid
           and wa.workspace_admin
           and wa.disabled_at is null
           and wa.password_hash is not null
       ) as "isWorkspaceAdmin",
       coalesce((
         select json_agg(a.id)
         from active_members a
         where $3::uuid is not null
           and (
             exists (
               select 1 from accounts wa
               where wa.id = $3::uuid and wa.workspace_admin and wa.disabled_at is null and wa.password_hash is not null
             )
             or exists (
               select 1
               from project_members pm_actor
               join accounts a_actor on a_actor.id = pm_actor.user_id
               join project_members pm_target on pm_target.project_id = pm_actor.project_id
               where pm_actor.user_id = $3::uuid
                 and pm_actor.role = 'admin'
                 and pm_actor.exited_at is null
                 and a_actor.disabled_at is null
                 and a_actor.password_hash is not null
                 and pm_target.user_id = a.id
                 and pm_target.exited_at is null
             )
           )
       ), '[]'::json) as "editableMemberIds"`,
    [uniqueMonths, validProjectIds, actorUserId, LOCAL_ADMIN_LOGIN],
  );

  const row = rows[0];
  const defaults: WorkspaceCapacityDefaults = row?.defaults
    ? {
        defaultMonthlyCapacity: Number(row.defaults.defaultMonthlyCapacity),
        defaultWeeklyCapacity: Number(row.defaults.defaultWeeklyCapacity),
      }
    : { defaultMonthlyCapacity: 21, defaultWeeklyCapacity: 5 };

  const monthOverrideMap = new Map<string, number>();
  let monthOverride: MonthCapacityOverride | null = null;
  for (const m of row?.monthOverrides ?? []) {
    const workingDays = Number(m.workingDays);
    monthOverrideMap.set(m.month, workingDays);
    if (m.month === validMonth) monthOverride = { month: m.month, workingDays };
  }

  const memberOverrideMap = new Map<Id, Map<string, number>>();
  const memberOverrides: Record<Id, MemberMonthCapacityOverride> = {};
  for (const mm of row?.memberOverrides ?? []) {
    const availableDays = Number(mm.availableDays);
    let byMonth = memberOverrideMap.get(mm.userId);
    if (!byMonth) {
      byMonth = new Map<string, number>();
      memberOverrideMap.set(mm.userId, byMonth);
    }
    byMonth.set(mm.month, availableDays);
    if (mm.month === validMonth) {
      memberOverrides[mm.userId] = { userId: mm.userId, month: mm.month, availableDays, note: mm.note };
    }
  }

  const lookupCompany: MonthCapacityLookup = (m) => {
    const companyOverride = monthOverrideMap.get(m);
    return companyOverride !== undefined
      ? { effectiveDays: companyOverride, hasOverride: true }
      : { effectiveDays: defaults.defaultMonthlyCapacity, hasOverride: false };
  };
  const lookupForMember = (userId: Id): MonthCapacityLookup => {
    const userOverrides = memberOverrideMap.get(userId);
    return (m) => {
      const override = userOverrides?.get(m);
      return override !== undefined ? { effectiveDays: override, hasOverride: true } : lookupCompany(m);
    };
  };

  return {
    resolver: {
      defaultMonthlyDays: defaults.defaultMonthlyCapacity,
      defaultWeeklyDays: defaults.defaultWeeklyCapacity,
      lookupForMember,
      lookupCompany,
    },
    capacitySnapshot: {
      defaults,
      monthOverride,
      effectiveCompanyDays: monthOverride ? monthOverride.workingDays : defaults.defaultMonthlyCapacity,
      memberOverrides,
      canEditWorkspace: Boolean(row?.isWorkspaceAdmin),
      editableMemberIds: row?.editableMemberIds ?? [],
    },
  };
}

export type IterationCapacityScope =
  | { period: 'iteration' }
  | { period: 'month'; today: string; explicitMonth?: string }
  | { period: 'week'; today: string; explicitWeekStart?: string; explicitWeekEnd?: string };

export type IterationWaveQueryPlan = {
  eventsUpperDateSql: string;
  eventsParams: unknown[];
  capacityScope: IterationCapacityScope;
};

/**
 * Computes tight SQL bounds for Wave 1 event & capacity queries in `getIterationAnalytics`.
 * Default `month`/`week` views clamp to `least(i.ends_on, $today::date)` in SQL so
 * historical iterations never scan events or capacity overrides up to the current date.
 */
export function buildIterationWaveQueryPlan(
  projectId: Id,
  iterationId: Id,
  period: AnalyticsPeriod,
  today: string,
  requestedMonth?: string,
  requestedWeek?: string,
): IterationWaveQueryPlan {
  const month = requestedMonth?.trim() || undefined;
  const week = requestedWeek?.trim() || undefined;

  if (period === 'month') {
    if (month) {
      const { monthEnd } = monthBounds(month);
      return {
        eventsUpperDateSql: 'greatest(i.ends_on, $3::date)',
        eventsParams: [projectId, iterationId, monthEnd],
        capacityScope: { period: 'month', today, explicitMonth: month },
      };
    }
    return {
      eventsUpperDateSql:
        "greatest(i.ends_on, (date_trunc('month', least(i.ends_on, $3::date)) + interval '1 month' - interval '1 day')::date)",
      eventsParams: [projectId, iterationId, today],
      capacityScope: { period: 'month', today },
    };
  }

  if (period === 'week') {
    if (week) {
      const { weekStart, weekEnd } = isoWeekBounds(week);
      return {
        eventsUpperDateSql: 'greatest(i.ends_on, $3::date)',
        eventsParams: [projectId, iterationId, weekEnd],
        capacityScope: { period: 'week', today, explicitWeekStart: weekStart, explicitWeekEnd: weekEnd },
      };
    }
    return {
      eventsUpperDateSql:
        "greatest(i.ends_on, (date_trunc('week', least(i.ends_on, $3::date)) + interval '6 days')::date)",
      eventsParams: [projectId, iterationId, today],
      capacityScope: { period: 'week', today },
    };
  }

  return {
    eventsUpperDateSql: 'i.ends_on',
    eventsParams: [projectId, iterationId],
    capacityScope: { period: 'iteration' },
  };
}

/**
 * Loads a `CapacityResolver` for all members of a project bounded strictly to
 * the target period's month window in a single SQL query so
 * `getIterationAnalytics` can run it in Wave 1 without scanning unrelated months.
 */
export async function loadProjectCapacityResolver(
  projectId: Id,
  iterationId: Id,
  scope: IterationCapacityScope = { period: 'iteration' },
): Promise<CapacityResolver> {
  let boundsSql: string;
  let params: unknown[];

  if (scope.period === 'month') {
    if (scope.explicitMonth) {
      boundsSql = `select $3::text as min_month, $3::text as max_month
       from iterations i
       where i.project_id = $1 and i.id = $2`;
      params = [projectId, iterationId, scope.explicitMonth];
    } else {
      boundsSql = `select to_char(least(i.ends_on, $3::date), 'YYYY-MM') as min_month,
              to_char(least(i.ends_on, $3::date), 'YYYY-MM') as max_month
       from iterations i
       where i.project_id = $1 and i.id = $2`;
      params = [projectId, iterationId, scope.today];
    }
  } else if (scope.period === 'week') {
    if (scope.explicitWeekStart && scope.explicitWeekEnd) {
      boundsSql = `select $3::text as min_month, $4::text as max_month
       from iterations i
       where i.project_id = $1 and i.id = $2`;
      params = [projectId, iterationId, scope.explicitWeekStart.slice(0, 7), scope.explicitWeekEnd.slice(0, 7)];
    } else {
      boundsSql = `select to_char(date_trunc('week', least(i.ends_on, $3::date))::date, 'YYYY-MM') as min_month,
              to_char((date_trunc('week', least(i.ends_on, $3::date)) + interval '6 days')::date, 'YYYY-MM') as max_month
       from iterations i
       where i.project_id = $1 and i.id = $2`;
      params = [projectId, iterationId, scope.today];
    }
  } else {
    boundsSql = `select to_char(i.starts_on, 'YYYY-MM') as min_month,
            to_char(i.ends_on, 'YYYY-MM') as max_month
     from iterations i
     where i.project_id = $1 and i.id = $2`;
    params = [projectId, iterationId];
  }

  const { rows } = await db.query<{
    defaults: { defaultMonthlyCapacity: string | number; defaultWeeklyCapacity: string | number } | null;
    monthOverrides: { month: string; workingDays: string | number }[];
    memberOverrides: { userId: Id; month: string; availableDays: string | number }[];
  }>(
    `with bounds as (
       ${boundsSql}
     )
     select
       (select json_build_object(
          'defaultMonthlyCapacity', w.default_monthly_capacity,
          'defaultWeeklyCapacity', w.default_weekly_capacity
        ) from workspace w where w.id = true) as defaults,
       coalesce((
         select json_agg(json_build_object('month', m.month, 'workingDays', m.working_days))
         from workspace_month_capacities m, bounds b
         where m.month between b.min_month and b.max_month
       ), '[]'::json) as "monthOverrides",
       coalesce((
         select json_agg(json_build_object(
           'userId', mm.user_id,
           'month', mm.month,
           'availableDays', mm.available_days
         ))
         from member_month_capacities mm, bounds b
         where mm.month between b.min_month and b.max_month
           and mm.user_id in (select pm.user_id from project_members pm where pm.project_id = $1)
       ), '[]'::json) as "memberOverrides"`,
    params,
  );
  const row = rows[0];
  const defaults: WorkspaceCapacityDefaults = row?.defaults
    ? {
        defaultMonthlyCapacity: Number(row.defaults.defaultMonthlyCapacity),
        defaultWeeklyCapacity: Number(row.defaults.defaultWeeklyCapacity),
      }
    : { defaultMonthlyCapacity: 21, defaultWeeklyCapacity: 5 };
  const monthOverrideMap = new Map<string, number>();
  for (const m of row?.monthOverrides ?? []) {
    monthOverrideMap.set(m.month, Number(m.workingDays));
  }
  const memberOverrideMap = new Map<Id, Map<string, number>>();
  for (const mm of row?.memberOverrides ?? []) {
    let byMonth = memberOverrideMap.get(mm.userId);
    if (!byMonth) {
      byMonth = new Map<string, number>();
      memberOverrideMap.set(mm.userId, byMonth);
    }
    byMonth.set(mm.month, Number(mm.availableDays));
  }
  const lookupCompany: MonthCapacityLookup = (m) => {
    const companyOverride = monthOverrideMap.get(m);
    return companyOverride !== undefined
      ? { effectiveDays: companyOverride, hasOverride: true }
      : { effectiveDays: defaults.defaultMonthlyCapacity, hasOverride: false };
  };
  const lookupForMember = (userId: Id): MonthCapacityLookup => {
    const userOverrides = memberOverrideMap.get(userId);
    return (m) => {
      const override = userOverrides?.get(m);
      return override !== undefined ? { effectiveDays: override, hasOverride: true } : lookupCompany(m);
    };
  };
  return {
    defaultMonthlyDays: defaults.defaultMonthlyCapacity,
    defaultWeeklyDays: defaults.defaultWeeklyCapacity,
    lookupForMember,
    lookupCompany,
  };
}
