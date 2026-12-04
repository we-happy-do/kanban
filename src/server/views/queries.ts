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
import { requireScope } from '../work-items/settings';
import {
  scopeId,
  toWorkItem,
  workItemFrom,
  workItemSelect,
  type WorkItem,
  type WorkItemRow,
} from '../work-items/types';
import {
  appendQuickFilterClauses,
  normalizeQuickFilters,
  quickFilterSchema,
  type QuickFilterKey,
} from './quick-filters';

export const columnKeys = ['number', 'title', 'status', 'assignee', 'type', 'priority', 'dueDate'] as const;
export type ColumnKey = (typeof columnKeys)[number];
export const groupKeys = ['status', 'assignee', 'type', 'priority'] as const;
export type GroupKey = (typeof groupKeys)[number];
const filtersSchema = z.object({
  statusIds: z.array(idSchema).max(200).optional(),
  assignees: z
    .array(z.union([idSchema, z.literal('unassigned')]))
    .max(200)
    .optional(),
  types: z.array(itemTypeSchema).max(3).optional(),
  priorities: z.array(prioritySchema).max(4).optional(),
});
const unique = (values: string[]) => new Set(values).size === values.length;
export const viewConfigSchema = z.object({
  filters: filtersSchema,
  columns: z
    .array(z.enum(columnKeys))
    .min(1)
    .max(columnKeys.length)
    .refine(unique)
    .refine((c) => c.includes('title')),
  groupBy: z.array(z.enum(groupKeys)).max(3).refine(unique),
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
};
type TableRowDb = WorkItemRow &
  Pick<TableRow, 'statusName' | 'statusColor' | 'statusPosition' | 'assigneeName' | 'assigneeActive'>;
type Groupable = Pick<
  TableRow,
  'statusId' | 'statusName' | 'statusPosition' | 'assigneeId' | 'assigneeName' | 'priority' | 'type'
>;
export type RowGroup<T> = { key: string; label: string; count: number; children: RowGroup<T>[]; rows: T[] };
export type TableResult =
  | { kind: 'group_limit' }
  | { kind: 'grouped'; groups: RowGroup<TableRow>[] }
  | { kind: 'flat'; items: TableRow[]; nextCursor: string | null };

export function groupRows<T extends Groupable>(rows: T[], keys: readonly GroupKey[]): RowGroup<T>[] {
  const [key, ...rest] = keys;
  if (!key) return [];
  const groups = new Map<string, { label: string; order: number; rows: T[] }>();
  for (const row of rows) {
    const [value, label, order] =
      key === 'status'
        ? ([row.statusId, row.statusName, row.statusPosition] as const)
        : key === 'assignee'
          ? ([row.assigneeId ?? 'unassigned', row.assigneeName ?? '未分配', row.assigneeId ? 0 : 1] as const)
          : key === 'priority'
            ? ([
                row.priority,
                { low: '低', normal: '普通', high: '高', urgent: '紧急' }[row.priority],
                -priorityRank[row.priority],
              ] as const)
            : ([
                row.type,
                { task: '任务', requirement: '需求', defect: '缺陷' }[row.type],
                itemTypeSchema.options.indexOf(row.type),
              ] as const);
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
      children: rest.length ? groupRows(g.rows, rest) : [],
      rows: rest.length ? [] : g.rows,
    }));
}

export const prioritySql = "case w.priority when 'urgent' then 4 when 'high' then 3 when 'normal' then 2 else 1 end";
const sorts: Record<ColumnKey, { sql: string; cast: 'text' | 'int' }> = {
  number: { sql: 'w.number', cast: 'int' },
  title: { sql: 'lower(w.title)', cast: 'text' },
  status: { sql: 's.position', cast: 'int' },
  assignee: { sql: "coalesce(lower(a.display_name),'')", cast: 'text' },
  type: { sql: 'w.type', cast: 'text' },
  priority: { sql: prioritySql, cast: 'int' },
  dueDate: { sql: "coalesce(w.due_date::text,'9999-12-31')", cast: 'text' },
};
export const tableRowSelect = `${workItemSelect},s.name as "statusName",s.color as "statusColor",s.position as "statusPosition",a.display_name as "assigneeName",
  case when a.id is not null then m.exited_at is null and a.disabled_at is null end as "assigneeActive"`;
export const tableRowFrom = `${workItemFrom} join projects p on p.id=w.project_id
  left join project_members m on m.project_id=w.project_id and m.user_id=w.assignee_id left join accounts a on a.id=m.user_id`;

export async function matchingSql(
  actor: Actor,
  projectId: Id,
  scope: Scope,
  input: { filters: Filters; search?: string; archived?: boolean; quickFilters?: readonly QuickFilterKey[] },
) {
  await requireProject(actor, projectId, 'read');
  await requireScope(projectId, scope);
  const filters = parse(filtersSchema, input.filters);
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
  appendQuickFilterClauses(where, parameter, actor, quickFilters);
  if (search) {
    const term = parameter(`%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    where.push(`(w.title ilike ${term} or (p.code || '-' || w.number::text) ilike ${term})`);
  }
  return { where, params, parameter, filters, search, quickFilters };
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
  },
): Promise<TableResult> {
  const config = parse(viewConfigSchema, input.config);
  const query = await matchingSql(actor, projectId, scope, {
    filters: config.filters,
    search: input.search,
    archived: input.archived,
    quickFilters: input.quickFilters,
  });
  const grouping = input.archived ? [] : config.groupBy;
  const context = createHash('sha256')
    .update(
      JSON.stringify([
        projectId,
        scopeId(scope),
        !!input.archived,
        query.filters,
        query.search,
        query.quickFilters,
        config.sort,
      ]),
    )
    .digest('hex');
  const order = config.sort.map((s) => ({ ...sorts[s.key], direction: s.direction }));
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
  const rows = (
    await db.query<TableRowDb & Record<`k${number}`, string | number>>(
      `select ${tableRowSelect}${sortColumns} from ${tableRowFrom}
    where ${query.where.join(' and ')} order by ${by} limit ${grouping.length ? groupLimit + 1 : pageSize + 1}`,
      query.params,
    )
  ).rows;
  const map = (row: (typeof rows)[number]) => {
    const clean: TableRowDb & Partial<Record<`k${number}`, string | number>> = { ...row };
    order.forEach((_, i) => {
      delete clean[`k${i}`];
    });
    return toWorkItem(clean) as TableRow;
  };
  if (grouping.length)
    return rows.length > groupLimit
      ? { kind: 'group_limit' }
      : { kind: 'grouped', groups: groupRows(rows.map(map), grouping) };
  const page = rows.slice(0, pageSize);
  const last = page.at(-1);
  const nextCursor =
    last && rows.length > pageSize
      ? Buffer.from(JSON.stringify({ scope: context, id: last.id, keys: order.map((_, i) => last[`k${i}`]) })).toString(
          'base64url',
        )
      : null;
  return { kind: 'flat', items: page.map(map), nextCursor };
}

export async function allMatchingRows(
  actor: Actor,
  projectId: Id,
  scope: Scope,
  input: { config: ViewConfig; search?: string; archived?: boolean; quickFilters?: readonly QuickFilterKey[] },
): Promise<TableRow[]> {
  const config = parse(viewConfigSchema, input.config);
  const query = await matchingSql(actor, projectId, scope, {
    filters: config.filters,
    search: input.search,
    archived: input.archived,
    quickFilters: input.quickFilters,
  });
  const order = [...config.sort.map((s) => `(${sorts[s.key].sql}) ${s.direction}`), 'w.id asc'].join(',');
  return (
    await db.query<TableRowDb>(
      `select ${tableRowSelect} from ${tableRowFrom}
    where ${query.where.join(' and ')} order by ${order}`,
      query.params,
    )
  ).rows.map((row) => toWorkItem(row) as TableRow);
}
