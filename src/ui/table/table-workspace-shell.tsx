'use client';

import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import type { RowGroup } from '@/server/views/queries';
import type { Id } from '@/shared/contracts';
import type { TableRow } from '@/shared/view-config';
import type { SelectedParentRef } from '@/ui/workspace/create-item-dialog';
import {
  DEFAULT_TABLE_DENSITY,
  TABLE_DENSITY_STORAGE_KEY,
  getSafeLocalStorage,
  readStoredTableDensity,
  writeStoredTableDensity,
  type TableDensity,
} from './table-density';
import { TableToolbar, type TableToolbarProps } from './toolbar';
import { expandTableParent, tableCollapseStorageKey } from './table-collapse-store';
import { WorkTable, type WorkTableProps } from './work-table';

export type TableWorkspaceShellProps = {
  toolbarProps: Omit<TableToolbarProps, 'density' | 'onDensityChange'>;
  tableProps: WorkTableProps;
};

const listeners = new Set<() => void>();

function subscribeDensity(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === TABLE_DENSITY_STORAGE_KEY) {
      listener();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function getDensitySnapshot(): TableDensity {
  return readStoredTableDensity(getSafeLocalStorage());
}

function getServerDensitySnapshot(): TableDensity {
  return DEFAULT_TABLE_DENSITY;
}

function flattenGroups(groups: readonly RowGroup<TableRow>[]): TableRow[] {
  return groups.flatMap((g) => (g.children.length ? flattenGroups(g.children) : g.rows));
}

export function TableWorkspaceShell({ toolbarProps, tableProps }: TableWorkspaceShellProps) {
  const density = useSyncExternalStore(subscribeDensity, getDensitySnapshot, getServerDensitySnapshot);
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

  function handleDensityChange(next: TableDensity) {
    writeStoredTableDensity(next, getSafeLocalStorage());
    for (const listener of listeners) {
      listener();
    }
  }

  const collapseKey = tableCollapseStorageKey(tableProps.project.id, tableProps.scope);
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

  return (
    <div className="flex flex-col gap-2 md:min-h-0 md:flex-1" data-density={density}>
      <TableToolbar
        {...toolbarProps}
        createItem={createItemWithExpand}
        density={density}
        onDensityChange={handleDensityChange}
        selectedParent={selectedParent}
        bulkSelectionActive={bulkSelectionActive}
        bulkSlotRef={setBulkSlot}
      />
      <WorkTable
        key={tableProps.href}
        {...tableProps}
        createItem={tableProps.createItem ? createItemWithExpand : undefined}
        selected={selected}
        onSelectedChange={handleSelectedChange}
        selectedParent={selectedParent}
        bulkSlot={bulkSlot}
      />
    </div>
  );
}
