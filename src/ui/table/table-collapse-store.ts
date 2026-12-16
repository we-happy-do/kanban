import type { Id, Scope } from '@/shared/contracts';

export type TableCollapseState = {
  expandedParents: ReadonlySet<Id>;
  collapsedGroups: ReadonlySet<string>;
};

type GroupPathNode = {
  readonly key: string;
  readonly children: readonly GroupPathNode[];
};

type GroupedRowLike = {
  readonly id: Id;
  readonly depth: 0 | 1;
  readonly parentId: Id | null;
};

type GroupedRowsNode<TRow extends GroupedRowLike> = {
  readonly key: string;
  readonly rows: readonly TRow[];
  readonly children: readonly GroupedRowsNode<TRow>[];
};

const GROUP_PATH_SEPARATOR = '\0';
const EMPTY_COLLAPSE_STATE: TableCollapseState = {
  expandedParents: new Set<Id>(),
  collapsedGroups: new Set<string>(),
};
const collapseStore = new Map<string, TableCollapseState>();
const listeners = new Set<(storageKey: string) => void>();

function notifyListeners(storageKey: string): void {
  for (const listener of listeners) {
    listener(storageKey);
  }
}

export function tableCollapseStorageKey(projectId: Id, scope: Scope): string {
  return scope.kind === 'iteration' ? `${projectId}:iteration:${scope.iterationId}` : `${projectId}:backlog`;
}

export function joinGroupPath(parentPath: string | null, key: string): string {
  return parentPath === null ? key : `${parentPath}${GROUP_PATH_SEPARATOR}${key}`;
}

export function collectGroupPaths(groups: readonly GroupPathNode[], parentPath: string | null = null): string[] {
  const paths: string[] = [];
  for (const group of groups) {
    const path = joinGroupPath(parentPath, group.key);
    paths.push(path);
    if (group.children.length > 0) {
      paths.push(...collectGroupPaths(group.children, path));
    }
  }
  return paths;
}

export function flattenDisplayedGroupRows<TRow extends GroupedRowLike>(
  groups: readonly GroupedRowsNode<TRow>[],
  collapsedGroups: ReadonlySet<string>,
  expandedParents: ReadonlySet<Id>,
  parentPath: string | null = null,
): TRow[] {
  const out: TRow[] = [];
  for (const g of groups) {
    const groupPath = joinGroupPath(parentPath, g.key);
    if (collapsedGroups.has(groupPath)) continue;
    if (g.children.length > 0) {
      out.push(...flattenDisplayedGroupRows(g.children, collapsedGroups, expandedParents, groupPath));
    } else {
      for (const row of g.rows) {
        if (!(row.depth === 1 && row.parentId && !expandedParents.has(row.parentId))) {
          out.push(row);
        }
      }
    }
  }
  return out;
}

export function getTableCollapseState(storageKey: string): TableCollapseState {
  const existing = collapseStore.get(storageKey);
  if (!existing) {
    return { expandedParents: new Set(), collapsedGroups: new Set() };
  }
  return {
    expandedParents: new Set(existing.expandedParents),
    collapsedGroups: new Set(existing.collapsedGroups),
  };
}

export function getTableCollapseSnapshot(storageKey: string): TableCollapseState {
  return collapseStore.get(storageKey) ?? EMPTY_COLLAPSE_STATE;
}

export function getServerTableCollapseSnapshot(): TableCollapseState {
  return EMPTY_COLLAPSE_STATE;
}

export function setTableCollapseState(storageKey: string, next: TableCollapseState): void {
  collapseStore.set(storageKey, {
    expandedParents: new Set(next.expandedParents),
    collapsedGroups: new Set(next.collapsedGroups),
  });
  notifyListeners(storageKey);
}

export function expandTableParent(storageKey: string, parentId: Id): void {
  const current = getTableCollapseState(storageKey);
  if (current.expandedParents.has(parentId)) return;
  const nextParents = new Set(current.expandedParents);
  nextParents.add(parentId);
  setTableCollapseState(storageKey, {
    expandedParents: nextParents,
    collapsedGroups: current.collapsedGroups,
  });
}

export function setTableParentsExpanded(storageKey: string, parentIds: Iterable<Id>, expand: boolean): void {
  const current = getTableCollapseState(storageKey);
  const nextParents = new Set(current.expandedParents);
  for (const id of parentIds) {
    if (expand) nextParents.add(id);
    else nextParents.delete(id);
  }
  setTableCollapseState(storageKey, {
    expandedParents: nextParents,
    collapsedGroups: current.collapsedGroups,
  });
}

export function setTableGroupsExpanded(storageKey: string, groupPaths: Iterable<string>, expand: boolean): void {
  const current = getTableCollapseState(storageKey);
  const nextCollapsed = new Set(current.collapsedGroups);
  for (const path of groupPaths) {
    if (expand) nextCollapsed.delete(path);
    else nextCollapsed.add(path);
  }
  setTableCollapseState(storageKey, {
    expandedParents: current.expandedParents,
    collapsedGroups: nextCollapsed,
  });
}

export function subscribeTableCollapse(storageKey: string, listener: () => void): () => void {
  const wrapped = (changedKey: string) => {
    if (changedKey === storageKey) listener();
  };
  listeners.add(wrapped);
  return () => {
    listeners.delete(wrapped);
  };
}

export function resetTableCollapseStoreForTest(): void {
  collapseStore.clear();
  listeners.clear();
}
