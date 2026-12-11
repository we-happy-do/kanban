'use client';

import { Pencil } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useTransition, type MouseEvent, type ReactNode } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import type { Id, ItemType, Scope } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { BulkUpdateOperation } from '@/server/work-items/commands';
import type { CustomFieldDef, Iteration, Status } from '@/shared/work-item-types';
import type { BuiltinColumnKey, ColumnKey, RowGroup, TableResult, TableRow, ViewConfig } from '@/server/views/queries';
import { applyRowCheckboxSelection, getSelectionTriState, toggleGroupSelection } from '@/shared/table-selection';
import { DatePicker } from '@/ui/date/date-picker';
import { parseCustomFieldKey } from '@/shared/view-config';
import { isBlockedStatusTransition } from '@/shared/work-item-links';
import { BlockedBadge } from '../workspace/blocked-badge';
import { CreateItemDialog, type SelectedParentRef } from '../workspace/create-item-dialog';
import { ItemTypeSelect } from '../workspace/item-type-select';
import { PrioritySelect } from '../workspace/priority-select';
import {
  buildQuickCreateFallbackPrefill,
  commitInlineDateValue,
  commitInlineEstimateValue,
  createQuickCreateDialogBinding,
  hasRequiredFields,
  type QuickCreateFallbackState,
} from '../workspace/required-field-helpers';
import { StatusSelect } from '../workspace/status-select';
import {
  allowedStatusOptions,
  pickQuickCreateType,
  pickRemappedStatus,
  type ProjectWorkflowConfig,
} from '@/shared/workflow-helpers';
import { resolveStatusColor } from '../workspace/status-colors';
import { notifySuccess, notifyWarning } from '../workspace/toast';
import type { TableMutation } from '@/actions/table';
import { AssigneeCell, assigneeLabel } from './assignee-cell';
import { BulkActionBar } from './bulk-action-bar';
import { BulkEditDialog } from './bulk-edit-dialog';
import { BulkMoveDialog } from './bulk-move-dialog';
import { columnWidthClass, ParentRefIcon, ParentToggleIcon, SubtaskBranchIcon } from './hierarchy-icons';
import { columnLabels, priorityLabels, typeLabels } from './config';
import { CustomFieldCell } from './custom-field-cell';
import { QuickCreateRow } from './quick-create-row';
import { TriCheckbox } from './table-controls';
import { shouldIgnoreRowClick } from './table-density';
import { GroupSummaryBadge, TableSummaryInline } from './table-summary-row';
import type { TableSummary } from '@/shared/table-summary';
import { withQueryParams as link } from './toolbar-filters';

export type WorkTableProps = {
  project: ProjectRef;
  scope: Scope;
  statuses: Status[];
  workflow?: ProjectWorkflowConfig;
  members: ProjectMember[];
  customFields?: CustomFieldDef[];
  itemTemplates?: ProjectItemTemplatesMap;
  iterations: Iteration[];
  config: ViewConfig;
  result: TableResult;
  archived: boolean;
  readOnly?: boolean;
  canCreate?: boolean;
  href: string;
  mutate: TableMutation;
  createItem?: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
  selected?: Id[];
  onSelectedChange?: (next: Id[]) => void;
  /** When exactly one top-level item is selected, quick create adds subtasks under it. */
  selectedParent?: SelectedParentRef | null;
  /** Toolbar element that hosts the bulk action bar inline; falls back to a floating bar when absent. */
  bulkSlot?: HTMLElement | null;
};

export function WorkTable({
  project,
  scope,
  statuses,
  workflow,
  members,
  customFields = [],
  itemTemplates,
  iterations,
  config,
  result,
  archived,
  readOnly = false,
  canCreate = false,
  href,
  mutate,
  createItem,
  selected: controlledSelected,
  onSelectedChange,
  selectedParent = null,
  bulkSlot = null,
}: WorkTableProps) {
  const locked = archived || readOnly;
  const router = useRouter();
  const [internalSelected, setInternalSelected] = useState<Id[]>([]);
  const selected = controlledSelected ?? internalSelected;
  const select = (next: Id[] | ((prev: Id[]) => Id[])) => {
    const resolved = typeof next === 'function' ? next(selected) : next;
    if (onSelectedChange) onSelectedChange(resolved);
    else setInternalSelected(resolved);
  };
  const [collapsedParents, setCollapsedParents] = useState<Set<Id>>(() => new Set());
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [editingId, setEditingId] = useState<Id | null>(null);
  const lastAnchorRef = useRef<Id | null>(null);
  const lastShiftRef = useRef(false);

  function toggleParent(parentId: Id) {
    setCollapsedParents((prev) => {
      const next = new Set(prev);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  }
  const [error, setError] = useState<{ text: string; id?: Id } | null>(null);
  const [pending, start] = useTransition();
  const [remap, setRemap] = useState<{ row: TableRow; type: ItemType; statusId: Id }>();
  const [remapError, setRemapError] = useState<string | null>(null);
  function closeRemap() {
    if (pending) return;
    setRemapError(null);
    setRemap(undefined);
  }

  const detail = (id: Id) => link(href, { item: id });

  const run = (
    operation: Parameters<TableMutation>[0],
    row?: TableRow,
    callbacks?: { reset?: () => void; onSuccess?: () => void; onError?: (message: string) => void; warning?: string },
  ) =>
    start(async () => {
      try {
        const res = await mutate(operation);
        if (!res.ok) {
          callbacks?.reset?.();
          if (callbacks?.onError) callbacks.onError(res.error);
          else setError({ text: res.error, id: row?.id });
          return;
        }
        if (
          operation.kind === 'move' ||
          operation.kind === 'bulk-reparent' ||
          (operation.kind === 'bulk-update' && operation.operation.kind === 'archive')
        ) {
          select([]);
          if (operation.kind === 'bulk-update') {
            setEditingId((cur) => (cur && picked.includes(cur) ? null : cur));
          }
        }
        callbacks?.onSuccess?.();
        const text =
          operation.kind === 'edit'
            ? '已更新，工作项可能已移位或不再匹配。'
            : operation.kind === 'move'
              ? `已迁移 ${res.moved} 项。`
              : operation.kind === 'bulk-reparent'
                ? res.updated === 0
                  ? '所选工作项无实际变更。'
                  : `已迁移 ${res.updated ?? 0} 项。`
                : operation.kind === 'bulk-update'
                  ? operation.operation.kind === 'archive'
                    ? `已批量归档 ${res.updated ?? 0} 项。`
                    : res.updated === 0
                      ? '所选工作项无实际变更。'
                      : `已批量更新 ${res.updated ?? 0} 项。`
                  : operation.kind === 'archive'
                    ? '已归档。'
                    : '已恢复。';
        setError(null);
        if (callbacks?.warning) notifyWarning(callbacks.warning);
        else notifySuccess(text, row ? { actionLabel: '查看详情', href: detail(row.id) } : undefined);
        router.refresh();
      } catch {
        callbacks?.reset?.();
        const fallback = '保存失败，请刷新后重试。';
        if (callbacks?.onError) callbacks.onError(fallback);
        else setError({ text: fallback, id: row?.id });
      }
    });

  const columns = config.titlePinned
    ? ['title' as const, ...config.columns.filter((c) => c !== 'title')]
    : config.columns;
  const visible = useMemo(
    () => (result.kind === 'flat' ? result.items : result.kind === 'grouped' ? flatten(result.groups) : []),
    [result],
  );
  const visibleIds = useMemo(() => new Set(visible.map((row) => row.id)), [visible]);
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const picked = selected.filter((id) => visibleIds.has(id));
  const rowById = useMemo(() => new Map(visible.map((row) => [row.id, row])), [visible]);
  const pickedRows = picked.map((id) => rowById.get(id)).filter((row): row is TableRow => Boolean(row));
  const displayedOrder = useMemo(
    () => visible.filter((w) => !(w.depth === 1 && w.parentId && collapsedParents.has(w.parentId))).map((w) => w.id),
    [collapsedParents, visible],
  );
  const runBulkUpdate = (operation: BulkUpdateOperation) => {
    const versions = Object.fromEntries(pickedRows.map((row) => [row.id, row.version]));
    run({ kind: 'bulk-update', ids: picked, versions, operation });
  };
  const submitDialogMutation = (operation: Parameters<TableMutation>[0]): Promise<{ ok: boolean; error?: string }> =>
    new Promise((resolve) => {
      run(operation, undefined, {
        onSuccess: () => resolve({ ok: true }),
        onError: (message) => resolve({ ok: false, error: message }),
      });
    });

  useEffect(() => {
    if (locked || picked.length === 0 || bulkEditOpen || bulkMoveOpen || remap) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const el = document.activeElement;
      if (
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.closest('[role="dialog"]'))
      ) {
        return;
      }
      select([]);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });
  const activeMembers = useMemo(() => members.filter((member) => member.active && member.assignable), [members]);
  const allowQuickCreate = !locked && canCreate && !!createItem;
  const hasAnyRequired = hasRequiredFields(project, customFields);
  const [quickCreateFallback, setQuickCreateFallback] = useState<QuickCreateFallbackState | null>(null);
  const enabledStatuses = new Map(statuses.filter((s) => s.enabled).map((s) => [s.id, s]));
  const customFieldById = new Map(customFields.map((field) => [field.id, field]));
  const getColumnLabel = (c: ColumnKey): string => {
    const fieldId = parseCustomFieldKey(c);
    if (fieldId) return customFieldById.get(fieldId)?.name ?? c;
    return columnLabels[c as BuiltinColumnKey];
  };

  const quickCreateParentLabel = selectedParent ? `${project.code}-${selectedParent.number}` : undefined;

  function submitQuickCreate(title: string, status: Status | undefined, clear: () => void) {
    if (!createItem) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setError({ text: '标题不能为空。' });
      return;
    }
    if (hasAnyRequired) {
      setError(null);
      setQuickCreateFallback({
        prefill: buildQuickCreateFallbackPrefill({
          title: trimmed,
          status,
          filterTypes: config.filters.types,
          parentId: selectedParent?.id,
        }),
        onDone: clear,
      });
      return;
    }
    start(async () => {
      try {
        const res = await createItem({
          title: trimmed,
          ...(status ? { statusId: status.id, type: pickQuickCreateType(status, config.filters.types) } : {}),
          ...(selectedParent ? { parentId: selectedParent.id } : {}),
        });
        if (!res.ok) {
          setError({ text: res.error });
          return;
        }
        clear();
        setError(null);
        notifySuccess(`已创建 ${project.code}-${res.item.number}：${res.item.title}`, {
          actionLabel: '查看详情',
          href: detail(res.item.id),
        });
        router.refresh();
      } catch {
        setError({ text: '创建失败，请刷新后重试。' });
      }
    });
  }
  const cellClass = (name: ColumnKey) =>
    `${columnWidthClass(name)}${name === 'title' ? ` work-title${config.titlePinned ? ' work-table-pinned' : ''}` : ''}`;
  const statusLabel = (row: TableRow) =>
    row.statusName + (statuses.find((s) => s.id === row.statusId)?.enabled ? '' : '（已停用）');

  function value(row: TableRow, column: ColumnKey, hasNestedChildren = false): ReactNode {
    const short = `${project.code}-${row.number}`;
    const customFieldId = parseCustomFieldKey(column);
    if (customFieldId) {
      const def = customFieldById.get(customFieldId);
      if (!def) return null;
      return (
        <CustomFieldCell
          def={def}
          row={row}
          short={short}
          locked={locked}
          pending={pending}
          onCommitPatch={(patch, callbacks) =>
            run({ kind: 'edit', id: row.id, version: row.version, patch }, row, callbacks)
          }
          onError={(text) => setError({ text, id: row.id })}
        />
      );
    }
    switch (column) {
      case 'title':
        if (!locked && editingId === row.id) {
          return (
            <form
              className="work-title-form"
              onSubmit={(e) => {
                e.preventDefault();
                const title = String(new FormData(e.currentTarget).get('title') ?? '').trim();
                if (!title) return;
                if (title === row.title) {
                  setEditingId(null);
                  return;
                }
                run({ kind: 'edit', id: row.id, version: row.version, patch: { title } }, row, {
                  onSuccess: () => setEditingId((cur) => (cur === row.id ? null : cur)),
                });
              }}
            >
              <input
                className="work-title-input"
                aria-label={`标题输入 ${short}`}
                name="title"
                defaultValue={row.title}
                maxLength={240}
                required
                autoFocus
                disabled={pending}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditingId(null);
                  }
                }}
              />
              <button type="submit" className="ws-btn ws-btn-primary ws-btn-xs" disabled={pending}>
                保存
              </button>
              <button type="button" className="ws-btn ws-btn-xs" disabled={pending} onClick={() => setEditingId(null)}>
                取消
              </button>
            </form>
          );
        }
        const isCollapsed = collapsedParents.has(row.id);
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
                  aria-label={isCollapsed ? `展开 ${short} 的子工作项` : `折叠 ${short} 的子工作项`}
                  onClick={() => toggleParent(row.id)}
                >
                  <ParentToggleIcon expanded={!isCollapsed} />
                </button>
              ) : null}
              {row.depth === 0 && row.parentNumber !== null && (
                <span
                  className="work-parent-chip"
                  title={`父工作项 ${project.code}-${row.parentNumber}${row.parentArchived ? '（已归档）' : ''}`}
                >
                  <ParentRefIcon />
                  {project.code}-{row.parentNumber}
                </span>
              )}
              <Link href={detail(row.id)} scroll={false} className="work-title-link">
                {row.title}
              </Link>
              <BlockedBadge count={row.blockedByCount} />
              {row.childProgress && (
                <span
                  className="work-child-progress"
                  aria-label={`子工作项进度 ${row.childProgress.completed}/${row.childProgress.total}`}
                  title={`子工作项已完成 ${row.childProgress.completed}/${row.childProgress.total}`}
                >
                  {row.childProgress.completed}/{row.childProgress.total}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {!locked && (
                <button
                  type="button"
                  className="work-title-edit-btn"
                  aria-label={`编辑标题 ${short}`}
                  title={`编辑标题 ${short}`}
                  disabled={pending}
                  onClick={() => setEditingId(row.id)}
                >
                  <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        );
      case 'number':
        return <span className="work-cell-number">{short}</span>;
      case 'status': {
        if (locked) {
          return (
            <span
              className="work-status-badge"
              data-status-category={row.statusCategory}
              data-status-color={resolveStatusColor(row.statusColor, row.statusCategory)}
            >
              {statusLabel(row)}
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
            statuses={rowStatuses}
            value={row.statusId}
            ariaLabel="状态"
            disabled={pending}
            onValueChange={(nextStatusId) => {
              if (nextStatusId === row.statusId) return;
              const targetStatus = statuses.find((s) => s.id === nextStatusId);
              const warning =
                targetStatus && isBlockedStatusTransition(row.statusCategory, targetStatus.category, row.blockedByCount)
                  ? `状态已更新，但仍有 ${row.blockedByCount} 个前置依赖未完成`
                  : undefined;
              run({ kind: 'edit', id: row.id, version: row.version, patch: { statusId: nextStatusId } }, row, {
                warning,
              });
            }}
          />
        );
      }
      case 'assignee':
        return locked ? (
          assigneeLabel(row)
        ) : (
          <AssigneeCell
            assignee={row}
            activeMembers={activeMembers}
            includeUnassigned={!project.requiredBuiltinFields.includes('assignee')}
            pending={pending}
            change={(assigneeId) => run({ kind: 'edit', id: row.id, version: row.version, patch: { assigneeId } }, row)}
          />
        );
      case 'type':
        return locked ? (
          typeLabels[row.type]
        ) : (
          <ItemTypeSelect
            compact
            value={row.type}
            ariaLabel="类型"
            disabled={pending}
            onValueChange={(nextType) => {
              if (nextType === row.type) return;
              if (!enabledStatuses.get(row.statusId)?.applicableTypes.includes(nextType)) {
                const statusId = pickRemappedStatus(
                  statuses,
                  nextType,
                  row.statusCategory,
                  workflow?.typeDefaults[nextType],
                );
                if (statusId) {
                  setRemapError(null);
                  setRemap({ row, type: nextType, statusId });
                }
                return;
              }
              run({ kind: 'edit', id: row.id, version: row.version, patch: { type: nextType } }, row);
            }}
          />
        );
      case 'priority':
        return locked ? (
          priorityLabels[row.priority]
        ) : (
          <PrioritySelect
            compact
            value={row.priority}
            ariaLabel="优先级"
            disabled={pending}
            onValueChange={(nextPriority) => {
              if (nextPriority === row.priority) return;
              run({ kind: 'edit', id: row.id, version: row.version, patch: { priority: nextPriority } }, row);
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
            className="ws-date-trigger"
            ariaLabel={column === 'startDate' ? `计划开始 ${short}` : '截止日期'}
            value={current ?? ''}
            required={project.requiredBuiltinFields.includes(column)}
            disabled={pending}
            onCommit={(nextValue) =>
              commitInlineDateValue({
                nextValue,
                previousValue: current,
                isRequired: project.requiredBuiltinFields.includes(column),
                fieldLabel: column === 'startDate' ? '计划开始' : '截止日期',
                onBlocked: (text) => setError({ text, id: row.id }),
                onCommit: (normalized) =>
                  run({ kind: 'edit', id: row.id, version: row.version, patch: { [column]: normalized } }, row),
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
              title={row.estimateRolledUp ? '由子任务预估人天自动汇总，不可直接编辑' : undefined}
              data-rolled-up={row.estimateRolledUp ? 'true' : undefined}
            >
              {row.estimateDays === null ? '—' : row.estimateDays}
              {row.estimateRolledUp && (
                <span className="rounded bg-muted px-1 py-0.5 text-[11px] font-normal text-muted-foreground">汇总</span>
              )}
            </span>
          );
        }
        const currentText = row.estimateDays === null ? '' : String(row.estimateDays);
        const commitEstimate = (element: HTMLInputElement) =>
          commitInlineEstimateValue({
            rawValue: element.value,
            badInput: element.validity.badInput,
            previousValue: row.estimateDays,
            isRequired: project.requiredBuiltinFields.includes('estimateDays'),
            resetInput: () => {
              element.value = currentText;
            },
            onError: (text) => setError({ text, id: row.id }),
            onCommit: (nextValue) =>
              run({ kind: 'edit', id: row.id, version: row.version, patch: { estimateDays: nextValue } }, row, {
                reset: () => {
                  element.value = currentText;
                },
              }),
          });
        return (
          <input
            type="number"
            min="0"
            max="999"
            step="0.5"
            className="work-cell-number-input work-cell-estimate-input"
            aria-label={`预估人天 ${short}`}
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

  function tableFooter(showQuickCreate: boolean, summary: TableSummary) {
    const hasSummary = summary.totalCount > 0;
    if (!showQuickCreate && !hasSummary) return null;
    return (
      <div className="flex shrink-0 items-center gap-3">
        {showQuickCreate && (
          <div className="min-w-0 flex-1">
            <QuickCreateRow
              parentLabel={quickCreateParentLabel}
              disabled={pending}
              onSubmit={(title, clear) => submitQuickCreate(title, undefined, clear)}
            />
          </div>
        )}
        {hasSummary && <TableSummaryInline summary={summary} className={showQuickCreate ? undefined : 'ml-auto'} />}
      </div>
    );
  }

  function rows(items: TableRow[]) {
    const parentsWithChildren = new Set<Id>();
    for (const item of items) {
      if (item.depth === 1 && item.parentId) parentsWithChildren.add(item.parentId);
    }
    const displayed = items.filter((w) => !(w.depth === 1 && w.parentId && collapsedParents.has(w.parentId)));
    const sectionIds = displayed.map((w) => w.id);
    return (
      <div className={cn('work-table-scroll scrollbar-subtle md:min-h-0 md:overflow-y-auto')}>
        <table className="work-table">
          <thead>
            <tr>
              {!locked && (
                <th scope="col" className="work-col-check">
                  <TriCheckbox
                    state={getSelectionTriState(selectedIds, sectionIds)}
                    ariaLabel="全选当前列表工作项"
                    disabled={pending || sectionIds.length === 0}
                    onToggle={() => select(toggleGroupSelection(selected, sectionIds))}
                  />
                </th>
              )}
              {columns.map((c) => (
                <th scope="col" key={c} className={cellClass(c)}>
                  {getColumnLabel(c)}
                </th>
              ))}
              <th scope="col" className="work-col-action">
                操作
              </th>
            </tr>
          </thead>
          <tbody>
            {displayed.map((w) => {
              const hasNestedChildren = parentsWithChildren.has(w.id);
              const isRowClickable = editingId !== w.id;
              const handleRowClick = (event: MouseEvent<HTMLTableCellElement>) => {
                if (!isRowClickable) return;
                const hasSelection = typeof window !== 'undefined' && Boolean(window.getSelection()?.toString());
                if (shouldIgnoreRowClick(event.target, hasSelection, event.currentTarget)) return;
                router.push(detail(w.id), { scroll: false });
              };
              const toggleRowSelection = (event: MouseEvent<HTMLTableCellElement>) => {
                if (locked) return;
                if (window.getSelection()?.toString()) return;
                const { next, anchorId } = applyRowCheckboxSelection(
                  selected,
                  displayedOrder,
                  w.id,
                  !selectedIds.has(w.id),
                  event.shiftKey,
                  lastAnchorRef.current,
                );
                lastAnchorRef.current = anchorId;
                select(next);
              };
              return (
                <tr
                  key={`${w.id}:${w.version}`}
                  className={w.depth === 1 ? 'group work-row-child' : 'group'}
                  data-depth={w.depth}
                >
                  {!locked && (
                    <td
                      className="work-col-check"
                      data-clickable-cell="true"
                      onClick={(event) => {
                        if (event.target === event.currentTarget) toggleRowSelection(event);
                      }}
                    >
                      <input
                        type="checkbox"
                        aria-label={`选中 ${project.code}-${w.number}`}
                        checked={selectedIds.has(w.id)}
                        onClick={(e) => {
                          lastShiftRef.current = e.shiftKey;
                        }}
                        onChange={(e) => {
                          const { next, anchorId } = applyRowCheckboxSelection(
                            selected,
                            displayedOrder,
                            w.id,
                            e.target.checked,
                            lastShiftRef.current,
                            lastAnchorRef.current,
                          );
                          lastAnchorRef.current = anchorId;
                          select(next);
                        }}
                      />
                    </td>
                  )}
                  {columns.map((c) => (
                    <td
                      key={c}
                      className={cellClass(c)}
                      data-clickable-cell={
                        (c === 'title' && isRowClickable) || (c === 'number' && !locked) ? 'true' : undefined
                      }
                      onClick={c === 'title' ? handleRowClick : c === 'number' ? toggleRowSelection : undefined}
                    >
                      {value(w, c, hasNestedChildren)}
                    </td>
                  ))}
                  <td className="work-col-action">
                    {readOnly ? (
                      <Link href={detail(w.id)} scroll={false} className="work-row-link">
                        查看
                      </Link>
                    ) : archived && !enabledStatuses.get(w.statusId)?.applicableTypes.includes(w.type) ? (
                      <Link href={detail(w.id)} scroll={false} className="work-row-link">
                        选择恢复状态
                      </Link>
                    ) : (
                      <button
                        type="button"
                        className="work-row-action"
                        disabled={pending}
                        onClick={() =>
                          run({ kind: archived ? 'restore' : 'archive', id: w.id, version: w.version }, w, {
                            onSuccess: () => setEditingId((cur) => (cur === w.id ? null : cur)),
                          })
                        }
                      >
                        {archived ? '恢复' : '归档'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  function groups(all: RowGroup<TableRow>[], level: number): ReactNode {
    const isTopStatusGroup = level === 1 && config.groupBy[0] === 'status';
    return all.map((g) => {
      const groupVisibleIds = flatten([g])
        .filter((w) => !(w.depth === 1 && w.parentId && collapsedParents.has(w.parentId)))
        .map((w) => w.id);
      return (
        <details open key={g.key} className="work-group" data-group-level={level}>
          <summary>
            {!locked && (
              <span className="mr-1.5 inline-flex align-middle">
                <TriCheckbox
                  state={getSelectionTriState(selectedIds, groupVisibleIds)}
                  ariaLabel={`全选分组 ${g.label}`}
                  disabled={pending || groupVisibleIds.length === 0}
                  onToggle={() => select(toggleGroupSelection(selected, groupVisibleIds))}
                />
              </span>
            )}
            {g.label}（{g.count}）
            <GroupSummaryBadge summary={g.summary} />
          </summary>
          {g.children.length ? groups(g.children, level + 1) : rows(g.rows)}
          {allowQuickCreate && isTopStatusGroup && enabledStatuses.has(g.key) && (
            <QuickCreateRow
              groupLabel={g.label}
              parentLabel={quickCreateParentLabel}
              disabled={pending}
              onSubmit={(title, clear) => submitQuickCreate(title, enabledStatuses.get(g.key), clear)}
            />
          )}
        </details>
      );
    });
  }

  return (
    <section
      aria-label="工作项表格"
      className={cn(
        'work-table-section md:min-h-0 md:flex-1',
        result.kind === 'grouped' && 'scrollbar-subtle md:overflow-y-auto',
        !bulkSlot && picked.length > 0 && 'pb-20',
      )}
    >
      <Dialog
        open={Boolean(remap)}
        preventClose={pending}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeRemap();
        }}
      >
        <DialogContent className="work-remap-dialog w-[min(25rem,calc(100vw-2rem))]">
          {remap && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (pending) return;
                setRemapError(null);
                const { row, type, statusId } = remap;
                run({ kind: 'edit', id: row.id, version: row.version, patch: { type, statusId } }, row, {
                  onSuccess: () => {
                    setRemapError(null);
                    setRemap(undefined);
                  },
                  onError: (message) => {
                    setRemapError(message);
                  },
                });
              }}
            >
              <DialogHeader>
                <DialogTitle>切换工作项类型</DialogTitle>
              </DialogHeader>
              <div className="ws-dialog-body">
                {remapError && (
                  <p role="alert" className="ws-alert m-0">
                    {remapError}
                  </p>
                )}
                <div className="app-field">
                  <span className="app-label">{typeLabels[remap.type]}的目标状态</span>
                  <StatusSelect
                    statuses={allowedStatusOptions(statuses, undefined, remap.type)}
                    value={remap.statusId}
                    ariaLabel={`${typeLabels[remap.type]}的目标状态`}
                    disabled={pending}
                    onValueChange={(statusId) => setRemap({ ...remap, statusId })}
                  />
                </div>
              </div>
              <DialogFooter>
                <button type="button" className="ws-btn" disabled={pending} onClick={closeRemap}>
                  取消
                </button>
                <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
                  确认切换
                </button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      {!locked && (
        <>
          <BulkActionBar
            slot={bulkSlot}
            pickedCount={picked.length}
            statuses={statuses}
            activeMembers={activeMembers}
            includeUnassigned={!project.requiredBuiltinFields.includes('assignee')}
            customFields={customFields}
            pending={pending}
            onQuickUpdate={runBulkUpdate}
            onOpenBulkEdit={() => setBulkEditOpen(true)}
            onOpenBulkMove={() => setBulkMoveOpen(true)}
            onClearSelection={() => select([])}
          />
          <BulkEditDialog
            open={bulkEditOpen && picked.length > 0}
            onOpenChange={setBulkEditOpen}
            pickedRows={pickedRows}
            statuses={statuses}
            members={members}
            customFields={customFields}
            pending={pending}
            onSubmit={(operation) => {
              const versions = Object.fromEntries(pickedRows.map((row) => [row.id, row.version]));
              return submitDialogMutation({ kind: 'bulk-update', ids: picked, versions, operation });
            }}
          />
          <BulkMoveDialog
            open={bulkMoveOpen && picked.length > 0}
            onOpenChange={setBulkMoveOpen}
            projectId={project.id}
            projectCode={project.code}
            currentScope={scope}
            iterations={iterations}
            pickedRows={pickedRows}
            pending={pending}
            onMoveScope={(targetScope) =>
              submitDialogMutation({ kind: 'move', ids: picked, source: scope, target: targetScope })
            }
            onReparent={(parentId, syncScopeWithParent) => {
              const versions = Object.fromEntries(pickedRows.map((row) => [row.id, row.version]));
              return submitDialogMutation({
                kind: 'bulk-reparent',
                ids: picked,
                versions,
                parentId,
                syncScopeWithParent,
              });
            }}
          />
        </>
      )}

      {error && (
        <p role="alert" className="ws-alert">
          {error.text}{' '}
          {error.id && (
            <Link href={detail(error.id)} scroll={false} className="work-notice-link">
              查看详情
            </Link>
          )}
        </p>
      )}

      {result.kind === 'group_limit' ? (
        <p role="alert" className="ws-alert">
          超过 1,000 项，请收窄筛选或{' '}
          <Link href={link(href, { config: JSON.stringify({ ...config, groupBy: [] }), cursor: null })}>切回平铺</Link>
          。
        </p>
      ) : visible.length === 0 ? (
        <>
          <p className="work-table-empty">没有匹配的工作项。</p>
          {allowQuickCreate && (
            <QuickCreateRow
              parentLabel={quickCreateParentLabel}
              disabled={pending}
              onSubmit={(title, clear) => submitQuickCreate(title, undefined, clear)}
            />
          )}
        </>
      ) : result.kind === 'grouped' ? (
        <>
          {groups(result.groups, 1)}
          {tableFooter(allowQuickCreate && config.groupBy[0] !== 'status', result.summary)}
        </>
      ) : (
        <>
          {rows(result.items)}
          {tableFooter(allowQuickCreate, result.summary)}
        </>
      )}

      {result.kind === 'flat' && result.nextCursor && (
        <p className="work-table-pager">
          <Link href={link(href, { cursor: result.nextCursor })} className="ws-btn">
            下一页
          </Link>
        </p>
      )}
      {allowQuickCreate && createItem && (
        <CreateItemDialog
          hideTrigger
          project={project}
          statuses={statuses}
          workflow={workflow}
          members={members}
          customFields={customFields}
          itemTemplates={itemTemplates}
          createAction={createItem}
          {...createQuickCreateDialogBinding(quickCreateFallback, setQuickCreateFallback)}
        />
      )}
    </section>
  );
}

function flatten(groups: RowGroup<TableRow>[]): TableRow[] {
  return groups.flatMap((g) => (g.children.length ? flatten(g.children) : g.rows));
}
