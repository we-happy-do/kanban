import type { Id } from '@/shared/contracts';
import type { TableRow } from '@/server/views/queries';

/**
 * Arranges a single leaf group's rows into a two-level parent/child visual order.
 * Children whose parent appears in the same leaf slice are nested directly under
 * their parent with `depth: 1` (preserving their relative sort order). Children
 * whose parent is absent stay at `depth: 0` with `parentNumber` preserved so the
 * UI can render a cross-group / orphan parent chip.
 */
export function arrangeLeafHierarchy(rows: readonly TableRow[]): TableRow[] {
  if (rows.length === 0) return [];
  const presentIds = new Set<Id>(rows.map((row) => row.id));
  const childrenByParent = new Map<Id, TableRow[]>();
  const topLevel: TableRow[] = [];

  for (const row of rows) {
    if (row.parentId !== null && presentIds.has(row.parentId)) {
      let bucket = childrenByParent.get(row.parentId);
      if (!bucket) {
        bucket = [];
        childrenByParent.set(row.parentId, bucket);
      }
      bucket.push(row);
    } else {
      topLevel.push(row);
    }
  }

  const ordered: TableRow[] = [];
  for (const row of topLevel) {
    ordered.push({ ...row, depth: 0 });
    const children = childrenByParent.get(row.id);
    if (children) {
      for (const child of children) {
        ordered.push({ ...child, depth: 1 });
      }
    }
  }
  return ordered;
}
