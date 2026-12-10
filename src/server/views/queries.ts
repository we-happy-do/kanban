import { createHash } from 'node:crypto';
import { z } from 'zod';
import { DomainError, idSchema, itemTypeSchema, parse, type Actor, type Id, type Scope } from '@/shared/contracts';
import { db } from '../db';
import { requireProject } from '../projects/access';
import { listCustomFieldsRaw, loadItemFieldValuesRaw } from '../work-items/custom-fields';
import { loadHierarchySummariesRaw } from '../work-items/hierarchy';
import { blockedByCountSelectSql } from '../work-items/links';
import { requireScope } from '../work-items/settings';
import { arrangeLeafHierarchy } from '@/shared/table-hierarchy';
import { computeRowGroupSummary, type TableSummary } from '@/shared/table-summary';
import {
  columnKeys,
  configFromQuery,
  defaultView,
  filtersSchema,
  groupKeys,
  parseCustomFieldKey,
  resolveEffectiveViewConfig,
  viewConfigSchema,
  type BuiltinColumnKey,
  type BuiltinGroupKey,
  type ColumnKey,
  type CustomFieldFilterValue,
  type Filters,
  type GroupKey,
  type SortKey,
  type TableRow,
  type ViewConfig,
} from '@/shared/view-config';
import {
  scopeId,
  toWorkItem,
  workItemFrom,
  workItemSelect,
  type CustomFieldDef,
  type CustomFieldValue,
  type WorkItemRow,
} from '../work-items/types';
import {
  appendQuickFilterClauses,
  normalizeQuickFilters,
  quickFilterSchema,
  type QuickFilterKey,
} from './quick-filters';
import { appendCustomFieldFilterClauses } from './custom-field-filter-sql';
import { queryTableSummaryInScope } from './table-summary';

export {
  columnKeys,
  configFromQuery,
  defaultView,
  groupKeys,
  viewConfigSchema,
  type BuiltinColumnKey,
  type BuiltinGroupKey,
  type ColumnKey,
  type CustomFieldFilterValue,
  type Filters,
  type GroupKey,
  type SortKey,
  type TableRow,
  type TableSummary,
  type ViewConfig,
};
export const groupLimit = 1000;
export const pageSize = 50;
export const priorityRank = { low: 1, normal: 2, high: 3, urgent: 4 };

type TableRowDb = WorkItemRow &
  Pick<
    TableRow,
    'statusName' | 'statusColor' | 'statusPosition' | 'assigneeName' | 'assigneeActive' | 'blockedByCount'
  >;
type Groupable = Pick<
  TableRow,
  'id' | 'statusId' | 'statusName' | 'statusPosition' | 'assigneeId' | 'assigneeName' | 'priority' | 'type'
> &
  Partial<Pick<TableRow, 'parentId' | 'estimateDays'>> & { customFields?: Record<Id, CustomFieldValue> };
export type RowGroup<T> = {
  key: string;
  label: string;
  count: number;
  summary: TableSummary;
  children: RowGroup<T>[];
  rows: T[];
};
export type TableResult =
  | { kind: 'group_limit' }
  | { kind: 'grouped'; groups: RowGroup<TableRow>[]; summary: TableSummary }
  | { kind: 'flat'; items: TableRow[]; nextCursor: string | null; summary: TableSummary };

export function groupRows<T extends Groupable>(
  rows: T[],
  keys: readonly GroupKey[],
  defs: readonly CustomFieldDef[] = [],
): RowGroup<T>[] {
  const [key, ...rest] = keys;
  if (!key) return [];
  const customFieldId = parseCustomFieldKey(key);
  const customDef = customFieldId ? defs.find((d) => d.id === customFieldId) : undefined;
  const optionMeta = customDef
    ? new Map(customDef.options.map((opt, index) => [opt.id, { label: opt.label, order: index }]))
    : null;
  const groups = new Map<string, { label: string; order: number; rows: T[] }>();
  for (const row of rows) {
    let value: string;
    let label: string;
    let order: number;
    if (customFieldId) {
      const rawValue = row.customFields?.[customFieldId];
      const meta = typeof rawValue === 'string' ? optionMeta?.get(rawValue) : undefined;
      if (typeof rawValue === 'string' && meta) {
        value = rawValue;
        label = meta.label;
        order = meta.order;
      } else {
        value = '__empty__';
        label = '未填写';
        order = Number.MAX_SAFE_INTEGER;
      }
    } else if (key === 'status') {
      value = row.statusId;
      label = row.statusName;
      order = row.statusPosition;
    } else if (key === 'assignee') {
      value = row.assigneeId ?? 'unassigned';
      label = row.assigneeName ?? '未分配';
      order = row.assigneeId ? 0 : 1;
    } else if (key === 'priority') {
      value = row.priority;
      label = { low: '低', normal: '普通', high: '高', urgent: '紧急' }[row.priority];
      order = -priorityRank[row.priority];
    } else {
      value = row.type;
      label = { task: '任务', requirement: '需求', defect: '缺陷' }[row.type];
      order = itemTypeSchema.options.indexOf(row.type);
    }
    let group = groups.get(value);
    if (!group) {
      group = { label, order, rows: [] };
      groups.set(value, group);
    }
    group.rows.push(row);
  }
  return [...groups.entries()]
    .sort(
      ([value, a], [other, b]) =>
        a.order - b.order || a.label.localeCompare(b.label, 'zh-CN') || value.localeCompare(other),
    )
    .map(([key, g]) => ({
      key,
      label: g.label,
      count: g.rows.length,
      summary: computeRowGroupSummary(g.rows),
      children: rest.length ? groupRows(g.rows, rest, defs) : [],
      rows: rest.length ? [] : g.rows,
    }));
}

export const prioritySql = "case w.priority when 'urgent' then 4 when 'high' then 3 when 'normal' then 2 else 1 end";
export function sortSql(key: BuiltinColumnKey, direction: 'asc' | 'desc'): { sql: string; cast: 'text' | 'int' } {
  switch (key) {
    case 'number':
      return { sql: 'w.number', cast: 'int' };
    case 'title':
      return { sql: 'lower(w.title)', cast: 'text' };
    case 'status':
      return { sql: 's.position', cast: 'int' };
    case 'assignee':
      return { sql: "coalesce(lower(a.display_name),'')", cast: 'text' };
    case 'type':
      return { sql: 'w.type', cast: 'text' };
    case 'priority':
      return { sql: prioritySql, cast: 'int' };
    case 'startDate':
      return {
        sql: `coalesce(w.start_date::text,'${direction === 'asc' ? '9999-12-31' : '0000-01-01'}')`,
        cast: 'text',
      };
    case 'dueDate':
      return { sql: `coalesce(w.due_date::text,'${direction === 'asc' ? '9999-12-31' : '0000-01-01'}')`, cast: 'text' };
    case 'estimateDays': {
      const eff =
        'case when exists (select 1 from work_items c where c.project_id=w.project_id and c.parent_id=w.id and c.archived_at is null) then (select sum(c.estimate_days) from work_items c where c.project_id=w.project_id and c.parent_id=w.id and c.archived_at is null) else w.estimate_days end';
      return {
        sql: `coalesce(lpad(round((${eff})*100)::bigint::text,12,'0'),'${direction === 'asc' ? '999999999999' : ''}')`,
        cast: 'text',
      };
    }
  }
}
export const tableRowSelect = `${workItemSelect},s.name as "statusName",s.color as "statusColor",s.position as "statusPosition",a.display_name as "assigneeName",
  case when a.id is not null then m.exited_at is null and a.disabled_at is null end as "assigneeActive",${blockedByCountSelectSql}`;
export const tableRowFrom = `${workItemFrom} join projects p on p.id=w.project_id
  left join project_members m on m.project_id=w.project_id and m.user_id=w.assignee_id left join accounts a on a.id=m.user_id`;

type MatchingInput = {
  filters: Filters;
  search?: string;
  archived?: boolean;
  quickFilters?: readonly QuickFilterKey[];
  defs?: readonly CustomFieldDef[];
};

export async function matchingSql(actor: Actor, projectId: Id, scope: Scope, input: MatchingInput) {
  await requireProject(actor, projectId, 'read');
  return matchingSqlVerified(actor, projectId, scope, input);
}

async function matchingSqlVerified(actor: Actor, projectId: Id, scope: Scope, input: MatchingInput) {
  await requireScope(projectId, scope);
  const parsedFilters = parse(filtersSchema, input.filters);
  const defs = input.defs ?? (await listCustomFieldsRaw(projectId));
  const enabledSelectDefs = new Map(
    defs
      .filter((d) => d.enabled && (d.fieldType === 'single_select' || d.fieldType === 'multi_select'))
      .map((d) => [d.id.toLowerCase(), d]),
  );
  const filters: Filters = {};
  if (parsedFilters.statusIds !== undefined) filters.statusIds = parsedFilters.statusIds;
  if (parsedFilters.assignees !== undefined) filters.assignees = parsedFilters.assignees;
  if (parsedFilters.types !== undefined) filters.types = parsedFilters.types;
  if (parsedFilters.priorities !== undefined) filters.priorities = parsedFilters.priorities;
  if (parsedFilters.customFields) {
    const cleanedCustom: Record<Id, CustomFieldFilterValue[]> = {};
    for (const [rawFieldId, optionIds] of Object.entries(parsedFilters.customFields)) {
      const def = enabledSelectDefs.get(rawFieldId.toLowerCase());
      if (!def) continue;
      const uniqueIds = [...new Set(optionIds)];
      if (uniqueIds.length > 0) cleanedCustom[def.id] = uniqueIds;
    }
    if (Object.keys(cleanedCustom).length > 0) {
      filters.customFields = cleanedCustom;
    }
  }
  const search = parse(z.string().max(240).optional(), input.search)?.trim() ?? '';
  const quickFilters = normalizeQuickFilters(parse(quickFilterSchema, input.quickFilters ?? []));
  const params: unknown[] = [projectId];
  const parameter = (value: unknown) => `$${params.push(value)}`;
  const iteration =
    scope.kind === 'iteration' ? `w.iteration_id=${parameter(scope.iterationId)}::uuid` : 'w.iteration_id is null';
  const where = ['w.project_id=$1', iteration, `w.archived_at is ${input.archived ? 'not ' : ''}null`];
  if (filters.statusIds?.length) where.push(`w.status_id=any(${parameter(filters.statusIds)}::uuid[])`);
  if (filters.types?.length) where.push(`w.type=any(${parameter(filters.types)}::text[])`);
  if (filters.priorities?.length) where.push(`w.priority=any(${parameter(filters.priorities)}::text[])`);
  if (filters.assignees?.length) {
    const assigned = filters.assignees.filter((value) => value !== 'unassigned');
    const clauses = [
      assigned.length ? `w.assignee_id=any(${parameter(assigned)}::uuid[])` : '',
      filters.assignees.includes('unassigned') ? 'w.assignee_id is null' : '',
    ].filter(Boolean);
    where.push(`(${clauses.join(' or ')})`);
  }
  appendCustomFieldFilterClauses(where, parameter, enabledSelectDefs, filters.customFields);
  appendQuickFilterClauses(where, parameter, actor, quickFilters);
  if (search) {
    const term = parameter(`%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    where.push(`(w.title ilike ${term} or (p.code || '-' || w.number::text) ilike ${term})`);
  }
  return { where, params, parameter, filters, search, quickFilters, defs };
}

const toBaseTableRow = (row: TableRowDb): TableRow => ({
  ...(toWorkItem(row) as TableRow),
  parentNumber: null,
  parentArchived: false,
  childProgress: null,
  estimateRolledUp: false,
  customFields: {},
  depth: 0,
});

function applyHierarchyToGroups(groups: RowGroup<TableRow>[]): RowGroup<TableRow>[] {
  return groups.map((group) =>
    group.children.length > 0
      ? { ...group, children: applyHierarchyToGroups(group.children) }
      : { ...group, rows: arrangeLeafHierarchy(group.rows) },
  );
}

async function hydrateRowsRaw(projectId: Id, rows: TableRow[]): Promise<TableRow[]> {
  if (rows.length === 0) return rows;
  const itemIds = rows.map((row) => row.id);
  const [summaries, fieldValues] = await Promise.all([
    loadHierarchySummariesRaw(projectId, itemIds),
    loadItemFieldValuesRaw(projectId, itemIds),
  ]);
  return rows.map((row) => {
    const summary = summaries.get(row.id);
    const estimateRolledUp = Boolean(summary?.hasActiveChildren);
    return {
      ...row,
      estimateDays: estimateRolledUp ? (summary?.activeChildEstimateSum ?? null) : row.estimateDays,
      estimateRolledUp,
      parentNumber: summary?.parentNumber ?? null,
      parentArchived: summary?.parentArchived ?? false,
      childProgress: summary?.childProgress ?? null,
      customFields: fieldValues.get(row.id) ?? {},
      depth: 0,
    };
  });
}

type QueryInputBase = {
  config: ViewConfig;
  search?: string;
  archived?: boolean;
  quickFilters?: readonly QuickFilterKey[];
  isDefaultView?: boolean;
  defs?: readonly CustomFieldDef[];
};

async function prepareTableQuery(actor: Actor, projectId: Id, scope: Scope, input: QueryInputBase) {
  const rawConfig = parse(viewConfigSchema, input.config);
  await requireProject(actor, projectId, 'read');
  const defs = input.defs ?? (await listCustomFieldsRaw(projectId));
  const config = resolveEffectiveViewConfig(rawConfig, defs, input.isDefaultView ?? false);
  const query = await matchingSqlVerified(actor, projectId, scope, {
    filters: config.filters,
    search: input.search,
    archived: input.archived,
    quickFilters: input.quickFilters,
    defs,
  });
  return { defs, config, query };
}

const cursorSchema = z.object({
  scope: z.string().length(64),
  id: idSchema,
  keys: z.array(z.union([z.string().max(500), z.number().int().min(-2147483648).max(2147483647)])),
});
export async function queryTable(
  actor: Actor,
  projectId: Id,
  scope: Scope,
  input: QueryInputBase & { cursor?: string; layout?: 'flat' | 'hierarchy' },
): Promise<TableResult> {
  const { defs, config, query } = await prepareTableQuery(actor, projectId, scope, input);
  const layout = input.layout ?? 'flat';
  const grouping = input.archived ? [] : config.groupBy;
  const hierarchyFlat = layout === 'hierarchy' && !input.archived && grouping.length === 0;
  const contextParts: unknown[] = [
    projectId,
    scopeId(scope),
    !!input.archived,
    query.filters,
    query.search,
    query.quickFilters,
    config.sort,
  ];
  if (hierarchyFlat) contextParts.push('hierarchy');
  const context = createHash('sha256').update(JSON.stringify(contextParts)).digest('hex');
  const order = config.sort.map((s) => ({ ...sortSql(s.key, s.direction), direction: s.direction }));
  const baseWhere = [...query.where];
  const baseParams = [...query.params];
  if (input.cursor) {
    if (grouping.length || input.cursor.length > 8192 || !/^[A-Za-z0-9_-]+$/.test(input.cursor))
      throw new DomainError('invalid');
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8'));
    } catch {
      throw new DomainError('invalid');
    }
    const cursor = parse(cursorSchema, decoded);
    if (
      cursor.scope !== context ||
      cursor.keys.length !== order.length ||
      order.some((s, i) => typeof cursor.keys[i] !== (s.cast === 'int' ? 'number' : 'string'))
    )
      throw new DomainError('invalid');
    const previous = order.map((s, i) => `${query.parameter(cursor.keys[i])}::${s.cast}`);
    const id = query.parameter(cursor.id);
    const equals = order.map((s, i) => `(${s.sql})=${previous[i]}`);
    const after = order.map(
      (s, i) =>
        `(${[...equals.slice(0, i), `(${s.sql})${s.direction === 'asc' ? '>' : '<'}${previous[i]}`].join(' and ')})`,
    );
    after.push(`(${[...equals, `w.id>${id}::uuid`].join(' and ')})`);
    query.where.push(`(${after.join(' or ')})`);
  }
  const by = [...order.map((s) => `(${s.sql}) ${s.direction}`), 'w.id asc'].join(',');
  const sortColumns = order.map((s, i) => `, (${s.sql}) as "k${i}"`).join('');
  const encodeCursor = (last: { id: Id } & Record<`k${number}`, string | number>) =>
    Buffer.from(JSON.stringify({ scope: context, id: last.id, keys: order.map((_, i) => last[`k${i}`]) })).toString(
      'base64url',
    );
  const map = (row: TableRowDb & Record<`k${number}`, string | number>) => {
    const clean: TableRowDb & Partial<Record<`k${number}`, string | number>> = { ...row };
    order.forEach((_, i) => {
      delete clean[`k${i}`];
    });
    return toBaseTableRow(clean);
  };

  if (hierarchyFlat) {
    const rootRows = (
      await db.query<TableRowDb & Record<`k${number}`, string | number>>(
        `with matching as (
          select w.id from ${tableRowFrom} where ${baseWhere.join(' and ')}
        )
        select ${tableRowSelect}${sortColumns} from ${tableRowFrom}
        where ${query.where.join(' and ')}
          and (w.parent_id is null or not exists (select 1 from matching mp where mp.id=w.parent_id))
        order by ${by} limit ${pageSize + 1}`,
        query.params,
      )
    ).rows;
    const pageRoots = rootRows.slice(0, pageSize);
    const last = pageRoots.at(-1);
    const nextCursor = last && rootRows.length > pageSize ? encodeCursor(last) : null;
    const mappedRoots = pageRoots.map(map);
    const rootIds = mappedRoots.map((row) => row.id);
    const childRows =
      rootIds.length > 0
        ? (
            await db.query<TableRowDb>(
              `select ${tableRowSelect} from ${tableRowFrom}
              where ${[...baseWhere, `w.parent_id=any($${baseParams.length + 1}::uuid[])`].join(' and ')}
              order by ${by}`,
              [...baseParams, rootIds],
            )
          ).rows.map(toBaseTableRow)
        : [];
    const [hydratedAll, summary] = await Promise.all([
      hydrateRowsRaw(projectId, [...mappedRoots, ...childRows]),
      queryTableSummaryInScope(tableRowFrom, baseWhere, baseParams),
    ]);
    const hydratedRoots = hydratedAll.slice(0, mappedRoots.length);
    const hydratedChildren = hydratedAll.slice(mappedRoots.length);
    const childrenByParent = new Map<Id, TableRow[]>();
    for (const child of hydratedChildren) {
      if (!child.parentId) continue;
      const bucket = childrenByParent.get(child.parentId) ?? [];
      bucket.push({ ...child, depth: 1 });
      childrenByParent.set(child.parentId, bucket);
    }
    const items: TableRow[] = [];
    for (const root of hydratedRoots) {
      items.push({ ...root, depth: 0 });
      const children = childrenByParent.get(root.id);
      if (children) items.push(...children);
    }
    return { kind: 'flat', items, nextCursor, summary };
  }

  const rows = (
    await db.query<TableRowDb & Record<`k${number}`, string | number>>(
      `select ${tableRowSelect}${sortColumns} from ${tableRowFrom}
    where ${query.where.join(' and ')} order by ${by} limit ${grouping.length ? groupLimit + 1 : pageSize + 1}`,
      query.params,
    )
  ).rows;
  if (grouping.length) {
    if (rows.length > groupLimit) return { kind: 'group_limit' };
    const hydrated = await hydrateRowsRaw(projectId, rows.map(map));
    const grouped = groupRows(hydrated, grouping, defs);
    return {
      kind: 'grouped',
      groups: layout === 'hierarchy' ? applyHierarchyToGroups(grouped) : grouped,
      summary: computeRowGroupSummary(hydrated),
    };
  }
  const page = rows.slice(0, pageSize);
  const last = page.at(-1);
  const nextCursor = last && rows.length > pageSize ? encodeCursor(last) : null;
  const [items, summary] = await Promise.all([
    hydrateRowsRaw(projectId, page.map(map)),
    queryTableSummaryInScope(tableRowFrom, baseWhere, baseParams),
  ]);
  return { kind: 'flat', items, nextCursor, summary };
}

export async function allMatchingRows(
  actor: Actor,
  projectId: Id,
  scope: Scope,
  input: QueryInputBase,
): Promise<TableRow[]> {
  const { config, query } = await prepareTableQuery(actor, projectId, scope, input);
  const order = [...config.sort.map((s) => `(${sortSql(s.key, s.direction).sql}) ${s.direction}`), 'w.id asc'].join(
    ',',
  );
  const baseRows = (
    await db.query<TableRowDb>(
      `select ${tableRowSelect} from ${tableRowFrom}
    where ${query.where.join(' and ')} order by ${order}`,
      query.params,
    )
  ).rows.map(toBaseTableRow);
  return hydrateRows(actor, projectId, baseRows);
}
