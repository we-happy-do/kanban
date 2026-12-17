'use client';

import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { useQueryStates } from 'nuqs';
import type { RowGroup } from '@/server/views/queries';
import type { Id } from '@/shared/contracts';
import { nextSortAfterHeaderClick } from '@/shared/table-sort';
import type { BuiltinColumnKey, ColumnKey, TableRow } from '@/shared/view-config';
import type { SelectedParentRef } from '@/ui/workspace/create-item-dialog';
import { SERVER_QUERY_OPTIONS, workspaceQueryParsers } from '@/ui/workspace/query-parsers';
import {
  getColumnWidthsSnapshot,
  getServerColumnWidthsSnapshot,
  resetAllStoredColumnWidths,
  subscribeColumnWidths,
  updateStoredColumnWidth,
} from './table-storage';
import { TableToolbar, type TableToolbarProps } from './toolbar';
import { withQueryParams } from './toolbar-filters';
import {
  collectGroupPaths,
  expandTableParent,
  getServerTableCollapseSnapshot,
  getTableCollapseSnapshot,
  setTableGroupsExpanded,
  setTableParentsExpanded,
  subscribeTableCollapse,
  tableCollapseStorageKey,
} from './table-collapse-store';
import { WorkTable, type WorkTableProps } from './work-table';

export type TableWorkspaceShellProps = {
  toolbarProps: Omit<
    TableToolbarProps,
    'hasCustomColumnWidths' | 'onResetColumnWidths' | 'groupCollapse' | 'parentCollapse'
  >;
  tableProps: WorkTableProps;
};

function flattenGroups(groups: readonly RowGroup<TableRow>[]): TableRow[] {
  return groups.flatMap((g) => (g.children.length ? flattenGroups(g.children) : g.rows));
}

export function TableWorkspaceShell({ toolbarProps, tableProps }: TableWorkspaceShellProps) {
  const columnWidths = useSyncExternalStore(
    subscribeColumnWidths,
    getColumnWidthsSnapshot,
    getServerColumnWidthsSnapshot,
  );
  const [bulkSlot, setBulkSlot] = useState<HTMLDivElement | null>(null);
  const [selectionState, setSelectionState] = useState<{ href: string; ids: Id[] }>({
    href: tableProps.href,
    ids: [],
  });
  const selected = useMemo(
    () => (selectionState.href === tableProps.href ? selectionState.ids : []),
    [selectionState, tableProps.href],
  );

  const handleSelectedChange = useCallback(
    (next: Id[]) => {
      setSelectionState({ href: tableProps.href, ids: next });
    },
    [tableProps.href],
  );

  const customFieldById = useMemo(
    () => new Map((tableProps.customFields ?? []).map((field) => [field.id, field])),
    [tableProps.customFields],
  );

  const handleCommitColumnWidth = useCallback(
    (column: ColumnKey, width: number) => {
      updateStoredColumnWidth(column, width, customFieldById);
    },
    [customFieldById],
  );

  const handleResetColumnWidth = useCallback(
    (column: ColumnKey) => {
      updateStoredColumnWidth(column, null, customFieldById);
    },
    [customFieldById],
  );

  const allRows = useMemo(() => {
    if (tableProps.result.kind === 'flat') return tableProps.result.items;
    if (tableProps.result.kind === 'grouped') return flattenGroups(tableProps.result.groups);
    return [];
  }, [tableProps.result]);

  const selectedParent: SelectedParentRef | null = useMemo(() => {
    if (toolbarProps.readOnly || toolbarProps.archived || !toolbarProps.canCreate) return null;
    const rowById = new Map(allRows.map((row) => [row.id, row]));
    const pickedRows = selected.map((id) => rowById.get(id)).filter((row): row is TableRow => Boolean(row));
    const candidate = pickedRows.find((row) => row.parentId === null);
    if (!candidate || candidate.archivedAt !== null) return null;
    if (pickedRows.some((row) => row.id !== candidate.id && row.parentId !== candidate.id)) return null;
    return { id: candidate.id, number: candidate.number, title: candidate.title };
  }, [allRows, selected, toolbarProps.archived, toolbarProps.canCreate, toolbarProps.readOnly]);

  const collapseKey = tableCollapseStorageKey(tableProps.project.id, tableProps.scope);
  const [editingSubtask, setEditingSubtask] = useState(false);
  const subscribeCollapse = useCallback(
    (listener: () => void) => subscribeTableCollapse(collapseKey, listener),
    [collapseKey],
  );
  const getCollapseSnap = useCallback(() => getTableCollapseSnapshot(collapseKey), [collapseKey]);
  const collapseState = useSyncExternalStore(subscribeCollapse, getCollapseSnap, getServerTableCollapseSnapshot);

  const allGroupPaths = useMemo(
    () => (tableProps.result.kind === 'grouped' ? collectGroupPaths(tableProps.result.groups) : []),
    [tableProps.result],
  );
  const topLevelGroupPaths = useMemo(
    () => (tableProps.result.kind === 'grouped' ? tableProps.result.groups.map((g) => g.key) : []),
    [tableProps.result],
  );
  const parentsWithChildren = useMemo(() => {
    const set = new Set<Id>();
    for (const row of allRows) {
      if (row.depth === 1 && row.parentId) set.add(row.parentId);
    }
    return set;
  }, [allRows]);

  const groupCollapse = useMemo(() => {
    if (allGroupPaths.length === 0) return undefined;
    const anyExpanded = topLevelGroupPaths.some((path) => !collapseState.collapsedGroups.has(path));
    return {
      anyExpanded,
      onToggle: (expand: boolean) => setTableGroupsExpanded(collapseKey, allGroupPaths, expand),
    };
  }, [allGroupPaths, collapseKey, collapseState.collapsedGroups, topLevelGroupPaths]);

  const parentCollapse = useMemo(() => {
    if (parentsWithChildren.size === 0) return undefined;
    const anyExpanded = [...parentsWithChildren].some((id) => collapseState.expandedParents.has(id));
    return {
      anyExpanded,
      disabled: editingSubtask,
      onToggle: (expand: boolean) => setTableParentsExpanded(collapseKey, parentsWithChildren, expand),
    };
  }, [collapseKey, collapseState.expandedParents, editingSubtask, parentsWithChildren]);

  const createItemWithExpand = useCallback(
    async (raw: Parameters<TableToolbarProps['createItem']>[0]) => {
      const res = await toolbarProps.createItem(raw);
      if (res.ok && raw.parentId) {
        expandTableParent(collapseKey, raw.parentId);
      }
      return res;
    },
    [collapseKey, toolbarProps],
  );
  const bulkSelectionActive = !toolbarProps.readOnly && !toolbarProps.archived && selected.length > 0;
  const [, setWorkspaceQuery] = useQueryStates(workspaceQueryParsers, SERVER_QUERY_OPTIONS);
  const handleSortChange = useCallback(
    (column: BuiltinColumnKey, multi: boolean) => {
      void setWorkspaceQuery(({ config }) => {
        const current = config ?? tableProps.config;
        const sort = nextSortAfterHeaderClick(current.sort, column, { multi });
        return { config: { ...current, sort }, cursor: null };
      });
    },
    [setWorkspaceQuery, tableProps.config],
  );

  // 仅排序变化时保留滚动位置、焦点和普通快速创建草稿（切换或丢失父项时由 QuickCreateRow 清空草稿）。
  const tableKey = JSON.stringify([
    withQueryParams(tableProps.href, { config: null }),
    { ...tableProps.config, sort: undefined },
  ]);
  const hasCustomColumnWidths = Object.keys(columnWidths).length > 0;

  return (
    <div className="flex flex-col gap-2 md:min-h-0 md:flex-1">
      <TableToolbar
        {...toolbarProps}
        createItem={createItemWithExpand}
        groupCollapse={groupCollapse}
        parentCollapse={parentCollapse}
        hasCustomColumnWidths={hasCustomColumnWidths}
        onResetColumnWidths={resetAllStoredColumnWidths}
        selectedParent={selectedParent}
        bulkSelectionActive={bulkSelectionActive}
        bulkSlotRef={setBulkSlot}
      />
      <WorkTable
        key={tableKey}
        {...tableProps}
        createItem={tableProps.createItem ? createItemWithExpand : undefined}
        selected={selected}
        onSelectedChange={handleSelectedChange}
        onEditingSubtaskChange={setEditingSubtask}
        selectedParent={selectedParent}
        bulkSlot={bulkSlot}
        onSortChange={handleSortChange}
        columnWidths={columnWidths}
        onCommitColumnWidth={handleCommitColumnWidth}
        onResetColumnWidth={handleResetColumnWidth}
      />
    </div>
  );
}
