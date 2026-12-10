import { emptyTableSummary, roundSummaryDays, type TableSummary } from '@/shared/table-summary';
import { db } from '../db';

type TableSummaryRow = {
  totalCount: number;
  estimateDaysSum: string | number;
  estimateDaysCount: number;
  dedupedParentCount: number;
};

/**
 * Aggregates Leaf-First total count and estimate-day summary across the entire
 * filtered scope (ignoring pagination cursor) using a single CTE SQL query.
 */
export async function queryTableSummaryInScope(
  tableRowFrom: string,
  baseWhere: readonly string[],
  baseParams: readonly unknown[],
): Promise<TableSummary> {
  const whereClause = baseWhere.length > 0 ? `where ${baseWhere.join(' and ')}` : '';
  const {
    rows: [row],
  } = await db.query<TableSummaryRow>(
    `with matched as (
      select w.id, w.parent_id, w.estimate_days
      from ${tableRowFrom}
      ${whereClause}
    )
    select
      count(*)::int as "totalCount",
      coalesce(sum(case when not exists (select 1 from matched c where c.parent_id = m.id) then m.estimate_days else null end), 0) as "estimateDaysSum",
      count(*) filter (where m.estimate_days is not null and not exists (select 1 from matched c where c.parent_id = m.id))::int as "estimateDaysCount",
      count(*) filter (where m.estimate_days is not null and exists (select 1 from matched c where c.parent_id = m.id))::int as "dedupedParentCount"
    from matched m`,
    [...baseParams],
  );
  if (!row) return { ...emptyTableSummary };
  return {
    totalCount: Number(row.totalCount ?? 0),
    estimateDaysSum: roundSummaryDays(Number(row.estimateDaysSum ?? 0)),
    estimateDaysCount: Number(row.estimateDaysCount ?? 0),
    dedupedParentCount: Number(row.dedupedParentCount ?? 0),
  };
}
