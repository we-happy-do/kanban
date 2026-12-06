import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  DomainError,
  idSchema,
  itemTypeSchema,
  parse,
  prioritySchema,
  type Actor,
  type Id,
  type Scope,
  type StatusColor,
} from '../contracts';
import { db } from '../db';
import { requireProject } from '../projects/access';
import { listCustomFields, loadItemFieldValues, MAX_ENABLED_CUSTOM_FIELDS } from '../work-items/custom-fields';
import { loadHierarchySummaries, type ItemProgress } from '../work-items/hierarchy';
import { requireScope } from '../work-items/settings';
import { arrangeLeafHierarchy } from '../../ui/table/hierarchy';
import {
  parseCustomFieldKey,
  resolveEffectiveViewConfig,
  type CustomFieldColumnKey,
} from '../../ui/workspace/custom-field-view';
import {
  scopeId,
  toWorkItem,
  workItemFrom,
  workItemSelect,
  type CustomFieldDef,
  type CustomFieldValue,
  type WorkItem,
  type WorkItemRow,
} from '../work-items/types';
import {
  appendQuickFilterClauses,
  normalizeQuickFilters,
  quickFilterSchema,
  type QuickFilterKey,
} from './quick-filters';

export const columnKeys = [
  'number',
  'title',
  'status',
  'assignee',
  'type',
  'priority',
  'startDate',
  'dueDate',
  'estimateDays',
] as const;
export type BuiltinColumnKey = (typeof columnKeys)[number];
export type ColumnKey = BuiltinColumnKey | CustomFieldColumnKey;
export const groupKeys = ['status', 'assignee', 'type', 'priority'] as const;
export type BuiltinGroupKey = (typeof groupKeys)[number];
export type GroupKey = BuiltinGroupKey | CustomFieldColumnKey;

const customFieldKeySchema: z.ZodType<CustomFieldColumnKey> = z.string().transform((value, ctx) => {
  const id = parseCustomFieldKey(value);
  if (!id) {
    ctx.addIssue({ code: 'custom', message: 'Invalid custom field key' });
    return z.NEVER;
  }
  return `cf:${id}` as CustomFieldColumnKey;
});
const columnKeySchema: z.ZodType<ColumnKey> = z.union([z.enum(columnKeys), customFieldKeySchema]);
const groupKeySchema: z.ZodType<GroupKey> = z.union([z.enum(groupKeys), customFieldKeySchema]);

const filtersSchema = z.object({
  statusIds: z.array(idSchema).max(200).optional(),
  assignees: z
    .array(z.union([idSchema, z.literal('unassigned')]))
    .max(200)
    .optional(),
  types: z.array(itemTypeSchema).max(3).optional(),
  priorities: z.array(prioritySchema).max(4).optional(),
  customFields: z.record(idSchema, z.array(idSchema).max(200)).optional(),
});
const unique = (values: string[]) => new Set(values).size === values.length;
export const viewConfigSchema = z.object({
  filters: filtersSchema,
  columns: z
    .array(columnKeySchema)
    .min(1)
    .max(columnKeys.length + MAX_ENABLED_CUSTOM_FIELDS)
    .refine(unique)
    .refine((c) => c.includes('title')),
  groupBy: z.array(groupKeySchema).max(3).refine(unique),
  sort: z
    .array(z.object({ key: z.enum(columnKeys), direction: z.enum(['asc', 'desc']) }))
    .max(columnKeys.length)
    .refine((xs) => unique(xs.map((x) => x.key))),
  titlePinned: z.boolean(),
});
export type Filters = z.infer<typeof filtersSchema>;
export type ViewConfig = z.infer<typeof viewConfigSchema>;
export type SortKey = ViewConfig['sort'][number];
export const defaultView: ViewConfig = {
  filters: {},
  columns: [...columnKeys],
  groupBy: [],
  sort: [{ key: 'number', direction: 'asc' }],
  titlePinned: false,
};
export function configFromQuery(raw?: string): ViewConfig | null {
  if (typeof raw !== 'string' || !raw || raw.length > 16_384) return null;
  try {
    return viewConfigSchema.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}
export const groupLimit = 1000;
export const pageSize = 50;
export const priorityRank = { low: 1, normal: 2, high: 3, urgent: 4 };

export type TableRow = WorkItem & {
  statusName: string;
  statusColor: StatusColor | null;
  statusPosition: number;
  assigneeName: string | null;
  assigneeActive: boolean | null;
  parentNumber: number | null;
  parentArchived: boolean;
  childProgress: ItemProgress | null;
  customFields: Record<Id, CustomFieldValue>;
  depth: 0 | 1;
};
type TableRowDb = WorkItemRow &
  Pick<TableRow, 'statusName' | 'statusColor' | 'statusPosition' | 'assigneeName' | 'assigneeActive'>;
type Groupable = Pick<
  TableRow,
  'statusId' | 'statusName' | 'statusPosition' | 'assigneeId' | 'assigneeName' | 'priority' | 'type'
> & { customFields?: Record<Id, CustomFieldValue> };
export type RowGroup<T> = { key: string; label: string; count: number; children: RowGroup<T>[]; rows: T[] };
export type TableResult =
  | { kind: 'group_limit' }
  | { kind: 'grouped'; groups: RowGroup<TableRow>[] }
  | { kind: 'flat'; items: TableRow[]; nextCursor: string | null };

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
        sql:
          direction === 'asc'
            ? "coalesce(w.start_date::text,'9999-12-31')"
            : "coalesce(w.start_date::text,'0000-01-01')",
        cast: 'text',
      };
    case 'dueDate':
      return {
        sql:
          direction === 'asc' ? "coalesce(w.due_date::text,'9999-12-31')" : "coalesce(w.due_date::text,'0000-01-01')",
        cast: 'text',
      };
    case 'estimateDays':
      return {
        sql:
          direction === 'asc'
            ? 'coalesce(round(w.estimate_days*100)::int,2147483647)'
            : 'coalesce(round(w.estimate_days*100)::int,-1)',
        cast: 'int',
      };
  }
}
export const tableRowSelect = `${workItemSelect},s.name as "statusName",s.color as "statusColor",s.position as "statusPosition",a.display_name as "assigneeName",
  case when a.id is not null then m.exited_at is null and a.disabled_at is null end as "assigneeActive"`;
export const tableRowFrom = `${workItemFrom} join projects p on p.id=w.project_id
  left join project_members m on m.project_id=w.project_id and m.user_id=w.assignee_id left join accounts a on a.id=m.user_id`;

export async function matchingSql(
  actor: Actor,
  projectId: Id,
  scope: Scope,
  input: {
    filters: Filters;
    search?: string;
    archived?: boolean;
    quickFilters?: readonly QuickFilterKey[];
    defs?: readonly CustomFieldDef[];
  },
) {
  await requireProject(actor, projectId, 'read');
  await requireScope(projectId, scope);
  const parsedFilters = parse(filtersSchema, input.filters);
  const defs = input.defs ?? (await listCustomFields(actor, projectId));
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
    const cleanedCustom: Record<Id, Id[]> = {};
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
  if (filters.customFields) {
    for (const [fieldId, optionIds] of Object.entries(filters.customFields)) {
      const def = enabledSelectDefs.get(fieldId.toLowerCase());
      if (!def || optionIds.length === 0) continue;
      const fieldParam = parameter(def.id);
      const optionsParam = parameter(optionIds);
      if (def.fieldType === 'single_select') {
        where.push(
          `exists (select 1 from work_item_field_values v where v.project_id=$1 and v.item_id=w.id and v.field_id=${fieldParam}::uuid and (v.value_json #>> '{}')=any(${optionsParam}::text[]))`,
        );
      } else {
        where.push(
          `exists (select 1 from work_item_field_values v where v.project_id=$1 and v.item_id=w.id and v.field_id=${fieldParam}::uuid and v.value_json ?| ${optionsParam}::text[])`,
        );
      }
    }
  }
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

async function hydrateRows(actor: Actor, projectId: Id, rows: TableRow[]): Promise<TableRow[]> {
  if (rows.length === 0) return rows;
  const itemIds = rows.map((row) => row.id);
  const [summaries, fieldValues] = await Promise.all([
    loadHierarchySummaries(actor, projectId, itemIds),
    loadItemFieldValues(actor, projectId, itemIds),
  ]);
  return rows.map((row) => {
    const summary = summaries.get(row.id);
    return {
      ...row,
      parentNumber: summary?.parentNumber ?? null,
      parentArchived: summary?.parentArchived ?? false,
      childProgress: summary?.childProgress ?? null,
      customFields: fieldValues.get(row.id) ?? {},
      depth: 0,
    };
  });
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
  input: {
    config: ViewConfig;
    search?: string;
    archived?: boolean;
    quickFilters?: readonly QuickFilterKey[];
    cursor?: string;
    layout?: 'flat' | 'hierarchy';
    isDefaultView?: boolean;
  },
): Promise<TableResult> {
  const rawConfig = parse(viewConfigSchema, input.config);
  const defs = await listCustomFields(actor, projectId);
  const config = resolveEffectiveViewConfig(rawConfig, defs, input.isDefaultView ?? false);
  const query = await matchingSql(actor, projectId, scope, {
    filters: config.filters,
    search: input.search,
    archived: input.archived,
    quickFilters: input.quickFilters,
    defs,
  });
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
    const nextCursor =
      last && rootRows.length > pageSize
        ? Buffer.from(
            JSON.stringify({ scope: context, id: last.id, keys: order.map((_, i) => last[`k${i}`]) }),
          ).toString('base64url')
        : null;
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
    const hydratedAll = await hydrateRows(actor, projectId, [...mappedRoots, ...childRows]);
    const hydratedRoots = hydratedAll.slice(0, mappedRoots.length);
    const hydratedChildren = hydratedAll.slice(mappedRoots.length);
    const childrenByParent = new Map<Id, TableRow[]>();
    for (const child of hydratedChildren) {
      if (!child.parentId) continue;
      let bucket = childrenByParent.get(child.parentId);
      if (!bucket) {
        bucket = [];
        childrenByParent.set(child.parentId, bucket);
      }
      bucket.push({ ...child, depth: 1 });
    }
    const items: TableRow[] = [];
    for (const root of hydratedRoots) {
      items.push({ ...root, depth: 0 });
      const children = childrenByParent.get(root.id);
      if (children) items.push(...children);
    }
    return { kind: 'flat', items, nextCursor };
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
    const hydrated = await hydrateRows(actor, projectId, rows.map(map));
    const grouped = groupRows(hydrated, grouping, defs);
    return { kind: 'grouped', groups: layout === 'hierarchy' ? applyHierarchyToGroups(grouped) : grouped };
  }
  const page = rows.slice(0, pageSize);
  const last = page.at(-1);
  const nextCursor =
    last && rows.length > pageSize
      ? Buffer.from(JSON.stringify({ scope: context, id: last.id, keys: order.map((_, i) => last[`k${i}`]) })).toString(
          'base64url',
        )
      : null;
  const items = await hydrateRows(actor, projectId, page.map(map));
  return { kind: 'flat', items, nextCursor };
}

export async function allMatchingRows(
  actor: Actor,
  projectId: Id,
  scope: Scope,
  input: {
    config: ViewConfig;
    search?: string;
    archived?: boolean;
    quickFilters?: readonly QuickFilterKey[];
    isDefaultView?: boolean;
    defs?: readonly CustomFieldDef[];
  },
): Promise<TableRow[]> {
  const rawConfig = parse(viewConfigSchema, input.config);
  const defs = input.defs ?? (await listCustomFields(actor, projectId));
  const config = resolveEffectiveViewConfig(rawConfig, defs, input.isDefaultView ?? false);
  const query = await matchingSql(actor, projectId, scope, {
    filters: config.filters,
    search: input.search,
    archived: input.archived,
    quickFilters: input.quickFilters,
    defs,
  });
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
  if (baseRows.length === 0) return baseRows;
  const fieldValues = await loadItemFieldValues(
    actor,
    projectId,
    baseRows.map((row) => row.id),
  );
  return baseRows.map((row) => ({ ...row, customFields: fieldValues.get(row.id) ?? {} }));
}
