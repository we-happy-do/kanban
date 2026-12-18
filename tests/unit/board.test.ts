import { expect, test } from 'vitest';
import type { TableRow } from '../../src/server/views/queries';
import type { Status } from '../../src/server/work-items/types';

const status = (id: string, position: number, enabled = true): Status => ({
  id,
  name: id,
  color: null,
  position,
  enabled,
  isDefault: false,
  applicableTypes: ['task', 'requirement', 'defect'],
  category: 'started',
});
const row = (id: string, extra: Partial<TableRow> = {}): TableRow => ({
  id,
  statusId: 'open',
  statusName: 'open',
  statusColor: null,
  statusPosition: 1,
  assigneeId: null,
  assigneeName: null,
  assigneeActive: null,
  priority: 'normal',
  startDate: null,
  dueDate: null,
  estimateDays: null,
  type: 'task',
  title: id,
  description: '',
  statusCategory: 'unstarted',
  archivedAt: null,
  version: 1,
  number: 1,
  projectId: 'project',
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
  createdAt: '2026-01-01T00:00:00Z',
  ...extra,
});

test('ignores_only_status_filter_and_preserves_empty_active_columns', async () => {
  const { boardFilters, buildBoard } = await import('@/shared/board-model');
  const cfFilter = { '22222222-2222-4222-8222-222222222221': ['33333333-3333-4333-8333-333333333331'] };
  expect(
    boardFilters({
      statusIds: ['open'],
      priorities: ['urgent'],
      types: ['defect'],
      assignees: ['unassigned'],
      customFields: cfFilter,
    }),
  ).toEqual({ priorities: ['urgent'], types: ['defect'], assignees: ['unassigned'], customFields: cfFilter });
  const board = buildBoard([status('done', 4), status('disabled', 2, false), status('open', 1)], [row('card')], true);
  expect(board.lanes[0].columns.map((c) => [c.status.id, c.items.length])).toEqual([
    ['open', 1],
    ['done', 0],
  ]);
  expect(board.lanes[0].id).toBe('unassigned');
});

test('orders_cards_with_null_due_last_and_id_tiebreak', async () => {
  const { buildBoard } = await import('@/shared/board-model');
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
  const { canDrop } = await import('@/shared/board-model');
  const source = { statusId: 'open', laneId: 'alice' };
  expect(canDrop(source, { statusId: 'open', laneId: 'alice' })).toBe(false);
  expect(canDrop(source, { statusId: 'done', laneId: 'bob' })).toBe(false);
  expect(canDrop(source, { statusId: 'done', laneId: 'alice' })).toBe(true);
});

test('resolves_custom_status_color_and_category_defaults', async () => {
  const { resolveStatusColor, statusColorOptions } = await import('../../src/ui/workspace/status-colors');
  expect(statusColorOptions).toHaveLength(8);
  expect(resolveStatusColor(null, 'unstarted')).toBe('slate');
  expect(resolveStatusColor(undefined, 'started')).toBe('blue');
  expect(resolveStatusColor(null, 'completed')).toBe('emerald');
  expect(resolveStatusColor('violet', 'unstarted')).toBe('violet');
});

test('carries_card_type_status_color_and_card_field_prefs', async () => {
  const { buildBoard, defaultCardFields, parseCardFieldPrefs, isCardOverdue } = await import('@/shared/board-model');
  const board = buildBoard(
    [{ ...status('review', 1), color: 'violet' }],
    [row('card-1', { statusId: 'review', type: 'defect' })],
    false,
  );
  expect(board.lanes[0].columns[0].status.color).toBe('violet');
  expect(board.lanes[0].columns[0].items[0].type).toBe('defect');
  expect(defaultCardFields).toEqual({
    number: true,
    type: true,
    priority: true,
    assignee: true,
    startDate: false,
    dueDate: true,
    estimateDays: true,
    childProgress: true,
    customFields: {},
  });
  expect(parseCardFieldPrefs('{"number":false,"dueDate":false}')).toEqual({
    number: false,
    type: true,
    priority: true,
    assignee: true,
    startDate: false,
    dueDate: false,
    estimateDays: true,
    childProgress: true,
    customFields: {},
  });
  expect(parseCardFieldPrefs('not-json')).toEqual(defaultCardFields);
  expect(isCardOverdue('2026-01-01', 'started', '2026-01-02')).toBe(true);
  expect(isCardOverdue('2026-01-01', 'completed', '2026-01-02')).toBe(false);
  expect(isCardOverdue('2026-01-02', 'started', '2026-01-02')).toBe(false);
});

test('parseCardFieldPrefs_defaults_childProgress_true_for_legacy_storage', async () => {
  const { parseCardFieldPrefs } = await import('@/shared/board-model');
  const legacy = JSON.stringify({
    number: true,
    type: false,
    priority: true,
    assignee: false,
    dueDate: true,
  });
  expect(parseCardFieldPrefs(legacy)).toEqual({
    number: true,
    type: false,
    priority: true,
    assignee: false,
    startDate: false,
    dueDate: true,
    estimateDays: true,
    childProgress: true,
    customFields: {},
  });
  expect(
    parseCardFieldPrefs(
      JSON.stringify({
        childProgress: false,
        estimateDays: false,
        startDate: true,
        customFields: { f1: false, bad: 'yes' },
      }),
    ),
  ).toMatchObject({
    childProgress: false,
    estimateDays: false,
    startDate: true,
    customFields: { f1: false },
  });
});

test('parseCardFieldPrefs_defaults_estimateDays_true_and_startDate_false_for_legacy_storage', async () => {
  const { parseCardFieldPrefs } = await import('@/shared/board-model');
  const legacyWithoutSchedule = JSON.stringify({
    number: true,
    type: true,
    priority: false,
    assignee: true,
    dueDate: false,
    childProgress: false,
    customFields: {},
  });
  expect(parseCardFieldPrefs(legacyWithoutSchedule)).toEqual({
    number: true,
    type: true,
    priority: false,
    assignee: true,
    startDate: false,
    dueDate: false,
    estimateDays: true,
    childProgress: false,
    customFields: {},
  });
});

test('filters_board_columns_when_single_type_filter_is_active', async () => {
  const { buildBoard } = await import('@/shared/board-model');
  const statuses: Status[] = [
    { ...status('task', 1), applicableTypes: ['task'] },
    { ...status('requirement', 2), applicableTypes: ['requirement'] },
    status('shared', 3),
  ];
  const columns = (types: Status['applicableTypes']) =>
    buildBoard(statuses, [], false, types).lanes[0].columns.map((column) => column.status.id);
  expect(columns(['requirement'])).toEqual(['requirement', 'shared']);
  expect(columns([])).toEqual(['task', 'requirement', 'shared']);
  expect(columns(['task', 'requirement'])).toEqual(['task', 'requirement', 'shared']);
});
