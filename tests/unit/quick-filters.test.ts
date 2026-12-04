import { expect, test } from 'vitest';

const pid = '11111111-1111-4111-8111-111111111111';
const iterId = '22222222-2222-4222-8222-222222222222';

test('parseQuickFilters deduplicates, drops invalid keys, and returns canonical order', async () => {
  const { parseQuickFilters, formatQuickFilters, quickFilterKeys } =
    await import('../../src/server/views/quick-filters');
  expect(quickFilterKeys).toEqual(['mine', 'open', 'overdue', 'high']);
  expect(parseQuickFilters(undefined)).toEqual([]);
  expect(parseQuickFilters('')).toEqual([]);
  expect(parseQuickFilters('mine,overdue,invalid,mine')).toEqual(['mine', 'overdue']);
  expect(parseQuickFilters('high,open,mine,overdue')).toEqual(['mine', 'open', 'overdue', 'high']);
  expect(formatQuickFilters([])).toBeNull();
  expect(formatQuickFilters(['high', 'mine', 'high'])).toBe('mine,high');
});

test('boardQuickFilters strips open without dropping other quick filters', async () => {
  const { boardQuickFilters } = await import('../../src/server/views/quick-filters');
  expect(boardQuickFilters(['mine', 'open', 'overdue', 'high'])).toEqual(['mine', 'overdue', 'high']);
  expect(boardQuickFilters(['open'])).toEqual([]);
  expect(boardQuickFilters(['high', 'mine'])).toEqual(['mine', 'high']);
});

test('resolveScopeRedirect preserves qf on table and board scope switches', async () => {
  const { resolveScopeRedirect } = await import('../../src/ui/workspace/model');
  const tableUrl = new URL(
    resolveScopeRedirect('table', pid, iterId, { q: 'bug', qf: 'mine,open', view: 'v1' }),
    'http://localhost',
  );
  expect(tableUrl.searchParams.get('qf')).toBe('mine,open');

  const boardUrl = new URL(
    resolveScopeRedirect('board', pid, iterId, { qf: 'mine,open', swimlanes: true }),
    'http://localhost',
  );
  expect(boardUrl.searchParams.get('tab')).toBe('board');
  expect(boardUrl.searchParams.get('qf')).toBe('mine,open');
});
