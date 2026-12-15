import { z } from 'zod';
import { idSchema, parse, type Id } from '@/shared/contracts';
import { emptyTableSummary, roundSummaryDays, type TableSummary } from '@/shared/table-summary';
import type { TableRow } from '@/shared/view-config';
import type { CustomFieldValue, ItemProgress } from '@/shared/work-item-types';
import { db } from '../db';

export type HydratedRowExtra = {
  parentNumber: number | null;
  parentArchived: boolean;
  childProgress: ItemProgress | null;
  hasActiveChildren: boolean;
  activeChildEstimateSum: number | null;
  customFields: Record<Id, CustomFieldValue>;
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

/**
 * Loads hierarchy summaries and custom field values for a page of work items
 * in a single PostgreSQL round-trip (caller must already verify project read access).
 */
export async function loadRowHydrationRaw(projectId: Id, itemIds: readonly Id[]): Promise<Map<Id, HydratedRowExtra>> {
  const uniqueIds = [...new Set(itemIds)];
  if (uniqueIds.length === 0) return new Map();
  const validIds = parse(z.array(idSchema), uniqueIds);

  const { rows } = await db.query<HydrateRowDb>(
    `with target as (
       select w.id, w.parent_id
       from work_items w
       where w.project_id=$1 and w.id=any($2::uuid[])
     ),
     child_stats as (
       select c.parent_id as id,
              count(*) filter (where s.category='completed')::int as completed,
              count(*)::int as total,
              case
                when count(c.estimate_days) > 0 then round(sum(coalesce(c.estimate_days, 0))::numeric, 2)
                else null
              end as "estimateSum"
       from work_items c
       join statuses s on s.project_id=c.project_id and s.id=c.status_id
       where c.project_id=$1 and c.parent_id=any($2::uuid[]) and c.archived_at is null
       group by c.parent_id
     ),
     field_vals as (
       select fv.item_id as id, jsonb_object_agg(fv.field_id::text, fv.value_json) as vals
       from work_item_field_values fv
       where fv.project_id=$1 and fv.item_id=any($2::uuid[])
       group by fv.item_id
     )
     select t.id,
            p.number as "parentNumber",
            (p.archived_at is not null) as "parentArchived",
            coalesce(cs.completed, 0) as completed,
            coalesce(cs.total, 0) as total,
            cs."estimateSum",
            coalesce(fv.vals, '{}'::jsonb) as "customFields"
     from target t
     left join work_items p on p.project_id=$1 and p.id=t.parent_id
     left join child_stats cs on cs.id=t.id
     left join field_vals fv on fv.id=t.id`,
    [projectId, validIds],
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

export type HierarchyFlatQueryInput<TRowDb> = {
  tableRowSelect: string;
  tableRowFrom: string;
  baseWhere: readonly string[];
  where: readonly string[];
  params: readonly unknown[];
  by: string;
  sortColumns: string;
  nullSortColumns: string;
  pageSize: number;
  mapBase: (row: TRowDb & Record<`k${number}`, string | number>) => TableRow;
  encodeCursor: (last: { id: Id } & Record<`k${number}`, string | number>) => string;
};

/**
 * Executes the hierarchy-flat table query (roots + matching children + inline
 * parent/child stats + custom field values) in a single PostgreSQL round-trip.
 */
export async function queryHierarchyFlatPage<TRowDb extends { id: Id }>(
  input: HierarchyFlatQueryInput<TRowDb>,
): Promise<{ items: TableRow[]; nextCursor: string | null; summary: TableSummary | null }> {
  type CombinedRow = TRowDb &
    Record<`k${number}`, string | number> & {
      _isChild: number;
      _ord: string | number;
      _parentNumber: number | null;
      _parentArchived: boolean;
      _childCompleted: number;
      _childTotal: number;
      _childEstimateSum: string | number | null;
      _customFields: Record<Id, CustomFieldValue>;
      _summary: {
        totalCount: number;
        estimateDaysSum: string | number;
        estimateDaysCount: number;
        dedupedParentCount: number;
      } | null;
    };
  const { tableRowSelect, tableRowFrom, baseWhere, where, params, by, sortColumns, nullSortColumns, pageSize } = input;
  const { rows: combined } = await db.query<CombinedRow>(
    `with matching as (select w.id, w.parent_id, w.estimate_days from ${tableRowFrom} where ${baseWhere.join(' and ')}),
    summary_agg as (
      select json_build_object(
        'totalCount', count(*)::int,
        'estimateDaysSum', coalesce(sum(case when not exists (select 1 from matching c where c.parent_id = m.id) then m.estimate_days else null end), 0),
        'estimateDaysCount', count(*) filter (where m.estimate_days is not null and not exists (select 1 from matching c where c.parent_id = m.id))::int,
        'dedupedParentCount', count(*) filter (where m.estimate_days is not null and exists (select 1 from matching c where c.parent_id = m.id))::int
      ) as data
      from matching m
    ),
    roots as (
      select ${tableRowSelect}${sortColumns}, row_number() over (order by ${by}) as "_ord"
      from ${tableRowFrom}
      where ${where.join(' and ')} and (w.parent_id is null or not exists (select 1 from matching mp where mp.id=w.parent_id))
      order by ${by} limit ${pageSize + 1}
    ),
    children as (
      select ${tableRowSelect}${nullSortColumns}, row_number() over (order by ${by}) as "_ord"
      from ${tableRowFrom}
      where ${baseWhere.join(' and ')} and w.parent_id in (select id from roots where "_ord" <= ${pageSize})
      order by ${by}
    ),
    all_rows as (
      select 0 as "_isChild", r.* from roots r union all select 1 as "_isChild", c.* from children c
    ),
    child_stats as (
      select c.parent_id as id, count(*) filter (where cs.category='completed')::int as completed, count(*)::int as total,
        case when count(c.estimate_days) > 0 then round(sum(coalesce(c.estimate_days, 0))::numeric, 2) else null end as "estimateSum"
      from work_items c join statuses cs on cs.project_id=c.project_id and cs.id=c.status_id
      where c.project_id=$1 and c.parent_id in (select id from all_rows) and c.archived_at is null group by c.parent_id
    ),
    field_vals as (
      select fv.item_id as id, jsonb_object_agg(fv.field_id::text, fv.value_json) as vals
      from work_item_field_values fv where fv.project_id=$1 and fv.item_id in (select id from all_rows) group by fv.item_id
    )
    select ar.*, pw.number as "_parentNumber", (pw.archived_at is not null) as "_parentArchived",
      coalesce(cs.completed, 0) as "_childCompleted", coalesce(cs.total, 0) as "_childTotal",
      cs."estimateSum" as "_childEstimateSum", coalesce(fv.vals, '{}'::jsonb) as "_customFields",
      (select data from summary_agg) as "_summary"
    from all_rows ar
    left join work_items pw on pw.project_id=$1 and pw.id=ar."parentId"
    left join child_stats cs on cs.id=ar.id
    left join field_vals fv on fv.id=ar.id
    order by ar."_isChild" asc, ar."_ord" asc`,
    [...params],
  );
  const rawSummary = combined[0]?._summary;
  const summary: TableSummary | null = rawSummary
    ? {
        totalCount: Number(rawSummary.totalCount ?? 0),
        estimateDaysSum: roundSummaryDays(Number(rawSummary.estimateDaysSum ?? 0)),
        estimateDaysCount: Number(rawSummary.estimateDaysCount ?? 0),
        dedupedParentCount: Number(rawSummary.dedupedParentCount ?? 0),
      }
    : null;
  const toHydrated = (row: CombinedRow): TableRow => {
    const {
      _parentNumber,
      _parentArchived,
      _childCompleted,
      _childTotal,
      _childEstimateSum,
      _customFields,
      _summary: _ignoredSummary,
      ...rest
    } = row;
    void _ignoredSummary;
    const base = input.mapBase(rest as unknown as TRowDb & Record<`k${number}`, string | number>);
    const estimateRolledUp = _childTotal > 0;
    return {
      ...base,
      estimateDays: estimateRolledUp
        ? _childEstimateSum === null
          ? null
          : Number(_childEstimateSum)
        : base.estimateDays,
      estimateRolledUp,
      parentNumber: _parentNumber ?? null,
      parentArchived: Boolean(_parentArchived),
      childProgress: estimateRolledUp ? { completed: _childCompleted, total: _childTotal } : null,
      customFields: _customFields ?? {},
      depth: 0,
    };
  };
  const rootRows = combined.filter((r) => r._isChild === 0);
  const pageRoots = rootRows.slice(0, pageSize);
  const last = pageRoots.at(-1);
  const nextCursor = last && rootRows.length > pageSize ? input.encodeCursor(last) : null;
  const hydratedRoots = pageRoots.map(toHydrated);
  const hydratedChildren = combined.filter((r) => r._isChild === 1).map(toHydrated);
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
  return { items, nextCursor, summary: combined.length === 0 ? { ...emptyTableSummary } : summary };
}
