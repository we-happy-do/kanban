'use client';

import { cn } from '@/lib/utils';
import type { Id } from '@/shared/contracts';
import { isSortableColumn } from '@/shared/table-sort';
import type { SelectionTriState } from '@/shared/table-selection';
import { parseCustomFieldKey, type BuiltinColumnKey, type ColumnKey, type SortKey } from '@/shared/view-config';
import type { CustomFieldDef } from '@/shared/work-item-types';
import { useLocale } from '@/ui/i18n/locale-context';
import { getColumnHeaderLabels, getColumnLabels } from './config';
import { SortableColumnHeader } from './sortable-column-header';
import { TriCheckbox } from './table-controls';
import type { ResizeHandleBindings } from './use-column-resize';

const CENTERED_COLUMNS = new Set<ColumnKey>(['type', 'priority']);

// 保留手调宽度。并排详情挤压表格时，至少给右侧列留出一个控件的空间。
function observeTitleWidth(header: HTMLDivElement | null) {
  const scroller = header?.closest<HTMLElement>('.work-table-scroll');
  const handle = header?.querySelector('[role="separator"]');
  if (!header || !scroller || !handle) return;
  const observer = new ResizeObserver(() => {
    const width = header.offsetWidth;
    if (!width) return;
    handle.setAttribute('aria-valuenow', String(width));
    scroller.toggleAttribute('data-title-too-wide', width + 120 > scroller.clientWidth);
  });
  observer.observe(header);
  observer.observe(scroller);
  return () => {
    observer.disconnect();
    scroller.removeAttribute('data-title-too-wide');
  };
}

export type WorkTableHeaderProps = {
  columns: readonly ColumnKey[];
  locked: boolean;
  titlePinned: boolean;
  selectionState: SelectionTriState;
  selectionDisabled: boolean;
  onToggleSelectAll: () => void;
  sort?: readonly SortKey[];
  onSortChange?: (column: BuiltinColumnKey, multi: boolean) => void;
  customFieldById: ReadonlyMap<Id, CustomFieldDef>;
  resizingCol: ColumnKey | null;
  getResizeHandleProps: (column: ColumnKey, label: string) => ResizeHandleBindings;
};

export function WorkTableHeader({
  columns,
  locked,
  titlePinned,
  selectionState,
  selectionDisabled,
  onToggleSelectAll,
  sort = [],
  onSortChange,
  customFieldById,
  resizingCol,
  getResizeHandleProps,
}: WorkTableHeaderProps) {
  const { t } = useLocale();
  const fullLabels = getColumnLabels(t);
  const headerLabels = getColumnHeaderLabels(t);

  const getFullLabel = (column: ColumnKey): string => {
    const fieldId = parseCustomFieldKey(column);
    if (fieldId) return customFieldById.get(fieldId)?.name ?? column;
    return fullLabels[column as BuiltinColumnKey];
  };

  const getHeaderLabel = (column: ColumnKey): string => {
    const fieldId = parseCustomFieldKey(column);
    if (fieldId) return customFieldById.get(fieldId)?.name ?? column;
    return headerLabels[column as BuiltinColumnKey];
  };

  return (
    <div role="rowgroup" className="work-table-head">
      <div role="row" className="work-table-row work-table-header-row">
        {!locked && (
          <div role="columnheader" className="work-table-th work-col-check">
            <TriCheckbox
              state={selectionState}
              ariaLabel={t('tbl.row.selectAllList')}
              disabled={selectionDisabled}
              onToggle={onToggleSelectAll}
            />
          </div>
        )}
        {columns.map((column) => {
          const fullLabel = getFullLabel(column);
          const headerLabel = getHeaderLabel(column);
          const isTitle = column === 'title';
          const isCentered = CENTERED_COLUMNS.has(column);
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

          return (
            <div
              role="columnheader"
              ref={isTitle ? observeTitleWidth : undefined}
              key={column}
              data-col-key={column}
              data-resizing-target={resizingCol === column ? 'true' : undefined}
              aria-sort={ariaSort}
              title={sortable ? undefined : fullLabel}
              className={cn(
                'work-table-th',
                isTitle && 'work-title',
                isTitle && titlePinned && 'work-table-pinned',
                isCentered && 'work-col-center',
              )}
            >
              {sortable ? (
                <SortableColumnHeader
                  label={headerLabel}
                  sortIndex={sortIndex}
                  direction={sortRule?.direction}
                  sortCount={sort.length}
                  onSortClick={(multi) => onSortChange?.(column, multi)}
                />
              ) : (
                <span className="work-table-th-label truncate">{headerLabel}</span>
              )}
              <div className="work-col-resize-handle" {...getResizeHandleProps(column, fullLabel)} />
            </div>
          );
        })}
        <div role="columnheader" className="work-table-th work-col-action">
          <span className="sr-only">{t('tbl.row.actions')}</span>
        </div>
        <div aria-hidden="true" className="work-table-filler" />
      </div>
    </div>
  );
}
