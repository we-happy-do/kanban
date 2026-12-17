'use client';

import { MoreHorizontal, Pencil } from 'lucide-react';
import Link from 'next/link';
import type { MouseEvent, ReactNode } from 'react';
import type { TableMutation } from '@/actions/table';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { ColumnKey, TableRow } from '@/server/views/queries';
import type { Id, ItemType } from '@/shared/contracts';
import { parseCustomFieldKey } from '@/shared/view-config';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';
import { allowedStatusOptions, type ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '../i18n/locale-context';
import { DatePicker } from '@/ui/date/date-picker';
import {
  cancelItemDetailPrefetch,
  prefetchItemDetailNow,
  scheduleItemDetailPrefetch,
} from '@/ui/item-detail/detail-prefetch';
import { BlockedBadge } from '../workspace/blocked-badge';
import { ItemTypeIcon, PriorityIcon } from '../workspace/item-icons';
import { ItemTypeSelect } from '../workspace/item-type-select';
import { PrioritySelect } from '../workspace/priority-select';
import { commitInlineDateValue, commitInlineEstimateValue } from '../workspace/required-field-helpers';
import { resolveStatusColor } from '../workspace/status-colors';
import { StatusSelect } from '../workspace/status-select';
import { AssigneeCell, assigneeLabel } from './assignee-cell';
import { getPriorityLabelsT, getTypeLabelsT } from './config';
import { CustomFieldCell } from './custom-field-cell';
import { ParentRefIcon, ParentToggleIcon, SubtaskBranchIcon } from './hierarchy-icons';

type EditMutation = Extract<Parameters<TableMutation>[0], { kind: 'edit' }>;

export type WorkTableCellProps = {
  row: TableRow;
  column: ColumnKey;
  hasNestedChildren: boolean;
  project: ProjectRef;
  statuses: Status[];
  workflow?: ProjectWorkflowConfig;
  activeMembers: ProjectMember[];
  customFieldById: ReadonlyMap<Id, CustomFieldDef>;
  locked: boolean;
  pending: boolean;
  isEditingTitle: boolean;
  isCollapsed: boolean;
  isMenuButtonOpen: boolean;
  detailHref: (id: Id) => string;
  onOpenDetailLink?: (event: MouseEvent<HTMLAnchorElement>, id: Id) => void;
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
  onError: (text: string, id: Id) => void;
};

/** Renders a single WorkTable body cell for built-in or custom field columns. */
export function WorkTableCell({
  row,
  column,
  hasNestedChildren,
  project,
  statuses,
  workflow,
  activeMembers,
  customFieldById,
  locked,
  pending,
  isEditingTitle,
  isCollapsed,
  isMenuButtonOpen,
  detailHref,
  onOpenDetailLink,
  onToggleParent,
  onStartEditTitle,
  onCancelEditTitle,
  onOpenMenuButton,
  onCommitEdit,
  onStatusChange,
  onTypeChange,
  onError,
}: WorkTableCellProps): ReactNode {
  const { t } = useLocale();
  const typeLabels = getTypeLabelsT(t);
  const priorityLabels = getPriorityLabelsT(t);
  const short = `${project.code}-${row.number}`;
  const customFieldId = parseCustomFieldKey(column);
  if (customFieldId) {
    const def = customFieldById.get(customFieldId);
    if (!def) return null;
    return (
      <CustomFieldCell
        t={t}
        def={def}
        row={row}
        short={short}
        locked={locked}
        pending={pending}
        onCommitPatch={(patch, callbacks) => onCommitEdit(row, patch, callbacks)}
        onError={(text) => onError(text, row.id)}
      />
    );
  }

  switch (column) {
    case 'title':
      if (!locked && isEditingTitle) {
        return (
          <form
            className="work-title-form"
            onBlur={(e) => {
              if (pending) return;
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
              const draft = String(new FormData(e.currentTarget).get('title') ?? '').trim();
              if (!draft || draft === row.title) {
                onCancelEditTitle(row.id);
              }
            }}
            onSubmit={(e) => {
              e.preventDefault();
              const title = String(new FormData(e.currentTarget).get('title') ?? '').trim();
              if (!title) return;
              if (title === row.title) {
                onCancelEditTitle(row.id);
                return;
              }
              onCommitEdit(row, { title }, { onSuccess: () => onCancelEditTitle(row.id) });
            }}
          >
            <input
              key={row.title}
              className="work-title-input"
              aria-label={t('tbl.row.titleInputAria', { key: short })}
              name="title"
              defaultValue={row.title}
              maxLength={240}
              required
              autoFocus
              disabled={pending}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  onCancelEditTitle(row.id);
                }
              }}
            />
            <button type="submit" className="ws-btn ws-btn-primary ws-btn-xs" disabled={pending}>
              {t('tbl.row.save')}
            </button>
            <button
              type="button"
              className="ws-btn ws-btn-xs"
              disabled={pending}
              onClick={() => onCancelEditTitle(row.id)}
            >
              {t('tbl.row.cancel')}
            </button>
          </form>
        );
      }
      return (
        <div className={row.depth === 1 ? 'work-title-view work-title-child' : 'work-title-view'}>
          <div className="work-title-main">
            {row.depth === 1 ? (
              <span className="work-tree-branch" aria-hidden="true">
                <SubtaskBranchIcon />
              </span>
            ) : hasNestedChildren ? (
              <button
                type="button"
                className="work-tree-toggle"
                aria-expanded={!isCollapsed}
                aria-label={
                  isCollapsed
                    ? t('tbl.row.expandChildren', { key: short })
                    : t('tbl.row.collapseChildren', { key: short })
                }
                onClick={() => onToggleParent(row.id)}
              >
                <ParentToggleIcon expanded={!isCollapsed} />
              </button>
            ) : null}
            {row.depth === 0 && row.parentNumber !== null && (
              <span
                className="work-parent-chip"
                title={
                  t('tbl.row.parentTitle', { key: `${project.code}-${row.parentNumber}` }) +
                  (row.parentArchived ? t('tbl.row.archivedSuffix') : '')
                }
              >
                <ParentRefIcon />
                {project.code}-{row.parentNumber}
              </span>
            )}
            <Link
              href={detailHref(row.id)}
              scroll={false}
              className="work-title-link"
              title={row.title}
              data-detail-trigger={row.id}
              data-detail-guarded={onOpenDetailLink ? 'true' : undefined}
              data-detail-scroll="false"
              onMouseEnter={() => scheduleItemDetailPrefetch(project.id, row.id)}
              onMouseLeave={() => cancelItemDetailPrefetch(project.id, row.id)}
              onPointerDown={() => prefetchItemDetailNow(project.id, row.id)}
              onClick={onOpenDetailLink ? (event) => onOpenDetailLink(event, row.id) : undefined}
            >
              {row.title}
            </Link>
            <BlockedBadge count={row.blockedByCount} />
            {row.childProgress && (
              <span
                className="work-child-progress"
                aria-label={t('tbl.row.childProgressAria', {
                  done: row.childProgress.completed,
                  total: row.childProgress.total,
                })}
                title={t('tbl.row.childProgressTitle', {
                  done: row.childProgress.completed,
                  total: row.childProgress.total,
                })}
              >
                {row.childProgress.completed}/{row.childProgress.total}
              </span>
            )}
          </div>
          <div className="work-title-actions flex shrink-0 items-center gap-1">
            {!locked && (
              <button
                type="button"
                className="work-title-edit-btn"
                aria-label={t('tbl.row.editTitleAria', { key: short })}
                title={t('tbl.row.editTitleAria', { key: short })}
                disabled={pending}
                onClick={() => onStartEditTitle(row.id)}
              >
                <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className="work-title-edit-btn aria-expanded:border-[var(--ws-border)] aria-expanded:bg-[var(--ws-surface-subtle)] aria-expanded:text-foreground aria-expanded:opacity-100"
              aria-label={t('tbl.row.rowActionsAria', { key: short })}
              title={t('tbl.row.rowActionsAria', { key: short })}
              aria-haspopup="menu"
              aria-expanded={isMenuButtonOpen}
              data-row-menu-trigger={row.id}
              onClick={(event) => onOpenMenuButton(event, row)}
            >
              <MoreHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>
      );
    case 'number':
      return <span className="work-cell-number">{short}</span>;
    case 'status': {
      if (locked) {
        const enabled = statuses.find((s) => s.id === row.statusId)?.enabled;
        return (
          <span
            className="work-status-badge"
            data-status-category={row.statusCategory}
            data-status-color={resolveStatusColor(row.statusColor, row.statusCategory)}
          >
            {statusLabel(row.statusName, t) + (enabled ? '' : t('tbl.row.disabledSuffix'))}
          </span>
        );
      }
      const allowed = allowedStatusOptions(statuses, workflow, row.type, row.statusId);
      const currentStatus = statuses.find((s) => s.id === row.statusId);
      const rowStatuses =
        currentStatus && !allowed.some((s) => s.id === currentStatus.id) ? [currentStatus, ...allowed] : allowed;
      return (
        <StatusSelect
          compact
          lazy
          statuses={rowStatuses}
          value={row.statusId}
          ariaLabel={t('tbl.row.status')}
          disabled={pending}
          onValueChange={(nextStatusId) => onStatusChange(row, nextStatusId)}
        />
      );
    }
    case 'assignee':
      return locked ? (
        assigneeLabel(row, t)
      ) : (
        <AssigneeCell
          assignee={row}
          activeMembers={activeMembers}
          includeUnassigned={!project.requiredBuiltinFields.includes('assignee')}
          pending={pending}
          change={(assigneeId) => onCommitEdit(row, { assigneeId })}
        />
      );
    case 'type':
      return locked ? (
        <span className="inline-flex items-center justify-center" title={typeLabels[row.type]}>
          <ItemTypeIcon type={row.type} />
          <span className="sr-only">{typeLabels[row.type]}</span>
        </span>
      ) : (
        <ItemTypeSelect
          compact
          lazy
          iconOnly
          value={row.type}
          ariaLabel={t('tbl.row.type')}
          disabled={pending}
          onValueChange={(nextType) => onTypeChange(row, nextType)}
        />
      );
    case 'priority':
      return locked ? (
        <span className="inline-flex items-center justify-center" title={priorityLabels[row.priority]}>
          <PriorityIcon priority={row.priority} />
          <span className="sr-only">{priorityLabels[row.priority]}</span>
        </span>
      ) : (
        <PrioritySelect
          compact
          lazy
          iconOnly
          value={row.priority}
          ariaLabel={t('tbl.row.priority')}
          disabled={pending}
          onValueChange={(nextPriority) => {
            if (nextPriority !== row.priority) onCommitEdit(row, { priority: nextPriority });
          }}
        />
      );
    case 'startDate':
    case 'dueDate': {
      const current = row[column];
      if (locked) return <span className="work-cell-date-text">{current ?? '—'}</span>;
      return (
        <DatePicker
          compact
          placeholder="—"
          className="ws-date-trigger"
          ariaLabel={column === 'startDate' ? t('tbl.row.startDateAria', { key: short }) : t('tbl.row.dueDate')}
          value={current ?? ''}
          required={project.requiredBuiltinFields.includes(column)}
          disabled={pending}
          schedule={{
            field: column,
            startDate: row.startDate ?? '',
            dueDate: row.dueDate ?? '',
            requireStartDate: project.requiredBuiltinFields.includes('startDate'),
            requireDueDate: project.requiredBuiltinFields.includes('dueDate'),
            onCommitSchedule: (patch) => onCommitEdit(row, patch),
          }}
          onCommit={(nextValue) =>
            commitInlineDateValue({
              t,
              nextValue,
              previousValue: current,
              isRequired: project.requiredBuiltinFields.includes(column),
              fieldLabel: column === 'startDate' ? t('tbl.row.startDate') : t('tbl.row.dueDate'),
              onBlocked: (text) => onError(text, row.id),
              onCommit: (normalized) => onCommitEdit(row, { [column]: normalized }),
            })
          }
        />
      );
    }
    case 'estimateDays': {
      if (locked || row.estimateRolledUp) {
        return (
          <span
            className="work-cell-estimate-text inline-flex items-center gap-1"
            title={row.estimateRolledUp ? t('tbl.row.rolledUpHint') : undefined}
            data-rolled-up={row.estimateRolledUp ? 'true' : undefined}
          >
            {row.estimateDays === null ? '—' : row.estimateDays}
            {row.estimateRolledUp && (
              <span className="rounded bg-muted px-1 py-0.5 text-[11px] font-normal text-muted-foreground">
                {t('tbl.row.rolledUp')}
              </span>
            )}
          </span>
        );
      }
      const currentText = row.estimateDays === null ? '' : String(row.estimateDays);
      const commitEstimate = (element: HTMLInputElement) =>
        commitInlineEstimateValue({
          t,
          rawValue: element.value,
          badInput: element.validity.badInput,
          previousValue: row.estimateDays,
          isRequired: project.requiredBuiltinFields.includes('estimateDays'),
          resetInput: () => {
            element.value = currentText;
          },
          onError: (text) => onError(text, row.id),
          onCommit: (nextValue) =>
            onCommitEdit(
              row,
              { estimateDays: nextValue },
              {
                reset: () => {
                  element.value = currentText;
                },
              },
            ),
        });
      return (
        <input
          key={row.version}
          type="number"
          min="0"
          max="999"
          step="0.5"
          className="work-cell-number-input work-cell-estimate-input"
          aria-label={t('tbl.row.estimateAria', { key: short })}
          defaultValue={currentText}
          disabled={pending}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              event.currentTarget.value = currentText;
              event.currentTarget.blur();
            }
          }}
          onBlur={(event) => commitEstimate(event.currentTarget)}
        />
      );
    }
    default:
      return null;
  }
}
