import { expect, test } from 'vitest';

const pid = '11111111-1111-4111-8111-111111111111';
const iterId = '22222222-2222-4222-8222-222222222222';

test('formatIterationRange formats start and end dates with tilde separator', async () => {
  const { formatIterationRange } = await import('../../src/ui/workspace/model');
  expect(formatIterationRange({ startsOn: '2026-11-01', endsOn: '2026-11-10' })).toBe('2026-11-01 ~ 2026-11-10');
});

test('countActiveFilters counts non-empty filter dimensions', async () => {
  const { countActiveFilters } = await import('../../src/ui/workspace/model');
  expect(countActiveFilters({})).toBe(0);
  expect(countActiveFilters({ statusIds: [], assignees: [], types: [], priorities: [], customFields: {} })).toBe(0);
  expect(countActiveFilters({ statusIds: ['a', 'b'], types: ['task'] })).toBe(2);
  expect(countActiveFilters({ assignees: ['unassigned'], priorities: ['high', 'urgent'], statusIds: [] })).toBe(2);
  expect(
    countActiveFilters({
      types: ['task'],
      customFields: {
        '22222222-2222-4222-8222-222222222221': ['33333333-3333-4333-8333-333333333331'],
        '22222222-2222-4222-8222-222222222222': [],
      },
    }),
  ).toBe(2);
});

test('resolveScopeRedirect handles stats, changes, board, and table scope switches', async () => {
  const { resolveScopeRedirect } = await import('../../src/ui/workspace/model');

  expect(resolveScopeRedirect('stats', pid, 'backlog', { type: 'task' })).toBe(`/projects/${pid}?scope=backlog`);

  const statsIter = resolveScopeRedirect('stats', pid, iterId, { type: 'defect' });
  expect(statsIter).toBe(`/projects/${pid}/stats?scope=${iterId}&type=defect`);

  const from = '2026-10-01T00:00:00+08:00';
  const to = '2026-10-10T23:59:59+08:00';
  const changesUrl = new URL(
    resolveScopeRedirect('changes', pid, 'backlog', { from, to, type: 'all' }),
    'http://localhost',
  );
  expect(changesUrl.pathname).toBe(`/projects/${pid}/changes`);
  expect(changesUrl.searchParams.get('scope')).toBe('backlog');
  expect(changesUrl.searchParams.get('from')).toBe(from);
  expect(changesUrl.searchParams.get('to')).toBe(to);
  expect(changesUrl.searchParams.get('type')).toBe('all');
  expect(changesUrl.searchParams.has('cursor')).toBe(false);

  const boardUrl = new URL(
    resolveScopeRedirect('board', pid, iterId, { q: 'abc', swimlanes: true }),
    'http://localhost',
  );
  expect(boardUrl.pathname).toBe(`/projects/${pid}`);
  expect(boardUrl.searchParams.get('scope')).toBe(iterId);
  expect(boardUrl.searchParams.get('tab')).toBe('board');
  expect(boardUrl.searchParams.get('lanes')).toBe('1');
  expect(boardUrl.searchParams.get('q')).toBe('abc');
  expect(boardUrl.searchParams.has('archived')).toBe(false);

  const tableUrl = new URL(
    resolveScopeRedirect('table', pid, iterId, { q: 'hello', view: 'view-1' }),
    'http://localhost',
  );
  expect(tableUrl.pathname).toBe(`/projects/${pid}`);
  expect(tableUrl.searchParams.get('scope')).toBe(iterId);
  expect(tableUrl.searchParams.get('q')).toBe('hello');
  expect(tableUrl.searchParams.get('view')).toBe('view-1');
  expect(tableUrl.searchParams.has('tab')).toBe(false);
  expect(tableUrl.searchParams.has('archived')).toBe(false);
});
