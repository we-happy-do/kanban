'use client';

import { useSyncExternalStore } from 'react';
import {
  DEFAULT_TABLE_DENSITY,
  TABLE_DENSITY_STORAGE_KEY,
  getSafeLocalStorage,
  readStoredTableDensity,
  writeStoredTableDensity,
  type TableDensity,
} from './table-density';
import { TableToolbar, type TableToolbarProps } from './toolbar';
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

export function TableWorkspaceShell({ toolbarProps, tableProps }: TableWorkspaceShellProps) {
  const density = useSyncExternalStore(subscribeDensity, getDensitySnapshot, getServerDensitySnapshot);

  function handleDensityChange(next: TableDensity) {
    writeStoredTableDensity(next, getSafeLocalStorage());
    for (const listener of listeners) {
      listener();
    }
  }

  return (
    <div className="flex flex-col gap-3" data-density={density}>
      <TableToolbar {...toolbarProps} density={density} onDensityChange={handleDensityChange} />
      <WorkTable key={tableProps.href} {...tableProps} />
    </div>
  );
}
