import { z } from 'zod';
import { idSchema, type Id, type TypeFilter } from '@/shared/contracts';
import { categories, changeCategorySchema, type ChangeCategory } from '@/shared/reporting-types';
import { digestScope, makeCursor, parseCursor } from '@/server/cursor';
import { db } from '@/server/db';
import { listVisibleProjects } from '@/server/projects/access';
import { getIterationAnalytics, type AnalyticsPeriod, type AnalyticsUnit } from '@/server/reporting/analytics';
import { listChanges } from '@/server/reporting/changes';
import { parseRange, reportingPageSize } from '@/server/reporting/queries';
import { getTeamWorkload, type WorkloadPeriod, type WorkloadStatusScope } from '@/server/reporting/workload';
import { eventSelect, toEvent, type EventRow } from '@/server/work-items/events';
import { parseTypeFilterValue, resolveQueryProjectsScope, splitCommaValues } from './items-query-filters';
import {
  loadLoginsByUserIds,
  loadProjectCandidates,
  resolveFromCandidates,
  resolveIterationRef,
  resolveProjectForContext,
  resolveScopeRef,
  resolveTbWebBaseUrl,
} from './resolve';
import {
  assertAllowedFlags,
  getBoolFlag,
  getStringFlag,
  requireStringFlag,
  TbError,
  type TbCommandContext,
  type TbCommandResult,
} from './types';

const CROSS_CHANGE_CATEGORIES = ['created', 'completed', 'reopened', 'moved', 'created_completed'] as const;
const historyAnchor = z.object({ occurredAt: z.iso.datetime({ offset: true }), id: idSchema });

type CrossChangeRow = EventRow & {
  category: (typeof CROSS_CHANGE_CATEGORIES)[number] | null;
  createdCompleted: boolean;
  projectCode: string;
  projectName: string;
  actorName: string;
  actorLogin: string;
  beforeAssigneeName: string | null;
  beforeAssigneeLogin: string | null;
  afterAssigneeName: string | null;
  afterAssigneeLogin: string | null;
  item: { id: Id; number: number; title: string };
};

function parseEnumFlag<T extends string>(
  raw: string | undefined,
  flagName: string,
  allowed: readonly T[],
): T | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!(allowed as readonly string[]).includes(trimmed)) {
    throw new TbError('INVALID_INPUT', `参数 --${flagName} 无效：${raw}（支持 ${allowed.join(' | ')}）`);
  }
  return trimmed as T;
}

async function runReportsChanges(ctx: TbCommandContext): Promise<TbCommandResult> {
  assertAllowedFlags(ctx.flags, [
    'project',
    'projects',
    'include-archived-projects',
    'scope',
    'from',
    'to',
    'type',
    'category',
    'cursor',
  ]);
  const scopeProject = await resolveQueryProjectsScope(ctx, {
    includeArchivedProjects: getBoolFlag(ctx.flags, 'include-archived-projects'),
  });
  const scopeFlag = getStringFlag(ctx.flags, 'scope');
  if (scopeFlag !== undefined && !scopeFlag.trim()) {
    throw new TbError('INVALID_INPUT', '参数 --scope 不能为空');
  }
  const scopeRaw = scopeFlag?.trim() ?? 'all';
  const scopeLower = scopeRaw.toLowerCase();

  const { from, to } = parseRange({
    from: requireStringFlag(ctx.flags, 'from'),
    to: requireStringFlag(ctx.flags, 'to'),
  });
  const typeFlag = getStringFlag(ctx.flags, 'type');
  const type: TypeFilter = typeFlag !== undefined ? parseTypeFilterValue(typeFlag) : 'all';
  const categoryFlag = getStringFlag(ctx.flags, 'category');
  const categoryRaw = categoryFlag?.trim();
  if (categoryFlag !== undefined && !categoryRaw) {
    throw new TbError('INVALID_INPUT', '参数 --category 不能为空');
  }
  const cursor = getStringFlag(ctx.flags, 'cursor');
  const webBaseUrl = resolveTbWebBaseUrl(ctx);

  // Single project + concrete scope delegates to listChanges so moved_in / moved_out stay accurate.
  if (!scopeProject.isCrossProject && scopeLower !== 'all') {
    const project = scopeProject.projects[0];
    const scope = await resolveScopeRef(ctx.actor, project.id, scopeRaw);
    if (categoryRaw === 'moved') {
      throw new TbError(
        'INVALID_INPUT',
        '单项目具体作用域下请使用 --category moved_in 或 moved_out（--category moved 仅用于 --scope all 或跨项目模式）',
      );
    }
    let category: ChangeCategory | undefined;
    if (categoryRaw !== undefined) {
      const parsedCat = changeCategorySchema.safeParse(categoryRaw);
      if (!parsedCat.success) {
        throw new TbError('INVALID_INPUT', `不支持的变更分类：${categoryRaw}（支持 ${categories.join(' | ')}）`);
      }
      category = parsedCat.data;
    }

    const page = await listChanges(ctx.actor, project.id, scope, { from, to, type, category, cursor });
    const userIds = new Set<Id>();
    for (const ev of page.items) {
      userIds.add(ev.actorId);
      if (ev.before?.assigneeId) userIds.add(ev.before.assigneeId);
      if (ev.after.assigneeId) userIds.add(ev.after.assigneeId);
    }
    const logins = await loadLoginsByUserIds([...userIds]);
    const items = page.items.map((ev) => ({
      ...ev,
      projectCode: project.code,
      projectName: project.name,
      shortNumber: `${project.code}-${ev.item.number}`,
      actorLogin: logins.get(ev.actorId) ?? '',
      beforeAssigneeLogin: ev.before?.assigneeId ? (logins.get(ev.before.assigneeId) ?? null) : null,
      afterAssigneeLogin: ev.after.assigneeId ? (logins.get(ev.after.assigneeId) ?? null) : null,
      url: webBaseUrl ? `${webBaseUrl}/projects/${ev.projectId}/items/${ev.itemId}` : null,
    }));
    return {
      command: 'reports changes',
      data: {
        project,
        scope,
        from,
        to,
        type,
        ...(category ? { category } : {}),
        items,
        nextCursor: page.nextCursor,
      },
      summary: `${project.code} 共返回 ${items.length} 条变更记录`,
    };
  }

  if (scopeProject.isCrossProject && scopeLower !== 'all') {
    throw new TbError(
      'INVALID_INPUT',
      '跨项目 reports changes 仅支持 --scope all（指定具体迭代或需求池请配合 --project）',
    );
  }
  if (categoryRaw === 'moved_in' || categoryRaw === 'moved_out') {
    throw new TbError(
      'INVALID_INPUT',
      '全作用域或跨项目模式下无法区分 moved_in / moved_out，请改用 --category moved 或指定单个 --project 与具体 --scope',
    );
  }
  if (categoryRaw !== undefined && !(CROSS_CHANGE_CATEGORIES as readonly string[]).includes(categoryRaw)) {
    throw new TbError(
      'INVALID_INPUT',
      `不支持的变更分类：${categoryRaw}（支持 ${CROSS_CHANGE_CATEGORIES.join(' | ')}）`,
    );
  }

  const projectIds = scopeProject.projects.map((p) => p.id);
  const context = digestScope('tb-changes', [...projectIds].sort(), from, to, type, categoryRaw ?? null);
  const previous = parseCursor(cursor, context, historyAnchor);

  if (projectIds.length === 0) {
    return {
      command: 'reports changes',
      data: {
        projects: [],
        scope: 'all',
        from,
        to,
        type,
        ...(categoryRaw ? { category: categoryRaw } : {}),
        items: [],
        nextCursor: null,
      },
      summary: '跨 0 个项目共返回 0 条变更记录',
    };
  }

  const params: unknown[] = [projectIds, from, to, type, categoryRaw ?? null];
  if (previous) params.push(previous.occurredAt, previous.id);
  const { rows } = await db.query<CrossChangeRow>(
    `with events as (
       select ${eventSelect},
         case when e.kind = 'created' then 'created'
              when e.kind = 'moved' then 'moved'
              when e.kind = 'status' and (e.after_snapshot->>'statusCategory' = 'completed')
                   and not (e.before_snapshot->>'statusCategory' = 'completed') then 'completed'
              when e.kind = 'status' and (e.before_snapshot->>'statusCategory' = 'completed')
                   and not (e.after_snapshot->>'statusCategory' = 'completed') then 'reopened'
         end as category,
         (e.kind = 'created' and (e.after_snapshot->>'statusCategory' = 'completed')) as "createdCompleted"
       from work_item_events e
       where e.project_id = any($1::uuid[])
         and e.occurred_at >= $2::timestamptz
         and e.occurred_at < $3::timestamptz
         and ($4 = 'all' or (e.after_snapshot->>'type') = $4)
     )
     select e.*,
            p.code as "projectCode",
            p.name as "projectName",
            a.display_name as "actorName",
            a.login as "actorLogin",
            b.display_name as "beforeAssigneeName",
            b.login as "beforeAssigneeLogin",
            c.display_name as "afterAssigneeName",
            c.login as "afterAssigneeLogin",
            json_build_object('id', w.id, 'number', w.number, 'title', w.title) as item
     from events e
     join projects p on p.id = e."projectId"
     join work_items w on w.project_id = e."projectId" and w.id = e."itemId"
     join accounts a on a.id = e."actorId"
     left join accounts b on b.id = (e."before"->>'assigneeId')::uuid
     left join accounts c on c.id = (e."after"->>'assigneeId')::uuid
     where ($5::text is null or e.category = $5 or ($5 = 'created_completed' and e."createdCompleted"))
     ${previous ? 'and (e."occurredAt", e.id) < ($6::timestamptz, $7::uuid)' : ''}
     order by e."occurredAt" desc, e.id desc
     limit ${reportingPageSize + 1}`,
    params,
  );

  const items = rows.slice(0, reportingPageSize).map((row) => {
    const base = toEvent(row);
    return {
      ...base,
      category: row.category,
      createdCompleted: row.createdCompleted,
      projectCode: row.projectCode,
      projectName: row.projectName,
      shortNumber: `${row.projectCode}-${row.item.number}`,
      item: row.item,
      actorName: row.actorName,
      actorLogin: row.actorLogin,
      beforeAssigneeName: row.beforeAssigneeName,
      beforeAssigneeLogin: row.beforeAssigneeLogin,
      afterAssigneeName: row.afterAssigneeName,
      afterAssigneeLogin: row.afterAssigneeLogin,
      url: webBaseUrl ? `${webBaseUrl}/projects/${row.projectId}/items/${row.itemId}` : null,
    };
  });
  const last = items.at(-1);
  const nextCursor =
    last && rows.length > reportingPageSize ? makeCursor(context, { occurredAt: last.occurredAt, id: last.id }) : null;

  return {
    command: 'reports changes',
    data: {
      ...(scopeProject.isCrossProject ? { projects: scopeProject.projects } : { project: scopeProject.projects[0] }),
      scope: 'all',
      from,
      to,
      type,
      ...(categoryRaw ? { category: categoryRaw } : {}),
      items,
      nextCursor,
    },
    summary: scopeProject.isCrossProject
      ? `跨 ${scopeProject.projects.length} 个项目共返回 ${items.length} 条变更记录`
      : `${scopeProject.projects[0].code} 共返回 ${items.length} 条变更记录`,
  };
}

async function attachAssigneeLogins<T extends { assigneeId: Id | null }>(
  rows: readonly T[],
): Promise<Array<T & { assigneeLogin: string | null }>> {
  const userIds = rows.map((m) => m.assigneeId).filter((id): id is Id => id !== null);
  const logins = await loadLoginsByUserIds(userIds);
  return rows.map((m) => ({
    ...m,
    assigneeLogin: m.assigneeId ? (logins.get(m.assigneeId) ?? null) : null,
  }));
}

async function runReportsAnalytics(ctx: TbCommandContext): Promise<TbCommandResult> {
  assertAllowedFlags(ctx.flags, ['project', 'iteration', 'period', 'month', 'week', 'type', 'unit', 'tz']);
  const project = await resolveProjectForContext(ctx);
  const iteration = await resolveIterationRef(ctx.actor, project.id, requireStringFlag(ctx.flags, 'iteration'));
  const period = parseEnumFlag<AnalyticsPeriod>(getStringFlag(ctx.flags, 'period'), 'period', [
    'iteration',
    'month',
    'week',
  ]);
  const unit = parseEnumFlag<AnalyticsUnit>(getStringFlag(ctx.flags, 'unit'), 'unit', ['days', 'count']);
  const typeFlag = getStringFlag(ctx.flags, 'type');
  const type = typeFlag !== undefined ? parseTypeFilterValue(typeFlag) : undefined;

  const analytics = await getIterationAnalytics(ctx.actor, project.id, iteration.id, {
    ...(period ? { period } : {}),
    ...(getStringFlag(ctx.flags, 'month') !== undefined ? { month: getStringFlag(ctx.flags, 'month') } : {}),
    ...(getStringFlag(ctx.flags, 'week') !== undefined ? { week: getStringFlag(ctx.flags, 'week') } : {}),
    ...(type ? { type } : {}),
    ...(unit ? { unit } : {}),
    ...(getStringFlag(ctx.flags, 'tz') !== undefined ? { tz: getStringFlag(ctx.flags, 'tz') } : {}),
  });

  const members = await attachAssigneeLogins(analytics.members);

  return {
    command: 'reports analytics',
    data: { ...analytics, project, members },
    summary: `${project.code} · ${analytics.iteration.name}：共 ${analytics.kpis.totalCount} 项（已完成 ${analytics.kpis.completedCount}，未完成 ${analytics.kpis.openCount}）`,
  };
}

async function runReportsWorkload(ctx: TbCommandContext): Promise<TbCommandResult> {
  assertAllowedFlags(ctx.flags, [
    'projects',
    'period',
    'month',
    'week',
    'type',
    'status-scope',
    'only-overloaded',
    'tz',
  ]);
  if (ctx.remote?.kind === 'project') {
    throw new TbError('FORBIDDEN', '单项目远程令牌不支持跨项目团队负荷报表');
  }
  const projectsFlag = getStringFlag(ctx.flags, 'projects');
  let projectIds: Id[] | undefined;
  if (projectsFlag !== undefined) {
    const refs = splitCommaValues(projectsFlag, 'projects');
    const [{ candidates }, activeVisibleProjects] = await Promise.all([
      loadProjectCandidates(ctx.actor, {
        includeWorkspaceProjects: ctx.remote?.kind !== 'workspace',
        includeArchived: true,
      }),
      listVisibleProjects(ctx.actor, { includeArchived: false }),
    ]);
    const activeVisibleIds = new Set(activeVisibleProjects.map((p) => p.id));
    const resolved = refs.map(
      (ref) => resolveFromCandidates('项目', ref, candidates, { caseInsensitive: true }).value!,
    );
    const missingIds = [...new Set(resolved.filter((p) => !activeVisibleIds.has(p.id)).map((p) => p.id))];
    if (missingIds.length > 0) {
      const { rows: archivedRows } = await db.query<{ id: Id; archived_at: Date | null }>(
        'select id, archived_at from projects where id = any($1::uuid[])',
        [missingIds],
      );
      const archivedSet = new Set(archivedRows.filter((r) => r.archived_at).map((r) => r.id));
      for (const proj of resolved) {
        if (activeVisibleIds.has(proj.id)) continue;
        if (archivedSet.has(proj.id)) {
          throw new TbError('INVALID_INPUT', `项目 ${proj.code} 已归档，团队负荷报表仅支持未归档项目`);
        }
        throw new TbError(
          'FORBIDDEN',
          `当前执行账号未加入项目 ${proj.code}，无法读取该项目的团队负荷（可先执行 settings members supplement-admin 补位，或使用全局远程令牌）`,
        );
      }
    }
    projectIds = [...new Set(resolved.map((p) => p.id))];
  }
  const period = parseEnumFlag<WorkloadPeriod>(getStringFlag(ctx.flags, 'period'), 'period', ['month', 'week']);
  const statusScope = parseEnumFlag<WorkloadStatusScope>(getStringFlag(ctx.flags, 'status-scope'), 'status-scope', [
    'active',
    'open',
  ]);
  const typeFlag = getStringFlag(ctx.flags, 'type');
  const type = typeFlag !== undefined ? parseTypeFilterValue(typeFlag) : undefined;
  const onlyOverloaded = getBoolFlag(ctx.flags, 'only-overloaded');

  const workload = await getTeamWorkload(ctx.actor, {
    ...(period ? { period } : {}),
    ...(getStringFlag(ctx.flags, 'month') !== undefined ? { month: getStringFlag(ctx.flags, 'month') } : {}),
    ...(getStringFlag(ctx.flags, 'week') !== undefined ? { week: getStringFlag(ctx.flags, 'week') } : {}),
    ...(projectIds ? { projectIds } : {}),
    ...(type ? { type } : {}),
    ...(statusScope ? { statusScope } : {}),
    onlyOverloaded,
    ...(getStringFlag(ctx.flags, 'tz') !== undefined ? { tz: getStringFlag(ctx.flags, 'tz') } : {}),
  });

  const members = await attachAssigneeLogins(workload.members);

  return {
    command: 'reports workload',
    data: { ...workload, members },
    summary: `团队负荷（${workload.range.startDate} ~ ${workload.range.endDate}）：共 ${members.length} 人（过载 ${workload.kpis.overloadedCount} 人）`,
  };
}

/** Dispatches `tb reports <changes|analytics|workload>` commands. */
export async function runReportsCommand(action: string | undefined, ctx: TbCommandContext): Promise<TbCommandResult> {
  switch (action) {
    case 'changes':
      return runReportsChanges(ctx);
    case 'analytics':
      return runReportsAnalytics(ctx);
    case 'workload':
      return runReportsWorkload(ctx);
    default:
      throw new TbError(
        'INVALID_INPUT',
        `不支持的 reports 子命令：${action ?? '(空)'}（支持 changes | analytics | workload）`,
      );
  }
}
