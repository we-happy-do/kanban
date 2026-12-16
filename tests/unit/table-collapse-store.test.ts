import { beforeEach, describe, expect, it } from 'vitest';
import {
  collectGroupPaths,
  expandTableParent,
  flattenDisplayedGroupRows,
  getTableCollapseState,
  joinGroupPath,
  resetTableCollapseStoreForTest,
  setTableCollapseState,
  subscribeTableCollapse,
  tableCollapseStorageKey,
} from '@/ui/table/table-collapse-store';

describe('table-collapse-store', () => {
  beforeEach(() => {
    resetTableCollapseStoreForTest();
  });

  it('builds isolated storage keys per project and scope', () => {
    expect(tableCollapseStorageKey('proj-1', { kind: 'backlog' })).toBe('proj-1:backlog');
    expect(tableCollapseStorageKey('proj-1', { kind: 'iteration', iterationId: 'iter-9' })).toBe(
      'proj-1:iteration:iter-9',
    );
    expect(tableCollapseStorageKey('proj-2', { kind: 'backlog' })).not.toBe(
      tableCollapseStorageKey('proj-1', { kind: 'backlog' }),
    );
  });

  it('defaults to empty expanded sets (all collapsed)', () => {
    const state = getTableCollapseState('proj-1:backlog');
    expect(state.expandedParents.size).toBe(0);
    expect(state.expandedGroups.size).toBe(0);
  });

  it('persists expanded parents and groups per key and isolates other keys', () => {
    const keyA = tableCollapseStorageKey('proj-1', { kind: 'backlog' });
    const keyB = tableCollapseStorageKey('proj-1', { kind: 'iteration', iterationId: 'iter-1' });

    setTableCollapseState(keyA, {
      expandedParents: new Set(['parent-1']),
      expandedGroups: new Set(['status:todo', joinGroupPath('status:todo', 'priority:high')]),
    });

    const restoredA = getTableCollapseState(keyA);
    expect([...restoredA.expandedParents]).toEqual(['parent-1']);
    expect([...restoredA.expandedGroups]).toEqual(['status:todo', 'status:todo\0priority:high']);

    const restoredB = getTableCollapseState(keyB);
    expect(restoredB.expandedParents.size).toBe(0);
    expect(restoredB.expandedGroups.size).toBe(0);
  });

  it('returns defensive copies so external mutation cannot corrupt stored state', () => {
    const key = 'proj-1:backlog';
    const parents = new Set(['p1']);
    const groups = new Set(['g1']);
    setTableCollapseState(key, { expandedParents: parents, expandedGroups: groups });
    parents.add('p2');
    groups.add('g2');

    const stored = getTableCollapseState(key);
    expect([...stored.expandedParents]).toEqual(['p1']);
    expect([...stored.expandedGroups]).toEqual(['g1']);
  });

  it('collects unique multi-level group paths even when sibling groups share child keys', () => {
    const paths = collectGroupPaths([
      {
        key: 'status:todo',
        children: [
          { key: 'priority:high', children: [] },
          { key: 'priority:low', children: [] },
        ],
      },
      {
        key: 'status:doing',
        children: [{ key: 'priority:high', children: [] }],
      },
    ]);

    expect(paths).toEqual([
      'status:todo',
      'status:todo\0priority:high',
      'status:todo\0priority:low',
      'status:doing',
      'status:doing\0priority:high',
    ]);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('clears all stored entries on reset', () => {
    setTableCollapseState('proj-1:backlog', {
      expandedParents: new Set(['p1']),
      expandedGroups: new Set(['g1']),
    });
    resetTableCollapseStoreForTest();
    const state = getTableCollapseState('proj-1:backlog');
    expect(state.expandedParents.size).toBe(0);
    expect(state.expandedGroups.size).toBe(0);
  });

  it('excludes rows inside collapsed groups and collapsed parents when flattening displayed rows', () => {
    const groups = [
      {
        key: 'status:todo',
        rows: [],
        children: [
          {
            key: 'priority:high',
            rows: [
              { id: 'p1', depth: 0 as const, parentId: null },
              { id: 'c1', depth: 1 as const, parentId: 'p1' },
            ],
            children: [],
          },
        ],
      },
      {
        key: 'status:doing',
        rows: [{ id: 'p2', depth: 0 as const, parentId: null }],
        children: [],
      },
    ];

    expect(flattenDisplayedGroupRows(groups, new Set(), new Set()).map((r) => r.id)).toEqual([]);
    expect(
      flattenDisplayedGroupRows(
        groups,
        new Set(['status:todo', joinGroupPath('status:todo', 'priority:high')]),
        new Set(),
      ).map((r) => r.id),
    ).toEqual(['p1']);
    expect(
      flattenDisplayedGroupRows(
        groups,
        new Set(['status:todo', joinGroupPath('status:todo', 'priority:high')]),
        new Set(['p1']),
      ).map((r) => r.id),
    ).toEqual(['p1', 'c1']);
  });

  it('notifies subscribers only for the matching storage key when expanding a parent', () => {
    let callsA = 0;
    let callsB = 0;
    const unsubA = subscribeTableCollapse('proj-1:backlog', () => {
      callsA += 1;
    });
    const unsubB = subscribeTableCollapse('proj-2:backlog', () => {
      callsB += 1;
    });

    expandTableParent('proj-1:backlog', 'parent-42');
    expect(callsA).toBe(1);
    expect(callsB).toBe(0);
    expect([...getTableCollapseState('proj-1:backlog').expandedParents]).toEqual(['parent-42']);

    // Idempotent when already expanded
    expandTableParent('proj-1:backlog', 'parent-42');
    expect(callsA).toBe(1);

    unsubA();
    unsubB();
  });
});
