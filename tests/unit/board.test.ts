import { expect, test } from 'vitest';
import type { TableRow } from '../../src/server/views/queries';
import type { Status } from '../../src/server/work-items/types';

const status = (id: string, position: number, enabled = true): Status => ({
  id,
  name: id,
  position,
  enabled,
  isDefault: false,
  category: 'started',
});
const row = (id: string, extra: Partial<TableRow> = {}): TableRow => ({
  id,
  statusId: 'open',
  statusName: 'open',
  statusPosition: 1,
  assigneeId: null,
  assigneeName: null,
  assigneeActive: null,
  priority: 'normal',
  dueDate: null,
  type: 'task',
  title: id,
  description: '',
  statusCategory: 'unstarted',
  archivedAt: null,
  version: 1,
  number: 1,
  projectId: 'project',
  scope: { kind: 'backlog' },
  createdAt: '2026-01-01T00:00:00Z',
  ...extra,
});

test('ignores_only_status_filter_and_preserves_empty_active_columns', async () => {
  const { boardFilters, buildBoard } = await import('../../src/ui/board/model');
  expect(
    boardFilters({ statusIds: ['open'], priorities: ['urgent'], types: ['defect'], assignees: ['unassigned'] }),
  ).toEqual({ priorities: ['urgent'], types: ['defect'], assignees: ['unassigned'] });
  const board = buildBoard([status('done', 4), status('disabled', 2, false), status('open', 1)], [row('card')], true);
  expect(board.lanes[0].columns.map((c) => [c.status.id, c.items.length])).toEqual([
    ['open', 1],
    ['done', 0],
  ]);
  expect(board.lanes[0].id).toBe('unassigned');
});

test('orders_cards_with_null_due_last_and_id_tiebreak', async () => {
  const { buildBoard } = await import('../../src/ui/board/model');
  const items = [
    row('z'),
    row('b', { dueDate: '2026-01-01' }),
    row('a', { dueDate: '2026-01-01' }),
    row('urgent', { priority: 'urgent' }),
    row('next', { dueDate: '2026-01-05' }),
  ];
  expect(buildBoard([status('open', 1)], items, false).lanes[0].columns[0].items.map((w) => w.id)).toEqual([
    'urgent',
    'a',
    'b',
    'next',
    'z',
  ]);
});

test('rejects_same_column_and_cross_lane_drops', async () => {
  const { canDrop } = await import('../../src/ui/board/model');
  const source = { statusId: 'open', laneId: 'alice' };
  expect(canDrop(source, { statusId: 'open', laneId: 'alice' })).toBe(false);
  expect(canDrop(source, { statusId: 'done', laneId: 'bob' })).toBe(false);
  expect(canDrop(source, { statusId: 'done', laneId: 'alice' })).toBe(true);
});
