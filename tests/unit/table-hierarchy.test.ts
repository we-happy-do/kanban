import { expect, test } from 'vitest';
import type { TableRow } from '../../src/server/views/queries';
import { arrangeLeafHierarchy } from '@/shared/table-hierarchy';

const makeRow = (id: string, number: number, extra: Partial<TableRow> = {}): TableRow => ({
  id,
  projectId: 'proj-1',
  number,
  title: `Item ${number}`,
  description: '',
  type: 'task',
  statusId: 'status-1',
  statusName: '进行中',
  statusColor: null,
  statusCategory: 'started',
  statusPosition: 1,
  assigneeId: null,
  assigneeName: null,
  assigneeActive: null,
  priority: 'normal',
  startDate: null,
  dueDate: null,
  estimateDays: null,
  scope: { kind: 'backlog' },
  parentId: null,
  externalKey: null,
  externalUrl: null,
  parentNumber: null,
  parentArchived: false,
  childProgress: null,
  blockedByCount: 0,
  estimateRolledUp: false,
  customFields: {},
  depth: 0,
  version: 1,
  archivedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...extra,
});

test('nests_children_under_parent_within_same_leaf_group_and_marks_cross_group_orphans', () => {
  const parentA = makeRow('p-a', 1, { childProgress: { completed: 1, total: 2 } });
  const standalone = makeRow('s-1', 2);
  const orphanChild = makeRow('c-orphan', 3, {
    parentId: 'p-outside',
    parentNumber: 99,
    parentArchived: false,
  });
  const childA1 = makeRow('c-a1', 4, { parentId: 'p-a', parentNumber: 1 });
  const childA2 = makeRow('c-a2', 5, { parentId: 'p-a', parentNumber: 1 });

  // Input is already sorted in leaf sort order: p-a, s-1, c-orphan, c-a1, c-a2
  const arranged = arrangeLeafHierarchy([parentA, standalone, orphanChild, childA1, childA2]);

  expect(arranged.map((r) => ({ id: r.id, depth: r.depth, parentNumber: r.parentNumber }))).toEqual([
    { id: 'p-a', depth: 0, parentNumber: null },
    { id: 'c-a1', depth: 1, parentNumber: 1 },
    { id: 'c-a2', depth: 1, parentNumber: 1 },
    { id: 's-1', depth: 0, parentNumber: null },
    { id: 'c-orphan', depth: 0, parentNumber: 99 },
  ]);
});
