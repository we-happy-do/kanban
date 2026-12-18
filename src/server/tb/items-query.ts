import type { Id } from '@/shared/contracts';
import type { CustomFieldValue } from '@/shared/work-item-types';
import { db } from '@/server/db';
import { addUtcDays, resolveTimezone, todayInTimezone } from '@/server/reporting/timezone';
import type { HydratedRowExtra } from '@/server/views/hydrate-rows';
import { sortSql, tableRowSelect, type TableRow } from '@/server/views/queries';
import { blockedQuickFilterSql } from '@/server/work-items/links';
import { toWorkItem, type WorkItemRow } from '@/server/work-items/types';
import {
  appendCustomFieldClauses,
  parseCustomFieldFilters,
  parseIsoDateFlag,
  parseSortSpecs,
  parseStatusCategories,
  resolveCrossProjectAssigneeFilter,
  resolveQueryProjectsScope,
  splitCommaValues,
} from './items-query-filters';
import {
  parseItemTypeValue,
  parsePriorityValue,
  resolveAssigneeRef,
  resolveIterationRef,
  resolveStatusRefs,
  resolveTbWebBaseUrl,
} from './resolve';
import {
  assertAllowedFlags,
  getBoolFlag,
  getIntFlag,
  getStringFlag,
  TbError,
  type TbCommandContext,
  type TbCommandResult,
} from './types';

type ListRowDb = WorkItemRow &
  Pick<
    TableRow,
    'statusName' | 'statusColor' | 'statusPosition' | 'assigneeName' | 'assigneeActive' | 'blockedByCount'
  > & {
    projectCode: string;
    projectName: string;
    shortNumber: string;
    assigneeLogin: string | null;
    iterationName: string | null;
    _totalCount?: number;
  };

type HydrateRowDb = {
  id: Id;
  parentNumber: number | null;
  parentArchived: boolean;
  completed: number;
  total: number;
  estimateSum: string | number | null;
  customFields: Record<Id, CustomFieldValue>;
};

const LIST_ALLOWED_FLAGS = [
  'project',
  'projects',
  'include-archived-projects',
  'scope',
  'search',
  'type',
  'status',
  'status-category',
  'assignee',
  'priority',
  'archived',
  'open',
  'overdue',
  'due-in-days',
  'include-overdue',
  'due-before',
  'due-after',
  'blocked',
  'unassigned',
  'unscheduled',
  'unestimated',
  'external-key',
  'field',
  'sort',
  'limit',
] as const;

async function loadCrossProjectExtras(itemIds: readonly Id[]): Promise<Map<Id, HydratedRowExtra>> {
  if (itemIds.length === 0) return new Map();
  const { rows } = await db.query<HydrateRowDb>(
    `with target as (select w.id, w.project_id, w.parent_id from work_items w where w.id = any($1::uuid[])),
     child_stats as (
       select c.parent_id as id,
              count(*) filter (where cs.category = 'completed')::int as completed,
              count(*)::int as total,
              case
                when count(c.estimate_days) > 0 then round(sum(coalesce(c.estimate_days, 0))::numeric, 2)
                else null
              end as "estimateSum"
       from work_items c
       join target t on t.project_id = c.project_id and t.id = c.parent_id
       join statuses cs on cs.project_id = c.project_id and cs.id = c.status_id
       where c.archived_at is null
       group by c.parent_id
     ),
     field_vals as (
       select fv.item_id as id, jsonb_object_agg(fv.field_id::text, fv.value_json) as vals
       from work_item_field_values fv
       join target t on t.project_id = fv.project_id and t.id = fv.item_id
       group by fv.item_id
     )
     select t.id,
            pw.number as "parentNumber",
            (pw.archived_at is not null) as "parentArchived",
            coalesce(cs.completed, 0) as completed,
            coalesce(cs.total, 0) as total,
            cs."estimateSum",
            coalesce(fv.vals, '{}'::jsonb) as "customFields"
     from target t
     left join work_items pw on pw.project_id = t.project_id and pw.id = t.parent_id
     left join child_stats cs on cs.id = t.id
     left join field_vals fv on fv.id = t.id`,
    [itemIds],
  );
  const map = new Map<Id, HydratedRowExtra>();
  for (const row of rows) {
    const hasActiveChildren = row.total > 0;
    map.set(row.id, {
      parentNumber: row.parentNumber,
      parentArchived: Boolean(row.parentArchived),
      childProgress: hasActiveChildren ? { completed: row.completed, total: row.total } : null,
      hasActiveChildren,
      activeChildEstimateSum: row.estimateSum === null ? null : Number(row.estimateSum),
      customFields: row.customFields ?? {},
    });
  }
  return map;
}

/** Executes `tb items list` across single or multiple projects with SQL-pushed inspection filters. */
export async function runItemsListQuery(ctx: TbCommandContext): Promise<TbCommandResult> {
  assertAllowedFlags(ctx.flags, LIST_ALLOWED_FLAGS);
  const scopeProject = await resolveQueryProjectsScope(ctx, {
    includeArchivedProjects: getBoolFlag(ctx.flags, 'include-archived-projects'),
  });

  const statusFlag = getStringFlag(ctx.flags, 'status');
  const singleFieldFlag = getStringFlag(ctx.flags, 'field');
  const fieldSpecsRaw = ctx.multiFlags.field?.length
    ? ctx.multiFlags.field
    : singleFieldFlag !== undefined
      ? [singleFieldFlag]
      : [];
  if (scopeProject.isCrossProject && (statusFlag !== undefined || fieldSpecsRaw.length > 0)) {
    throw new TbError('INVALID_INPUT', '参数 --status 与 --field 仅支持单项目查询（请使用 --project 指定单个项目）');
  }

  const scopeFlag = getStringFlag(ctx.flags, 'scope');
  if (scopeFlag !== undefined && !scopeFlag.trim()) throw new TbError('INVALID_INPUT', '参数 --scope 不能为空');
  const scopeRaw = scopeFlag?.trim() ?? 'active';
  const scopeLower = scopeRaw.toLowerCase();

  let scopeClause: string | null = null;
  let scopeIterationId: Id | null = null;
  if (scopeLower === 'active') scopeClause = '(w.iteration_id is null or (i.id is not null and i.archived_at is null))';
  else if (scopeLower === 'backlog' || scopeRaw === '需求池') scopeClause = 'w.iteration_id is null';
  else if (scopeLower !== 'all') {
    if (scopeProject.isCrossProject) {
      throw new TbError('INVALID_INPUT', '跨项目查询模式下 --scope 仅支持 active | backlog | all');
    }
    scopeIterationId = (await resolveIterationRef(ctx.actor, scopeProject.projects[0].id, scopeRaw)).id;
  }

  const dueInDays = getIntFlag(ctx.flags, 'due-in-days');
  if (dueInDays !== undefined && (dueInDays < 0 || dueInDays > 36_500)) {
    throw new TbError('INVALID_INPUT', '参数 --due-in-days 必须是 0 到 36500 之间的整数');
  }
  const includeOverdue = getBoolFlag(ctx.flags, 'include-overdue');
  if (includeOverdue && dueInDays === undefined) {
    throw new TbError('INVALID_INPUT', '参数 --include-overdue 需要配合 --due-in-days 使用');
  }
  const overdueOnly = getBoolFlag(ctx.flags, 'overdue');
  if (overdueOnly && dueInDays !== undefined) {
    throw new TbError(
      'INVALID_INPUT',
      '参数 --overdue 不能与 --due-in-days 同时使用（如需包含已逾期项请改用 --due-in-days N --include-overdue）',
    );
  }
  const dueBefore = parseIsoDateFlag(getStringFlag(ctx.flags, 'due-before'), 'due-before');
  const dueAfter = parseIsoDateFlag(getStringFlag(ctx.flags, 'due-after'), 'due-after');
  const limit = getIntFlag(ctx.flags, 'limit');
  if (limit !== undefined && (limit < 0 || limit > 10_000)) {
    throw new TbError('INVALID_INPUT', '参数 --limit 必须是 0 到 10000 之间的整数');
  }

  const typesFlag = getStringFlag(ctx.flags, 'type');
  const types =
    typesFlag !== undefined ? [...new Set(splitCommaValues(typesFlag, 'type').map(parseItemTypeValue))] : undefined;
  const prioritiesFlag = getStringFlag(ctx.flags, 'priority');
  const priorities =
    prioritiesFlag !== undefined
      ? [...new Set(splitCommaValues(prioritiesFlag, 'priority').map(parsePriorityValue))]
      : undefined;
  const statusCategories = parseStatusCategories(getStringFlag(ctx.flags, 'status-category'));
  const extKeyFlag = getStringFlag(ctx.flags, 'external-key');
  const extKeyTrimmed = extKeyFlag?.trim();
  if (extKeyFlag !== undefined && !extKeyTrimmed) throw new TbError('INVALID_INPUT', '参数 --external-key 不能为空');
  if (extKeyTrimmed?.includes('\u0000')) throw new TbError('INVALID_INPUT', '参数 --external-key 包含非法空字节');
  const searchRaw = getStringFlag(ctx.flags, 'search');
  if (searchRaw?.includes('\u0000')) throw new TbError('INVALID_INPUT', '参数 --search 包含非法空字节');
  const sortSpecs = parseSortSpecs(getStringFlag(ctx.flags, 'sort'));

  const projectIds = scopeProject.projects.map((p) => p.id);
  const statusIds =
    !scopeProject.isCrossProject && statusFlag !== undefined
      ? (await resolveStatusRefs(ctx.actor, projectIds[0]!, splitCommaValues(statusFlag, 'status'))).map((s) => s.id)
      : undefined;
  const assigneeFlag = getStringFlag(ctx.flags, 'assignee');
  const assigneeFilter =
    assigneeFlag !== undefined
      ? scopeProject.isCrossProject
        ? await resolveCrossProjectAssigneeFilter(ctx.actor, projectIds, assigneeFlag)
        : await resolveAssigneeRef(ctx.actor, projectIds[0]!, assigneeFlag)
      : undefined;
  const customFieldSpecs = !scopeProject.isCrossProject
    ? await parseCustomFieldFilters(ctx.actor, projectIds[0]!, fieldSpecsRaw)
    : [];

  if (projectIds.length === 0) {
    return {
      command: 'items list',
      data: { projects: [], total: 0, items: [] },
      summary: '跨 0 个项目共 0 条工作项（返回 0 条）',
    };
  }

  const today = todayInTimezone(resolveTimezone());
  const params: unknown[] = [projectIds];
  const parameter = (value: unknown) => `$${params.push(value)}`;
  const where: string[] = [
    'w.project_id = any($1::uuid[])',
    `w.archived_at is ${getBoolFlag(ctx.flags, 'archived') ? 'not ' : ''}null`,
  ];

  if (scopeIterationId !== null) where.push(`w.iteration_id = ${parameter(scopeIterationId)}::uuid`);
  else if (scopeClause) where.push(scopeClause);
  if (types?.length) where.push(`w.type = any(${parameter(types)}::text[])`);
  if (priorities?.length) where.push(`w.priority = any(${parameter(priorities)}::text[])`);
  if (statusIds?.length) where.push(`w.status_id = any(${parameter([...new Set(statusIds)])}::uuid[])`);
  if (statusCategories?.length) where.push(`s.category = any(${parameter(statusCategories)}::text[])`);
  if (getBoolFlag(ctx.flags, 'open')) where.push("s.category <> 'completed'");
  if (dueInDays !== undefined) {
    const upperDate = addUtcDays(today, dueInDays);
    where.push("s.category <> 'completed'", 'w.due_date is not null', `w.due_date <= ${parameter(upperDate)}::date`);
    if (!includeOverdue) where.push(`w.due_date >= ${parameter(today)}::date`);
  }
  if (overdueOnly) {
    where.push("s.category <> 'completed'", 'w.due_date is not null', `w.due_date < ${parameter(today)}::date`);
  }
  if (dueAfter !== undefined) where.push('w.due_date is not null', `w.due_date >= ${parameter(dueAfter)}::date`);
  if (dueBefore !== undefined) where.push('w.due_date is not null', `w.due_date <= ${parameter(dueBefore)}::date`);
  if (getBoolFlag(ctx.flags, 'blocked')) where.push(blockedQuickFilterSql);
  if (getBoolFlag(ctx.flags, 'unassigned')) where.push('w.assignee_id is null');
  if (getBoolFlag(ctx.flags, 'unscheduled')) where.push('(w.start_date is null and w.due_date is null)');
  if (getBoolFlag(ctx.flags, 'unestimated')) {
    where.push(
      '(w.estimate_days is null and not exists (select 1 from work_items c where c.project_id=w.project_id and c.parent_id=w.id and c.archived_at is null))',
    );
  }
  if (assigneeFilter !== undefined) {
    where.push(
      assigneeFilter === null ? 'w.assignee_id is null' : `w.assignee_id = ${parameter(assigneeFilter)}::uuid`,
    );
  }
  if (extKeyTrimmed !== undefined) {
    if (extKeyTrimmed.endsWith('*')) {
      const prefix = extKeyTrimmed.slice(0, -1);
      where.push(
        prefix
          ? `w.external_key like ${parameter(`${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)}`
          : 'w.external_key is not null',
      );
    } else {
      where.push(`w.external_key = ${parameter(extKeyTrimmed)}`);
    }
  }
  const search = getStringFlag(ctx.flags, 'search')?.trim() ?? '';
  if (search) {
    const term = parameter(`%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    where.push(`(w.title ilike ${term} or (p.code || '-' || w.number::text) ilike ${term})`);
  }
  appendCustomFieldClauses(where, parameter, customFieldSpecs);

  const orderParts =
    sortSpecs.length > 0
      ? [
          ...sortSpecs.map((s) => `(${sortSql(s.key, s.direction).sql}) ${s.direction}`),
          'p.code asc',
          'w.number asc',
          'w.id asc',
        ]
      : dueInDays !== undefined || overdueOnly
        ? [
            `(${sortSql('dueDate', 'asc').sql}) asc`,
            `(${sortSql('priority', 'desc').sql}) desc`,
            'p.code asc',
            'w.number asc',
            'w.id asc',
          ]
        : scopeProject.isCrossProject
          ? ['p.code asc', 'w.number asc', 'w.id asc']
          : ['w.number asc', 'w.id asc'];

  const fromSql = `work_items w join projects p on p.id = w.project_id join statuses s on s.project_id = w.project_id and s.id = w.status_id
    left join iterations i on i.project_id = w.project_id and i.id = w.iteration_id
    left join project_members m on m.project_id = w.project_id and m.user_id = w.assignee_id left join accounts a on a.id = m.user_id`;

  let total = 0;
  let rows: ListRowDb[] = [];
  if (limit === 0) {
    total =
      (
        await db.query<{ total: number }>(
          `select count(*)::int as total from ${fromSql} where ${where.join(' and ')}`,
          params,
        )
      ).rows[0]?.total ?? 0;
  } else {
    const limitClause = limit !== undefined ? `limit ${parameter(limit)}` : '';
    const res = await db.query<ListRowDb>(
      `select ${tableRowSelect}, p.code as "projectCode", p.name as "projectName", (p.code || '-' || w.number::text) as "shortNumber",
              a.login as "assigneeLogin", i.name as "iterationName"${limit !== undefined ? ', count(*) over()::int as "_totalCount"' : ''}
       from ${fromSql} where ${where.join(' and ')} order by ${orderParts.join(', ')} ${limitClause}`,
      params,
    );
    rows = res.rows;
    total = limit !== undefined ? (rows[0]?._totalCount ?? 0) : rows.length;
  }

  const extras = await loadCrossProjectExtras(rows.map((r) => r.id));
  const webBaseUrl = resolveTbWebBaseUrl(ctx);
  const items = rows.map((row) => {
    const { projectCode, projectName, shortNumber, assigneeLogin, iterationName, _totalCount: _ignored, ...base } = row;
    void _ignored;
    const item = toWorkItem(base);
    const extra = extras.get(row.id);
    const estimateRolledUp = Boolean(extra?.hasActiveChildren);
    return {
      ...item,
      projectCode,
      projectName,
      shortNumber,
      assigneeLogin: assigneeLogin ?? null,
      iterationName: iterationName ?? null,
      estimateDays: estimateRolledUp ? (extra?.activeChildEstimateSum ?? null) : item.estimateDays,
      estimateRolledUp,
      parentNumber: extra?.parentNumber ?? null,
      parentArchived: extra?.parentArchived ?? false,
      childProgress: extra?.childProgress ?? null,
      customFields: extra?.customFields ?? {},
      depth: 0 as const,
      url: webBaseUrl ? `${webBaseUrl}/projects/${item.projectId}/items/${item.id}` : null,
    };
  });

  return scopeProject.isCrossProject
    ? {
        command: 'items list',
        data: { projects: scopeProject.projects, total, items },
        summary: `跨 ${scopeProject.projects.length} 个项目共 ${total} 条工作项（返回 ${items.length} 条）`,
      }
    : {
        command: 'items list',
        data: { project: scopeProject.projects[0], total, items },
        summary: `共 ${total} 条工作项（返回 ${items.length} 条）`,
      };
}
