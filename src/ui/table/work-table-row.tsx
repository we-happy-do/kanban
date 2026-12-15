'use client';

import Link from 'next/link';
import { memo, type MouseEvent } from 'react';
import type { TableMutation } from '@/actions/table';
import { cn } from '@/lib/utils';
import { useLocale } from '../i18n/locale-context';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { ColumnKey, TableRow } from '@/server/views/queries';
import type { Id, ItemType } from '@/shared/contracts';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { prefetchItemDetailNow } from '@/ui/item-detail/detail-prefetch';
import { shouldIgnoreRowClick } from './table-density';
import { WorkTableCell } from './work-table-cell';

type EditMutation = Extract<Parameters<TableMutation>[0], { kind: 'edit' }>;

export type WorkTableRowProps = {
  row: TableRow;
  columns: readonly ColumnKey[];
  cellClass: (name: ColumnKey) => string;
  hasNestedChildren: boolean;
  project: ProjectRef;
  statuses: Status[];
  enabledStatuses: ReadonlyMap<Id, Status>;
  workflow?: ProjectWorkflowConfig;
  activeMembers: ProjectMember[];
  customFieldById: ReadonlyMap<Id, CustomFieldDef>;
  archived: boolean;
  readOnly: boolean;
  locked: boolean;
  pending: boolean;
  isSelected: boolean;
  isDetailOpen?: boolean;
  isEditingTitle: boolean;
  isCollapsed: boolean;
  isContextActive: boolean;
  isMenuButtonOpen: boolean;
  detailHref: (id: Id) => string;
  onOpenDetail: (id: Id) => void;
  onOpenDetailLink: (event: MouseEvent<HTMLAnchorElement>, id: Id) => void;
  onRowCheckboxClick: (shiftKey: boolean) => void;
  onRowCheckboxChange: (id: Id, checked: boolean) => void;
  onRowCellToggleSelect: (id: Id, shiftKey: boolean) => void;
  onContextMenu: (event: MouseEvent<HTMLTableRowElement>, row: TableRow) => void;
  onToggleParent: (id: Id) => void;
  onStartEditTitle: (id: Id) => void;
  onCancelEditTitle: (id: Id) => void;
  onOpenMenuButton: (event: MouseEvent<HTMLButtonElement>, row: TableRow) => void;
  onCommitEdit: (
    row: TableRow,
    patch: EditMutation['patch'],
    callbacks?: { reset?: () => void; onSuccess?: () => void },
  ) => void;
  onStatusChange: (row: TableRow, statusId: Id) => void;
  onTypeChange: (row: TableRow, type: ItemType) => void;
  onArchiveOrRestore: (row: TableRow) => void;
  onError: (text: string, id: Id) => void;
};

export const WorkTableRow = memo(function WorkTableRow({
  row,
  columns,
  cellClass,
  hasNestedChildren,
  project,
  statuses,
  enabledStatuses,
  workflow,
  activeMembers,
  customFieldById,
  archived,
  readOnly,
  locked,
  pending,
  isSelected,
  isDetailOpen = false,
  isEditingTitle,
  isCollapsed,
  isContextActive,
  isMenuButtonOpen,
  detailHref,
  onOpenDetail,
  onOpenDetailLink,
  onRowCheckboxClick,
  onRowCheckboxChange,
  onRowCellToggleSelect,
  onContextMenu,
  onToggleParent,
  onStartEditTitle,
  onCancelEditTitle,
  onOpenMenuButton,
  onCommitEdit,
  onStatusChange,
  onTypeChange,
  onArchiveOrRestore,
  onError,
}: WorkTableRowProps) {
  const { t } = useLocale();
  const isRowClickable = !isEditingTitle;

  const handleRowClick = (event: MouseEvent<HTMLTableCellElement>) => {
    if (!isRowClickable) return;
    const hasSelection = typeof window !== 'undefined' && Boolean(window.getSelection()?.toString());
    if (shouldIgnoreRowClick(event.target, hasSelection, event.currentTarget)) return;
    onOpenDetail(row.id);
  };

  const handleTitlePointerDown = (event: MouseEvent<HTMLTableCellElement>) => {
    if (!isRowClickable || event.button !== 0) return;
    if (shouldIgnoreRowClick(event.target, false, event.currentTarget)) return;
    prefetchItemDetailNow(project.id, row.id);
  };

  const handleSelectionCellMouseDown = (event: MouseEvent<HTMLTableCellElement>) => {
    if (!locked && event.shiftKey) {
      event.preventDefault();
    }
  };

  const toggleRowSelection = (event: MouseEvent<HTMLTableCellElement>) => {
    if (locked) return;
    if (!event.shiftKey && window.getSelection()?.toString()) return;
    onRowCellToggleSelect(row.id, event.shiftKey);
  };

  return (
    <tr
      className={cn(
        row.depth === 1 ? 'work-row-child' : undefined,
        'data-[context-active=true]:[&>td]:bg-[var(--ws-surface-hover)]',
        'data-[detail-open=true]:[&>td]:bg-accent',
      )}
      data-depth={row.depth}
      data-row-context-target={row.id}
      data-detail-open={isDetailOpen ? 'true' : undefined}
      data-context-active={isContextActive ? 'true' : undefined}
      onContextMenu={(event) => onContextMenu(event, row)}
    >
      {!locked && (
        <td
          className="work-col-check"
          data-clickable-cell="true"
          onMouseDown={handleSelectionCellMouseDown}
          onClick={(event) => {
            if (event.target === event.currentTarget) toggleRowSelection(event);
          }}
        >
          <input
            type="checkbox"
            aria-label={t('tbl.row.selectRow', { key: `${project.code}-${row.number}` })}
            checked={isSelected}
            onClick={(e) => onRowCheckboxClick(e.shiftKey)}
            onChange={(e) => onRowCheckboxChange(row.id, e.target.checked)}
          />
        </td>
      )}
      {columns.map((c) => (
        <td
          key={c}
          className={cellClass(c)}
          data-clickable-cell={(c === 'title' && isRowClickable) || (c === 'number' && !locked) ? 'true' : undefined}
          onMouseDown={c === 'number' ? handleSelectionCellMouseDown : undefined}
          onPointerDown={c === 'title' ? handleTitlePointerDown : undefined}
          onClick={c === 'title' ? handleRowClick : c === 'number' ? toggleRowSelection : undefined}
        >
          <WorkTableCell
            row={row}
            column={c}
            hasNestedChildren={hasNestedChildren}
            project={project}
            statuses={statuses}
            workflow={workflow}
            activeMembers={activeMembers}
            customFieldById={customFieldById}
            locked={locked}
            pending={pending}
            isEditingTitle={isEditingTitle}
            isCollapsed={isCollapsed}
            isMenuButtonOpen={isMenuButtonOpen}
            detailHref={detailHref}
            onOpenDetailLink={onOpenDetailLink}
            onToggleParent={onToggleParent}
            onStartEditTitle={onStartEditTitle}
            onCancelEditTitle={onCancelEditTitle}
            onOpenMenuButton={onOpenMenuButton}
            onCommitEdit={onCommitEdit}
            onStatusChange={onStatusChange}
            onTypeChange={onTypeChange}
            onError={onError}
          />
        </td>
      ))}
      <td className="work-col-action">
        {readOnly ? (
          <Link
            href={detailHref(row.id)}
            scroll={false}
            data-detail-guarded="true"
            data-detail-scroll="false"
            className="work-row-link"
            onClick={(event) => onOpenDetailLink(event, row.id)}
          >
            {t('tbl.row.view')}
          </Link>
        ) : archived && !enabledStatuses.get(row.statusId)?.applicableTypes.includes(row.type) ? (
          <Link
            href={detailHref(row.id)}
            scroll={false}
            data-detail-guarded="true"
            data-detail-scroll="false"
            className="work-row-link"
            onClick={(event) => onOpenDetailLink(event, row.id)}
          >
            {t('tbl.row.chooseRestoreStatus')}
          </Link>
        ) : (
          <button type="button" className="work-row-action" disabled={pending} onClick={() => onArchiveOrRestore(row)}>
            {archived ? t('tbl.row.restore') : t('tbl.row.archive')}
          </button>
        )}
      </td>
    </tr>
  );
});
