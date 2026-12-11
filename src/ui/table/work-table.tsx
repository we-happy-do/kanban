'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useTransition, type MouseEvent, type ReactNode } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import { cn } from '@/lib/utils';
import type { Id, ItemType, Scope } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { BulkUpdateOperation } from '@/server/work-items/commands';
import type { CustomFieldDef, Iteration, Status } from '@/shared/work-item-types';
import type { BuiltinColumnKey, ColumnKey, RowGroup, TableResult, TableRow, ViewConfig } from '@/server/views/queries';
import { applyRowCheckboxSelection, getSelectionTriState, toggleGroupSelection } from '@/shared/table-selection';
import { parseCustomFieldKey } from '@/shared/view-config';
import { isBlockedStatusTransition } from '@/shared/work-item-links';
import type { SelectedParentRef } from '../workspace/create-item-dialog';
import {
  buildQuickCreateFallbackPrefill,
  hasRequiredFields,
  type QuickCreateFallbackState,
} from '../workspace/required-field-helpers';
import { pickQuickCreateType, pickRemappedStatus, type ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { notifySuccess, notifyWarning } from '../workspace/toast';
import type { TableMutation } from '@/actions/table';
import { columnWidthClass } from './hierarchy-icons';
import { columnLabels } from './config';
import { QuickCreateRow } from './quick-create-row';
import { reconcileSelectionAfterSingleAction } from './row-context-menu-model';
import { useRowContextMenu } from './row-context-menu';
import { TriCheckbox } from './table-controls';
import { shouldIgnoreRowClick } from './table-density';
import { GroupSummaryBadge, TableSummaryInline } from './table-summary-row';
import type { TableSummary } from '@/shared/table-summary';
import { withQueryParams as link } from './toolbar-filters';
import { WorkTableCell } from './work-table-cell';
import {
  WorkTableOverlays,
  type BulkEditPresetState,
  type MoveDialogState,
  type RemapDialogState,
} from './work-table-overlays';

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
  const selectedRef = useRef<Id[]>([]);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);
  const select = (next: Id[] | ((prev: Id[]) => Id[])) => {
    const current = selectedRef.current;
    const resolved = typeof next === 'function' ? next(current) : next;
    if (resolved === current) return;
    selectedRef.current = resolved;
    if (onSelectedChange) onSelectedChange(resolved);
    else setInternalSelected(resolved);
  };
  const [collapsedParents, setCollapsedParents] = useState<Set<Id>>(() => new Set());
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkEditPreset, setBulkEditPreset] = useState<BulkEditPresetState | null>(null);
  const [moveDialog, setMoveDialog] = useState<MoveDialogState>({
    open: false,
    rows: [],
    initialMode: 'scope',
    selectionMode: 'bulk',
  });
  const [subtaskParent, setSubtaskParent] = useState<SelectedParentRef | null>(null);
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
  const [remap, setRemap] = useState<RemapDialogState>();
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
    callbacks?: {
      reset?: () => void;
      onSuccess?: () => void;
      onError?: (message: string) => void;
      warning?: string;
      selectionUpdate?: 'clear' | 'none' | { removeId: Id };
    },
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
        const selectionUpdate =
          callbacks?.selectionUpdate ??
          (operation.kind === 'move' ||
          operation.kind === 'bulk-reparent' ||
          (operation.kind === 'bulk-update' && operation.operation.kind === 'archive')
            ? 'clear'
            : 'none');
        if (selectionUpdate === 'clear') {
          select([]);
          if (operation.kind === 'bulk-update') {
            setEditingId((cur) => (cur && picked.includes(cur) ? null : cur));
          }
        } else if (typeof selectionUpdate === 'object') {
          select((prev) => reconcileSelectionAfterSingleAction(prev, selectionUpdate.removeId));
          setEditingId((cur) => (cur === selectionUpdate.removeId ? null : cur));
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
  const pickedIds = useMemo(() => {
    const ids = new Set<Id>();
    for (const id of selected) {
      if (visibleIds.has(id)) ids.add(id);
    }
    return ids;
  }, [selected, visibleIds]);
  const contextMenu = useRowContextMenu({ selectedIds: pickedIds, locked });
  const rowById = useMemo(() => new Map(visible.map((row) => [row.id, row])), [visible]);
  const pickedRows = picked.map((id) => rowById.get(id)).filter((row): row is TableRow => Boolean(row));
  const menuRow = contextMenu.menuState ? (rowById.get(contextMenu.menuState.rowId) ?? null) : null;
  const isMenuOpen = Boolean(contextMenu.menuState && menuRow);
  const parentsWithChildren = useMemo(() => {
    const set = new Set<Id>();
    for (const item of visible) {
      if (item.depth === 1 && item.parentId) set.add(item.parentId);
    }
    return set;
  }, [visible]);
  const displayedOrder = useMemo(
    () => visible.filter((w) => !(w.depth === 1 && w.parentId && collapsedParents.has(w.parentId))).map((w) => w.id),
    [collapsedParents, visible],
  );
  const runBulkUpdate = (operation: BulkUpdateOperation) => {
    const versions = Object.fromEntries(pickedRows.map((row) => [row.id, row.version]));
    run({ kind: 'bulk-update', ids: picked, versions, operation }, undefined, {
      selectionUpdate: operation.kind === 'archive' ? 'clear' : 'none',
    });
  };
  const submitDialogMutation = (
    operation: Parameters<TableMutation>[0],
    selectionUpdate: 'clear' | 'none' | { removeId: Id },
  ): Promise<{ ok: boolean; error?: string }> =>
    new Promise((resolve) => {
      run(operation, undefined, {
        selectionUpdate,
        onSuccess: () => resolve({ ok: true }),
        onError: (message) => resolve({ ok: false, error: message }),
      });
    });

  useEffect(() => {
    if (
      locked ||
      picked.length === 0 ||
      bulkEditOpen ||
      moveDialog.open ||
      Boolean(remap) ||
      Boolean(subtaskParent) ||
      isMenuOpen
    ) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const el = document.activeElement;
      const isTextInput = el instanceof HTMLInputElement && el.type !== 'checkbox' && el.type !== 'radio';
      if (
        el &&
        (isTextInput ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.closest('[role="dialog"], [role="menu"]'))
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
  const handleStatusChange = (row: TableRow, nextStatusId: Id) => {
    if (nextStatusId === row.statusId) return;
    const targetStatus = statuses.find((s) => s.id === nextStatusId);
    const warning =
      targetStatus && isBlockedStatusTransition(row.statusCategory, targetStatus.category, row.blockedByCount)
        ? `状态已更新，但仍有 ${row.blockedByCount} 个前置依赖未完成`
        : undefined;
    run({ kind: 'edit', id: row.id, version: row.version, patch: { statusId: nextStatusId } }, row, { warning });
  };

  const handleTypeChange = (row: TableRow, nextType: ItemType) => {
    if (nextType === row.type) return;
    if (!enabledStatuses.get(row.statusId)?.applicableTypes.includes(nextType)) {
      const statusId = pickRemappedStatus(statuses, nextType, row.statusCategory, workflow?.typeDefaults[nextType]);
      if (statusId) {
        setRemapError(null);
        setRemap({ row, type: nextType, statusId });
      }
      return;
    }
    run({ kind: 'edit', id: row.id, version: row.version, patch: { type: nextType } }, row);
  };

  const handleArchiveOrRestore = (row: TableRow) =>
    run({ kind: archived ? 'restore' : 'archive', id: row.id, version: row.version }, row, {
      selectionUpdate: archived ? 'none' : { removeId: row.id },
      onSuccess: () => setEditingId((cur) => (cur === row.id ? null : cur)),
    });

  const cellClass = (name: ColumnKey) =>
    `${columnWidthClass(name)}${name === 'title' ? ` work-title${config.titlePinned ? ' work-table-pinned' : ''}` : ''}`;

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
                  className={cn(
                    w.depth === 1 ? 'work-row-child' : undefined,
                    'data-[context-active=true]:[&>td]:bg-[var(--ws-surface-hover)]',
                  )}
                  data-depth={w.depth}
                  data-row-context-target={w.id}
                  data-context-active={contextMenu.activeRowId === w.id ? 'true' : undefined}
                  onContextMenu={(event) => contextMenu.openFromContextMenu(event, w)}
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
                      <WorkTableCell
                        row={w}
                        column={c}
                        hasNestedChildren={hasNestedChildren}
                        project={project}
                        statuses={statuses}
                        workflow={workflow}
                        activeMembers={activeMembers}
                        customFieldById={customFieldById}
                        locked={locked}
                        pending={pending}
                        isEditingTitle={editingId === w.id}
                        isCollapsed={collapsedParents.has(w.id)}
                        isMenuButtonOpen={contextMenu.isButtonOpenFor(w.id)}
                        detailHref={detail}
                        onToggleParent={toggleParent}
                        onStartEditTitle={setEditingId}
                        onCancelEditTitle={() => setEditingId(null)}
                        onOpenMenuButton={contextMenu.openFromButton}
                        onCommitEdit={(row, patch, callbacks) =>
                          run({ kind: 'edit', id: row.id, version: row.version, patch }, row, callbacks)
                        }
                        onStatusChange={handleStatusChange}
                        onTypeChange={handleTypeChange}
                        onError={(text, id) => setError({ text, id })}
                      />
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
                        onClick={() => handleArchiveOrRestore(w)}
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
      <WorkTableOverlays
        project={project}
        scope={scope}
        statuses={statuses}
        workflow={workflow}
        members={members}
        activeMembers={activeMembers}
        customFields={customFields}
        itemTemplates={itemTemplates}
        iterations={iterations}
        archived={archived}
        readOnly={readOnly}
        locked={locked}
        allowQuickCreate={allowQuickCreate}
        createItem={createItem}
        pending={pending}
        bulkSlot={bulkSlot}
        picked={picked}
        pickedRows={pickedRows}
        remap={remap}
        remapError={remapError}
        onCloseRemap={closeRemap}
        onRemapChange={setRemap}
        onSubmitRemap={({ row, type, statusId }) => {
          setRemapError(null);
          run({ kind: 'edit', id: row.id, version: row.version, patch: { type, statusId } }, row, {
            onSuccess: () => {
              setRemapError(null);
              setRemap(undefined);
            },
            onError: (message) => setRemapError(message),
          });
        }}
        bulkEditOpen={bulkEditOpen}
        bulkEditPreset={bulkEditPreset}
        onBulkEditOpenChange={(nextOpen) => {
          setBulkEditOpen(nextOpen);
          if (!nextOpen) setBulkEditPreset(null);
        }}
        onOpenBulkEdit={() => {
          setBulkEditPreset(null);
          setBulkEditOpen(true);
        }}
        onOpenBulkTypeRemap={(type) => {
          setBulkEditPreset({ field: 'type', type });
          setBulkEditOpen(true);
        }}
        moveDialog={moveDialog}
        onCloseMoveDialog={() => setMoveDialog((prev) => ({ ...prev, open: false }))}
        onOpenBulkMove={() =>
          setMoveDialog({ open: true, rows: pickedRows, initialMode: 'scope', selectionMode: 'bulk' })
        }
        onOpenSingleParentMove={(row) =>
          setMoveDialog({ open: true, rows: [row], initialMode: 'parent', selectionMode: 'single' })
        }
        onOpenBulkParentMove={() =>
          setMoveDialog({ open: true, rows: pickedRows, initialMode: 'parent', selectionMode: 'bulk' })
        }
        quickCreateFallback={quickCreateFallback}
        onQuickCreateFallbackChange={setQuickCreateFallback}
        subtaskParent={subtaskParent}
        onClearSubtaskParent={() => setSubtaskParent(null)}
        onCreateSubtask={(row) => {
          setQuickCreateFallback(null);
          setSubtaskParent({ id: row.id, number: row.number, title: row.title });
        }}
        menuState={contextMenu.menuState}
        onMenuOpenChange={contextMenu.handleOpenChange}
        menuRow={menuRow}
        menuHasNestedChildren={menuRow ? parentsWithChildren.has(menuRow.id) : false}
        menuIsCollapsed={menuRow ? collapsedParents.has(menuRow.id) : false}
        onOpenDetail={(id) => router.push(detail(id), { scroll: false })}
        onEditTitle={setEditingId}
        onToggleChildren={toggleParent}
        onChangeStatus={handleStatusChange}
        onChangeAssignee={(row, assigneeId) =>
          run({ kind: 'edit', id: row.id, version: row.version, patch: { assigneeId } }, row)
        }
        onChangePriority={(row, priority) =>
          run({ kind: 'edit', id: row.id, version: row.version, patch: { priority } }, row)
        }
        onChangeType={handleTypeChange}
        onMoveSingleScope={(row, target) =>
          run({ kind: 'move', ids: [row.id], source: scope, target }, row, {
            selectionUpdate: { removeId: row.id },
            onSuccess: () => setEditingId((cur) => (cur === row.id ? null : cur)),
          })
        }
        onUnlinkSingleParent={(row) =>
          run(
            {
              kind: 'bulk-reparent',
              ids: [row.id],
              versions: { [row.id]: row.version },
              parentId: null,
              syncScopeWithParent: false,
            },
            row,
            { selectionUpdate: { removeId: row.id } },
          )
        }
        onArchiveOrRestore={handleArchiveOrRestore}
        onRunBulkUpdate={runBulkUpdate}
        onMoveBulkScope={(target) =>
          run({ kind: 'move', ids: picked, source: scope, target }, undefined, { selectionUpdate: 'clear' })
        }
        onUnlinkBulkParent={() => {
          const versions = Object.fromEntries(pickedRows.map((row) => [row.id, row.version]));
          run({ kind: 'bulk-reparent', ids: picked, versions, parentId: null, syncScopeWithParent: false }, undefined, {
            selectionUpdate: 'clear',
          });
        }}
        onClearSelection={() => select([])}
        onSubmitDialogMutation={submitDialogMutation}
      />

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
    </section>
  );
}

function flatten(groups: RowGroup<TableRow>[]): TableRow[] {
  return groups.flatMap((g) => (g.children.length ? flatten(g.children) : g.rows));
}
