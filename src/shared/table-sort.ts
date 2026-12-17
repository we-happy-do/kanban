import { columnKeys, defaultView, type BuiltinColumnKey, type ColumnKey, type SortKey } from './view-config';

const sortableColumnSet = new Set<string>(columnKeys);

export function isSortableColumn(column: ColumnKey): column is BuiltinColumnKey {
  return sortableColumnSet.has(column);
}

/**
 * Computes the next multi-column sort configuration after clicking a sortable column header.
 *
 * - Normal click (`multi === false`):
 *   - Unsorted column or secondary sort (`index > 0`): replace with `[{ key, direction: 'asc' }]`.
 *   - Primary sort (`index === 0`) when multiple sort keys exist: drop secondary keys and flip direction.
 *   - Sole sort key: cycle `asc -> desc -> defaultView.sort`.
 * - Shift+click (`multi === true`):
 *   - Unsorted column: append `{ key, direction: 'asc' }`.
 *   - Existing column: cycle in place `asc -> desc -> remove` (falls back to `defaultView.sort` if empty).
 */
export function nextSortAfterHeaderClick(
  current: readonly SortKey[],
  key: BuiltinColumnKey,
  options?: { multi?: boolean },
): SortKey[] {
  const multi = options?.multi ?? false;
  const fallback = () => defaultView.sort.map((rule) => ({ ...rule }));
  const index = current.findIndex((rule) => rule.key === key);

  if (multi) {
    if (index === -1) {
      return [...current.map((rule) => ({ ...rule })), { key, direction: 'asc' }];
    }
    const existing = current[index];
    if (existing.direction === 'asc') {
      return current.map((rule, i) => (i === index ? { key, direction: 'desc' } : { ...rule }));
    }
    const remaining = current.filter((_, i) => i !== index).map((rule) => ({ ...rule }));
    return remaining.length > 0 ? remaining : fallback();
  }

  if (index === -1 || index > 0) {
    return [{ key, direction: 'asc' }];
  }

  const existing = current[0];
  if (current.length > 1) {
    return [{ key, direction: existing.direction === 'asc' ? 'desc' : 'asc' }];
  }

  if (existing.direction === 'asc') {
    return [{ key, direction: 'desc' }];
  }

  return fallback();
}
