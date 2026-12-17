'use client';

import { ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, startTransition, type ReactNode } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import { invalidateItemDetailCache } from '@/ui/item-detail/detail-prefetch';
import { useOpenItemDrawer } from '@/ui/item-detail/item-detail-drawer';
import { hasActiveOverlay, INLINE_PANEL_SELECTOR } from '@/ui/item-detail/item-detail-panel-surface';
import { cn } from '@/lib/utils';
import { domainLabel } from '@/shared/i18n/domain';
import { useLocale } from '../i18n/locale-context';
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
import { getColumnLabels } from './config';
import { QuickCreateRow } from './quick-create-row';
import { WorkTableHeaderCell } from './sortable-column-header';
import { reconcileSelectionAfterSingleAction } from './row-context-menu-model';
import { useRowContextMenu } from './row-context-menu';
import { TriCheckbox } from './table-controls';
import {
  collectGroupPaths,
  expandTableParent,
  flattenDisplayedGroupRows,
  getTableCollapseState,
  joinGroupPath,
  setTableCollapseState,
  subscribeTableCollapse,
  tableCollapseStorageKey,
  type TableCollapseState,
} from './table-collapse-store';
import { GroupSummaryBadge, TableSummaryInline } from './table-summary-row';
import type { TableSummary } from '@/shared/table-summary';
import { withQueryParams as link } from './toolbar-filters';
import { WorkTableRow } from './work-table-row';
import {
  WorkTableOverlays,
  type BulkEditPresetState,
  type MoveDialogState,
  type RemapDialogState,
} from './work-table-overlays';

const treeButtonClass =
  'inline-flex h-6 cursor-pointer items-center gap-1 rounded-sm px-1.5 text-xs font-normal text-primary enabled:hover:bg-muted disabled:cursor-default disabled:text-muted-foreground';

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
  onSortChange?: (column: BuiltinColumnKey, multi: boolean) => void;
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
  onSortChange,
}: WorkTableProps) {
  const { t, locale } = useLocale();
  const locked = archived || readOnly;
  const router = useRouter();
  const {
    activeItemId: activeDetailItemId,
    openItem: openDrawerItem,
    handleLinkClick: handleDrawerLinkClick,
  } = useOpenItemDrawer();
  const [internalSelected, setInternalSelected] = useState<Id[]>([]);
  const selected = controlledSelected ?? internalSelected;
  const selectedRef = useRef<Id[]>([]);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);
  const select = useCallback(
    (next: Id[] | ((prev: Id[]) => Id[])) => {
      const current = selectedRef.current;
      const resolved = typeof next === 'function' ? next(current) : next;
      if (resolved === current) return;
      selectedRef.current = resolved;
      if (onSelectedChange) onSelectedChange(resolved);
      else setInternalSelected(resolved);
    },
    [onSelectedChange],
  );
  const collapseKey = tableCollapseStorageKey(project.id, scope);
  const [collapseState, setCollapseState] = useState<TableCollapseState>(() => getTableCollapseState(collapseKey));
  const { expandedParents, expandedGroups } = collapseState;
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

  const collapseStateRef = useRef(collapseState);
  useEffect(() => {
    collapseStateRef.current = collapseState;
  }, [collapseState]);
  useEffect(() => {
    return subscribeTableCollapse(collapseKey, () => {
      const latest = getTableCollapseState(collapseKey);
      collapseStateRef.current = latest;
      setCollapseState(latest);
    });
  }, [collapseKey]);
  const updateCollapseState = useCallback(
    (updater: (prev: TableCollapseState) => TableCollapseState) => {
      const next = updater(collapseStateRef.current);
      collapseStateRef.current = next;
      setTableCollapseState(collapseKey, next);
      setCollapseState(next);
    },
    [collapseKey],
  );

  const [error, setError] = useState<{ text: string; id?: Id } | null>(null);
  const [pendingRowCounts, setPendingRowCounts] = useState<ReadonlyMap<Id, number>>(() => new Map());
  const [bulkPendingCount, setBulkPendingCount] = useState(0);
  const [quickCreatePending, setQuickCreatePending] = useState(false);
  const bulkPending = bulkPendingCount > 0;
  const adjustPendingRow = useCallback((rowId: Id, delta: 1 | -1) => {
    setPendingRowCounts((prev) => {
      const nextCount = (prev.get(rowId) ?? 0) + delta;
      const next = new Map(prev);
      if (nextCount <= 0) next.delete(rowId);
      else next.set(rowId, nextCount);
      return next;
    });
  }, []);
  const [remap, setRemap] = useState<RemapDialogState>();
  const [remapError, setRemapError] = useState<string | null>(null);
  function closeRemap() {
    if (bulkPending || (remap && pendingRowCounts.has(remap.row.id))) return;
    setRemapError(null);
    setRemap(undefined);
  }

  const detail = useCallback((id: Id) => link(href, { item: id }), [href]);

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
  ) => {
    const targetRowId = row?.id;
    if (targetRowId) adjustPendingRow(targetRowId, 1);
    else setBulkPendingCount((c) => c + 1);
    void (async () => {
      let refresh = false;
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
        if (operation.kind === 'bulk-reparent' && operation.parentId) {
          expandTableParent(collapseKey, operation.parentId);
        }
        callbacks?.onSuccess?.();
        const text =
          operation.kind === 'edit'
            ? null
            : operation.kind === 'move'
              ? t('tbl.row.movedCount', { count: res.moved ?? 0 })
              : operation.kind === 'bulk-reparent'
                ? res.updated === 0
                  ? t('tbl.row.noEffectiveChange')
                  : t('tbl.row.movedCount', { count: res.updated ?? 0 })
                : operation.kind === 'bulk-update'
                  ? operation.operation.kind === 'archive'
                    ? t('tbl.row.bulkArchived', { count: res.updated ?? 0 })
                    : res.updated === 0
                      ? t('tbl.row.noEffectiveChange')
                      : t('tbl.row.bulkUpdated', { count: res.updated ?? 0 })
                  : operation.kind === 'archive'
                    ? t('tbl.row.archivedDone')
                    : t('tbl.row.restoredDone');
        setError((current) => (current?.id === targetRowId ? null : current));
        invalidateItemDetailCache(project.id);
        if (callbacks?.warning) notifyWarning(callbacks.warning);
        else if (text)
          notifySuccess(text, row ? { actionLabel: t('tbl.row.viewDetail'), href: detail(row.id) } : undefined);
        refresh = true;
      } catch {
        callbacks?.reset?.();
        const fallback = t('tbl.row.saveFailedRefresh');
        if (callbacks?.onError) callbacks.onError(fallback);
        else setError({ text: fallback, id: row?.id });
      } finally {
        const finish = () => {
          if (targetRowId) adjustPendingRow(targetRowId, -1);
          else setBulkPendingCount((c) => Math.max(0, c - 1));
        };
        // 等新版本随刷新一起提交，再允许同一行继续写入。
        if (refresh)
          startTransition(() => {
            router.refresh();
            finish();
          });
        else finish();
      }
    })();
  };

  const columns = useMemo(
    () => (config.titlePinned ? ['title' as const, ...config.columns.filter((c) => c !== 'title')] : config.columns),
    [config.columns, config.titlePinned],
  );
  const visible = useMemo(
    () => (result.kind === 'flat' ? result.items : result.kind === 'grouped' ? flatten(result.groups) : []),
    [result],
  );
  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);
  const setParentsExpanded = useCallback(
    (parentIds: ReadonlySet<Id>, expand: boolean) => {
      updateCollapseState((prev) => {
        const nextParents = new Set(prev.expandedParents);
        for (const id of parentIds) {
          if (expand) nextParents.add(id);
          else nextParents.delete(id);
        }
        return { ...prev, expandedParents: nextParents };
      });
    },
    [updateCollapseState],
  );
  const toggleParent = useCallback(
    (id: Id) => setParentsExpanded(new Set([id]), !collapseStateRef.current.expandedParents.has(id)),
    [setParentsExpanded],
  );
  const allGroupPaths = useMemo(() => (result.kind === 'grouped' ? collectGroupPaths(result.groups) : []), [result]);
  const setGroupsExpanded = useCallback(
    (groupPaths: readonly string[], expand: boolean) => {
      updateCollapseState((prev) => {
        const nextGroups = new Set(prev.expandedGroups);
        for (const path of groupPaths) {
          if (expand) nextGroups.add(path);
          else nextGroups.delete(path);
        }
        return { ...prev, expandedGroups: nextGroups };
      });
    },
    [updateCollapseState],
  );
  const toggleGroup = useCallback(
    (groupPath: string) => setGroupsExpanded([groupPath], !collapseStateRef.current.expandedGroups.has(groupPath)),
    [setGroupsExpanded],
  );
  const displayedOrder = useMemo(() => {
    if (result.kind === 'grouped') {
      return flattenDisplayedGroupRows(result.groups, expandedGroups, expandedParents).map((w) => w.id);
    }
    return visible.filter((w) => !(w.depth === 1 && w.parentId && !expandedParents.has(w.parentId))).map((w) => w.id);
  }, [expandedGroups, expandedParents, result, visible]);
  const displayedIds = useMemo(() => new Set(displayedOrder), [displayedOrder]);
  if (editingId !== null && !displayedIds.has(editingId)) {
    setEditingId(null);
  }
  useEffect(() => {
    if (selected.some((id) => !displayedIds.has(id))) {
      select((prev) => {
        const filtered = prev.filter((id) => displayedIds.has(id));
        return filtered.length === prev.length ? prev : filtered;
      });
    }
  }, [displayedIds, select, selected]);
  const picked = selected.filter((id) => displayedIds.has(id));
  const pickedIds = useMemo(() => {
    const ids = new Set<Id>();
    for (const id of selected) {
      if (displayedIds.has(id)) ids.add(id);
    }
    return ids;
  }, [selected, displayedIds]);
  const contextMenu = useRowContextMenu({ selectedIds: pickedIds, locked });
  const { openFromContextMenu, openFromButton } = contextMenu;
  const rowById = useMemo(() => new Map(visible.map((row) => [row.id, row])), [visible]);
  const pickedRows = picked.map((id) => rowById.get(id)).filter((row): row is TableRow => Boolean(row));
  const menuRow = contextMenu.menuState ? (rowById.get(contextMenu.menuState.rowId) ?? null) : null;
  const isMenuOpen = Boolean(contextMenu.menuState && menuRow);
  const overlaysPending =
    bulkPending ||
    (remap ? pendingRowCounts.has(remap.row.id) : false) ||
    (menuRow ? pendingRowCounts.has(menuRow.id) : false) ||
    picked.some((id) => pendingRowCounts.has(id));
  const parentsWithChildren = useMemo(() => {
    const set = new Set<Id>();
    for (const item of visible) {
      if (item.depth === 1 && item.parentId) set.add(item.parentId);
    }
    return set;
  }, [visible]);
  const expandedParentCount = [...parentsWithChildren].filter((id) => expandedParents.has(id)).length;
  const expandedGroupCount = allGroupPaths.filter((path) => expandedGroups.has(path)).length;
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
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const hasInlineDetail = Boolean(
        document.querySelector(`${INLINE_PANEL_SELECTOR}, [data-detail-inline-panel="true"]`),
      );
      if (hasInlineDetail || hasActiveOverlay()) return;
      const el = document.activeElement;
      const isTextInput = el instanceof HTMLInputElement && el.type !== 'checkbox' && el.type !== 'radio';
      if (
        el &&
        (isTextInput ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [data-detail-inline-panel="true"]'))
      ) {
        return;
      }
      select([]);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [locked, picked.length, bulkEditOpen, moveDialog.open, remap, subtaskParent, isMenuOpen, select]);
  const activeMembers = useMemo(() => members.filter((member) => member.active && member.assignable), [members]);
  const allowQuickCreate = !locked && canCreate && !!createItem;
  const hasAnyRequired = hasRequiredFields(project, customFields);
  const [quickCreateFallback, setQuickCreateFallback] = useState<QuickCreateFallbackState | null>(null);
  const enabledStatuses = useMemo(() => new Map(statuses.filter((s) => s.enabled).map((s) => [s.id, s])), [statuses]);
  const customFieldById = useMemo(() => new Map(customFields.map((field) => [field.id, field])), [customFields]);
  const getColumnLabel = (c: ColumnKey): string => {
    const fieldId = parseCustomFieldKey(c);
    if (fieldId) return customFieldById.get(fieldId)?.name ?? c;
    return getColumnLabels(t)[c as BuiltinColumnKey];
  };

  const quickCreateParentLabel = selectedParent ? `${project.code}-${selectedParent.number}` : undefined;

  function submitQuickCreate(title: string, status: Status | undefined, clear: () => void) {
    if (!createItem) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setError({ text: t('tbl.row.titleRequired') });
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
    setQuickCreatePending(true);
    void (async () => {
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
        setError((current) => (current?.id ? current : null));
        notifySuccess(t('tbl.row.createdToast', { key: `${project.code}-${res.item.number}`, title: res.item.title }), {
          actionLabel: t('tbl.row.viewDetail'),
          href: detail(res.item.id),
        });
        router.refresh();
      } catch {
        setError({ text: t('tbl.row.createFailedRefresh') });
      } finally {
        setQuickCreatePending(false);
      }
    })();
  }
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });

  const handleStatusChange = useCallback(
    (row: TableRow, nextStatusId: Id) => {
      if (nextStatusId === row.statusId) return;
      const targetStatus = statuses.find((s) => s.id === nextStatusId);
      const warning =
        targetStatus && isBlockedStatusTransition(row.statusCategory, targetStatus.category, row.blockedByCount)
          ? t('tbl.row.statusUpdatedBlocked', { count: row.blockedByCount })
          : undefined;
      runRef.current({ kind: 'edit', id: row.id, version: row.version, patch: { statusId: nextStatusId } }, row, {
        warning,
      });
    },
    [statuses, t],
  );

  const handleTypeChange = useCallback(
    (row: TableRow, nextType: ItemType) => {
      if (nextType === row.type) return;
      if (!enabledStatuses.get(row.statusId)?.applicableTypes.includes(nextType)) {
        const statusId = pickRemappedStatus(statuses, nextType, row.statusCategory, workflow?.typeDefaults[nextType]);
        if (statusId) {
          setRemapError(null);
          setRemap({ row, type: nextType, statusId });
        }
        return;
      }
      runRef.current({ kind: 'edit', id: row.id, version: row.version, patch: { type: nextType } }, row);
    },
    [enabledStatuses, statuses, workflow],
  );

  const handleArchiveOrRestore = useCallback(
    (row: TableRow) =>
      runRef.current({ kind: archived ? 'restore' : 'archive', id: row.id, version: row.version }, row, {
        selectionUpdate: archived ? 'none' : { removeId: row.id },
        onSuccess: () => setEditingId((cur) => (cur === row.id ? null : cur)),
      }),
    [archived],
  );

  const handleCancelEditTitle = useCallback(
    (id: Id) => setEditingId((current) => (current === id ? null : current)),
    [],
  );
  const handleCommitEdit = useCallback(
    (
      row: TableRow,
      patch: Extract<Parameters<TableMutation>[0], { kind: 'edit' }>['patch'],
      callbacks?: { reset?: () => void; onSuccess?: () => void },
    ) => runRef.current({ kind: 'edit', id: row.id, version: row.version, patch }, row, callbacks),
    [],
  );
  const handleCellError = useCallback((text: string, id: Id) => setError({ text, id }), []);
  const handleRowCheckboxClick = useCallback((shiftKey: boolean) => {
    lastShiftRef.current = shiftKey;
  }, []);
  const displayedOrderRef = useRef(displayedOrder);
  useEffect(() => {
    displayedOrderRef.current = displayedOrder;
  }, [displayedOrder]);
  const handleRowCheckboxChange = useCallback(
    (id: Id, checked: boolean, shiftKey = lastShiftRef.current) => {
      const displayedIdSet = new Set(displayedOrderRef.current);
      const childRows = shiftKey
        ? []
        : visibleRef.current.filter((row) => row.parentId === id && (row.depth === 1 || displayedIdSet.has(row.id)));
      const childIds = childRows.map((row) => row.id);
      if (checked && childRows.some((row) => row.depth === 1) && !collapseStateRef.current.expandedParents.has(id)) {
        toggleParent(id);
      }
      const { next, anchorId } = applyRowCheckboxSelection(
        selectedRef.current,
        displayedOrderRef.current,
        id,
        checked,
        shiftKey,
        lastAnchorRef.current,
        childIds,
      );
      lastAnchorRef.current = anchorId;
      select(next);
    },
    [select, toggleParent],
  );
  const handleRowCellToggleSelect = useCallback(
    (id: Id, shiftKey: boolean) => handleRowCheckboxChange(id, !selectedRef.current.includes(id), shiftKey),
    [handleRowCheckboxChange],
  );

  const cellClass = useCallback(
    (name: ColumnKey) =>
      `${columnWidthClass(name)}${name === 'title' ? ` work-title${config.titlePinned ? ' work-table-pinned' : ''}` : ''}`,
    [config.titlePinned],
  );

  function tableFooter(showQuickCreate: boolean, summary: TableSummary) {
    const hasSummary = summary.totalCount > 0;
    if (!showQuickCreate && !hasSummary) return null;
    return (
      <div className="flex shrink-0 items-center gap-3">
        {showQuickCreate && (
          <div className="min-w-0 flex-1">
            <QuickCreateRow
              parentLabel={quickCreateParentLabel}
              disabled={bulkPending || quickCreatePending}
              onSubmit={(title, clear) => submitQuickCreate(title, undefined, clear)}
            />
          </div>
        )}
        {hasSummary && <TableSummaryInline summary={summary} className={showQuickCreate ? undefined : 'ml-auto'} />}
      </div>
    );
  }

  function rows(items: TableRow[]) {
    const displayed = items.filter((w) => !(w.depth === 1 && w.parentId && !expandedParents.has(w.parentId)));
    const sectionIds = displayed.map((w) => w.id);
    return (
      <div className={cn('work-table-scroll scrollbar-subtle md:min-h-0 md:overflow-y-auto')}>
        <table className="work-table">
          <thead>
            <tr>
              {!locked && (
                <th scope="col" className="work-col-check">
                  <TriCheckbox
                    state={getSelectionTriState(pickedIds, sectionIds)}
                    ariaLabel={t('tbl.row.selectAllList')}
                    disabled={bulkPending || sectionIds.length === 0}
                    onToggle={() => select(toggleGroupSelection(selected, sectionIds))}
                  />
                </th>
              )}
              {columns.map((c) => (
                <WorkTableHeaderCell
                  key={c}
                  column={c}
                  label={getColumnLabel(c)}
                  className={cellClass(c)}
                  sort={config.sort}
                  onSortChange={onSortChange}
                  trailing={
                    c === 'title' && parentsWithChildren.size > 0 ? (
                      <>
                        <button
                          type="button"
                          className={treeButtonClass}
                          disabled={expandedParentCount === parentsWithChildren.size}
                          onClick={() => setParentsExpanded(parentsWithChildren, true)}
                        >
                          <ChevronsUpDown size={14} aria-hidden="true" />
                          {t('tbl.row.expandAll')}
                        </button>
                        <button
                          type="button"
                          className={treeButtonClass}
                          disabled={
                            expandedParentCount === 0 || (editingId !== null && rowById.get(editingId)?.depth === 1)
                          }
                          onClick={() => setParentsExpanded(parentsWithChildren, false)}
                        >
                          <ChevronsDownUp size={14} aria-hidden="true" />
                          {t('tbl.row.collapseAll')}
                        </button>
                      </>
                    ) : undefined
                  }
                />
              ))}
              <th scope="col" className="work-col-action">
                {t('tbl.row.actions')}
              </th>
            </tr>
          </thead>
          <tbody>
            {displayed.map((w) => (
              <WorkTableRow
                key={w.id}
                row={w}
                columns={columns}
                cellClass={cellClass}
                hasNestedChildren={parentsWithChildren.has(w.id)}
                project={project}
                statuses={statuses}
                enabledStatuses={enabledStatuses}
                workflow={workflow}
                activeMembers={activeMembers}
                customFieldById={customFieldById}
                archived={archived}
                readOnly={readOnly}
                locked={locked}
                pending={bulkPending || pendingRowCounts.has(w.id)}
                isSelected={pickedIds.has(w.id)}
                isDetailOpen={activeDetailItemId === w.id}
                isEditingTitle={editingId === w.id}
                isCollapsed={!expandedParents.has(w.id)}
                isContextActive={contextMenu.activeRowId === w.id}
                isMenuButtonOpen={contextMenu.isButtonOpenFor(w.id)}
                detailHref={detail}
                onOpenDetail={openDrawerItem}
                onOpenDetailLink={handleDrawerLinkClick}
                onRowCheckboxClick={handleRowCheckboxClick}
                onRowCheckboxChange={handleRowCheckboxChange}
                onRowCellToggleSelect={handleRowCellToggleSelect}
                onContextMenu={openFromContextMenu}
                onToggleParent={toggleParent}
                onStartEditTitle={setEditingId}
                onCancelEditTitle={handleCancelEditTitle}
                onOpenMenuButton={openFromButton}
                onCommitEdit={handleCommitEdit}
                onStatusChange={handleStatusChange}
                onTypeChange={handleTypeChange}
                onArchiveOrRestore={handleArchiveOrRestore}
                onError={handleCellError}
              />
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  function groups(all: RowGroup<TableRow>[], level: number, parentPath: string | null = null): ReactNode {
    const isTopStatusGroup = level === 1 && config.groupBy[0] === 'status';
    return all.map((g) => {
      const groupPath = joinGroupPath(parentPath, g.key);
      const isGroupExpanded = expandedGroups.has(groupPath);
      const groupName =
        ['type', 'priority', 'status'].includes(config.groupBy[level - 1]) ||
        ['__empty__', 'unassigned'].includes(g.key)
          ? domainLabel(g.label, locale)
          : g.label;

      const groupVisibleIds = flatten([g])
        .filter((w) => !(w.depth === 1 && w.parentId && !expandedParents.has(w.parentId)))
        .map((w) => w.id);
      const groupSelectionState = getSelectionTriState(pickedIds, groupVisibleIds);
      return (
        <details
          open={isGroupExpanded}
          key={groupPath}
          className="work-group"
          data-group-level={level}
          data-group-path={groupPath}
        >
          <summary
            onClick={(event) => {
              if (event.target instanceof Element && event.target.closest('input, button, label')) return;
              event.preventDefault();
              toggleGroup(groupPath);
            }}
          >
            {!locked && (
              <span className="mr-1.5 inline-flex align-middle">
                <TriCheckbox
                  state={groupSelectionState}
                  ariaLabel={t('tbl.row.selectGroup', { label: groupName })}
                  disabled={bulkPending || groupVisibleIds.length === 0}
                  onToggle={() => {
                    if (groupSelectionState !== 'all') {
                      const subPaths = collectGroupPaths([g], parentPath);
                      if (subPaths.some((p) => !collapseStateRef.current.expandedGroups.has(p))) {
                        setGroupsExpanded(subPaths, true);
                      }
                    }
                    select(toggleGroupSelection(selected, groupVisibleIds));
                  }}
                />
              </span>
            )}
            {t('tbl.row.groupHeading', { label: groupName, count: g.count })}
            <GroupSummaryBadge summary={g.summary} />
          </summary>
          {g.children.length ? groups(g.children, level + 1, groupPath) : rows(g.rows)}
          {allowQuickCreate && isTopStatusGroup && enabledStatuses.has(g.key) && (
            <QuickCreateRow
              groupLabel={groupName}
              parentLabel={quickCreateParentLabel}
              disabled={bulkPending || quickCreatePending}
              onSubmit={(title, clear) => submitQuickCreate(title, enabledStatuses.get(g.key), clear)}
            />
          )}
        </details>
      );
    });
  }

  return (
    <section
      aria-label={t('tbl.row.tableAria')}
      tabIndex={-1}
      data-detail-fallback-focus=""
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
        pending={overlaysPending}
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
        menuIsCollapsed={menuRow ? !expandedParents.has(menuRow.id) : false}
        onOpenDetail={openDrawerItem}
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
            <Link href={detail(error.id)} scroll={false} data-detail-scroll="false" className="work-notice-link">
              {t('tbl.row.viewDetail')}
            </Link>
          )}
        </p>
      )}

      {result.kind === 'group_limit' ? (
        <p role="alert" className="ws-alert">
          {t('tbl.row.groupLimitBefore')}{' '}
          <Link href={link(href, { config: JSON.stringify({ ...config, groupBy: [] }), cursor: null })}>
            {t('tbl.row.groupLimitLink')}
          </Link>
          {t('tbl.row.groupLimitAfter')}
        </p>
      ) : visible.length === 0 ? (
        <>
          <p className="work-table-empty">{t('tbl.row.emptyMatch')}</p>
          {allowQuickCreate && (
            <QuickCreateRow
              parentLabel={quickCreateParentLabel}
              disabled={bulkPending || quickCreatePending}
              onSubmit={(title, clear) => submitQuickCreate(title, undefined, clear)}
            />
          )}
        </>
      ) : result.kind === 'grouped' ? (
        <>
          {allGroupPaths.length > 0 && (
            <div
              role="group"
              aria-label={t('tbl.row.groupControlsAria')}
              className="mb-1 flex items-center justify-end gap-1"
            >
              <button
                type="button"
                className={treeButtonClass}
                disabled={expandedGroupCount === allGroupPaths.length}
                onClick={() => setGroupsExpanded(allGroupPaths, true)}
              >
                <ChevronsUpDown size={14} aria-hidden="true" />
                {t('tbl.row.expandAllGroups')}
              </button>
              <button
                type="button"
                className={treeButtonClass}
                disabled={expandedGroupCount === 0}
                onClick={() => setGroupsExpanded(allGroupPaths, false)}
              >
                <ChevronsDownUp size={14} aria-hidden="true" />
                {t('tbl.row.collapseAllGroups')}
              </button>
            </div>
          )}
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
            {t('tbl.row.nextPage')}
          </Link>
        </p>
      )}
    </section>
  );
}

function flatten(groups: RowGroup<TableRow>[]): TableRow[] {
  return groups.flatMap((g) => (g.children.length ? flatten(g.children) : g.rows));
}
