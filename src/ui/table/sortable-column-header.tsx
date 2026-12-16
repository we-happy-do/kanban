'use client';

import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { isSortableColumn } from '@/shared/table-sort';
import type { BuiltinColumnKey, ColumnKey, SortKey } from '@/shared/view-config';
import { useLocale } from '@/ui/i18n/locale-context';

export type SortableColumnHeaderProps = {
  label: string;
  /** Zero-based priority index in the active sort list, or -1 if unsorted. */
  sortIndex: number;
  direction?: 'asc' | 'desc';
  /** Total number of active sort keys. Priority badge is shown when >= 2. */
  sortCount: number;
  onSortClick: (multi: boolean) => void;
};

export function SortableColumnHeader({
  label,
  sortIndex,
  direction,
  sortCount,
  onSortClick,
}: SortableColumnHeaderProps) {
  const { t } = useLocale();
  const isSorted = sortIndex >= 0 && direction !== undefined;
  const isPrimary = sortIndex === 0;
  const showRank = isSorted && sortCount >= 2;
  const directionLabel = direction === 'desc' ? t('tbl.tb.sort.desc') : t('tbl.tb.sort.asc');
  const hint = t('tbl.tb.sort.headerHint');

  const ariaLabel = !isSorted
    ? t('tbl.tb.sort.headerAriaUnsorted', { label })
    : showRank
      ? t('tbl.tb.sort.headerAriaMulti', { label, rank: sortIndex + 1, direction: directionLabel })
      : t('tbl.tb.sort.headerAria', { label, direction: directionLabel });

  const tooltip = isSorted ? `${ariaLabel} — ${hint}` : hint;

  return (
    <button
      type="button"
      className={cn(
        'group/sort -mx-1 inline-flex max-w-[calc(100%+0.5rem)] min-w-0 cursor-pointer select-none items-center rounded-sm px-1 py-0.5 text-left font-semibold transition-colors hover:text-[var(--ws-text)]',
        isSorted && 'gap-1 text-[var(--ws-text)]',
      )}
      aria-label={ariaLabel}
      title={tooltip}
      onMouseDown={(event) => {
        if (event.shiftKey) event.preventDefault();
      }}
      onClick={(event) => onSortClick(event.shiftKey)}
    >
      <span className="work-table-th-label truncate">{label}</span>
      <span
        className={cn(
          'shrink-0 items-center gap-0.5',
          isPrimary
            ? 'inline-flex text-[var(--ws-primary)]'
            : isSorted
              ? 'inline-flex text-[var(--ws-text-secondary)]'
              : 'ml-0.5 hidden text-[var(--ws-text-muted)] opacity-0 transition-opacity group-hover/sort:inline-flex group-hover/sort:opacity-75 group-focus-visible/sort:inline-flex group-focus-visible/sort:opacity-75',
        )}
        aria-hidden="true"
      >
        {isSorted ? (
          direction === 'desc' ? (
            <ArrowDown size={13} strokeWidth={2.25} />
          ) : (
            <ArrowUp size={13} strokeWidth={2.25} />
          )
        ) : (
          <ArrowUpDown size={12} strokeWidth={2} />
        )}
        {showRank && (
          <span data-sort-rank={sortIndex + 1} className="text-[10px] leading-none font-semibold tabular-nums">
            {sortIndex + 1}
          </span>
        )}
      </span>
    </button>
  );
}

export type WorkTableHeaderCellProps = {
  column: ColumnKey;
  label: string;
  className: string;
  sort: readonly SortKey[];
  onSortChange?: (column: BuiltinColumnKey, multi: boolean) => void;
  trailing?: ReactNode;
};

export function WorkTableHeaderCell({
  column,
  label,
  className,
  sort,
  onSortChange,
  trailing,
}: WorkTableHeaderCellProps) {
  const sortable = Boolean(onSortChange) && isSortableColumn(column);
  const sortIndex = sortable ? sort.findIndex((rule) => rule.key === column) : -1;
  const sortRule = sortIndex >= 0 ? sort[sortIndex] : undefined;
  const ariaSort = !sortable
    ? undefined
    : sortIndex === 0 && sortRule
      ? sortRule.direction === 'asc'
        ? 'ascending'
        : 'descending'
      : 'none';

  const content = sortable ? (
    <SortableColumnHeader
      label={label}
      sortIndex={sortIndex}
      direction={sortRule?.direction}
      sortCount={sort.length}
      onSortClick={(multi) => onSortChange?.(column, multi)}
    />
  ) : (
    label
  );

  return (
    <th scope="col" className={className} aria-sort={ariaSort}>
      {trailing ? (
        <div className="flex items-center justify-between gap-2">
          {content}
          <div className="-my-1 flex shrink-0 gap-1">{trailing}</div>
        </div>
      ) : (
        content
      )}
    </th>
  );
}
