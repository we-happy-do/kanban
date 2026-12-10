import type { Id } from './contracts';
import type { TableRow } from './view-config';

export type TableSummary = {
  totalCount: number;
  estimateDaysSum: number;
  estimateDaysCount: number;
  dedupedParentCount: number;
};

export type SummaryRow = Pick<TableRow, 'id'> & Partial<Pick<TableRow, 'parentId' | 'estimateDays'>>;

export const emptyTableSummary: TableSummary = {
  totalCount: 0,
  estimateDaysSum: 0,
  estimateDaysCount: 0,
  dedupedParentCount: 0,
};

/** Rounds a day sum to 2 decimal places while normalizing `-0` to `0`. */
export function roundSummaryDays(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Computes Leaf-First summary counts and estimate-day sums for a row set.
 * Parents with at least one child inside the same set are excluded from `estimateDaysSum`
 * and counted in `dedupedParentCount` when they have a numeric estimate.
 */
export function computeRowGroupSummary(
  rows: readonly (Pick<TableRow, 'id' | 'parentId' | 'estimateDays'> | SummaryRow)[],
): TableSummary {
  if (rows.length === 0) return { ...emptyTableSummary };
  const rowIds = new Set<Id>(rows.map((row) => row.id));
  const idsWithChild = new Set<Id>();
  for (const row of rows) {
    const parentId = row.parentId ?? null;
    if (parentId !== null && parentId !== row.id && rowIds.has(parentId)) {
      idsWithChild.add(parentId);
    }
  }

  let rawSum = 0;
  let estimateDaysCount = 0;
  let dedupedParentCount = 0;
  for (const row of rows) {
    const est = row.estimateDays ?? null;
    if (typeof est !== 'number' || !Number.isFinite(est)) continue;
    if (idsWithChild.has(row.id)) {
      dedupedParentCount += 1;
    } else {
      rawSum += est;
      estimateDaysCount += 1;
    }
  }

  return {
    totalCount: rows.length,
    estimateDaysSum: roundSummaryDays(rawSum),
    estimateDaysCount,
    dedupedParentCount,
  };
}
