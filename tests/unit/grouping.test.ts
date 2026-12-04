import { expect, test } from 'vitest';

test('groups only matching rows in status order and nests up to three levels', async () => {
  const { groupRows } = await import('../../src/server/views/queries');
  const sample = (
    id: string,
    statusId: string,
    statusPosition: number,
    assigneeId: string | null,
    priority: 'high' | 'normal',
  ) => ({
    id,
    statusId,
    statusPosition,
    assigneeId,
    priority,
    type: 'task' as const,
    statusName: statusId,
    assigneeName: assigneeId,
  });
  const rows = [
    sample('1', 'done', 3, null, 'normal'),
    sample('2', 'open', 1, 'Kim', 'high'),
    sample('3', 'open', 1, 'Kim', 'high'),
  ];
  const groups = groupRows(rows, ['status', 'assignee', 'priority']);
  expect(groups.map((g) => [g.key, g.count])).toEqual([
    ['open', 2],
    ['done', 1],
  ]);
  expect(groups[0].children[0]).toMatchObject({
    key: 'Kim',
    count: 2,
    children: [{ key: 'high', count: 2, rows: [{ id: '2' }, { id: '3' }] }],
  });
  expect(groups[1].children[0]).toMatchObject({ key: 'unassigned' });
});
