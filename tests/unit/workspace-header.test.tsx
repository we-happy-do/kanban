// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { countActiveFilters, formatIterationRange, resolveScopeRedirect } from '@/shared/workspace-model';
import { UI_IDS, makeProject } from '../support/ui-fixtures';

vi.mock('next/link', async () => ({ default: (await import('../support/ui-fixtures')).MockNextLink }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }) }));
vi.mock('../../src/ui/workspace/iteration-rollover-dialog', () => ({
  IterationRolloverButton: () => <button type="button">结转迭代</button>,
}));

const { project: pid, iter: iterId } = UI_IDS;

test('formatIterationRange formats start and end dates with tilde separator', () => {
  expect(formatIterationRange({ startsOn: '2026-11-01', endsOn: '2026-11-10' })).toBe('2026-11-01 ~ 2026-11-10');
});

test('countActiveFilters counts non-empty filter dimensions', () => {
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

test('resolveScopeRedirect handles stats, changes, board, and table scope switches', () => {
  expect(resolveScopeRedirect('stats', pid, 'backlog', { type: 'task' })).toBe(`/projects/${pid}?scope=backlog`);
  expect(resolveScopeRedirect('stats', pid, iterId, { type: 'defect' })).toBe(
    `/projects/${pid}/stats?scope=${iterId}&type=defect`,
  );

  const from = '2026-10-01T00:00:00+08:00';
  const to = '2026-10-10T23:59:59+08:00';
  const changesUrl = new URL(
    resolveScopeRedirect('changes', pid, 'backlog', { from, to, type: 'all' }),
    'http://localhost',
  );
  expect(changesUrl.pathname).toBe(`/projects/${pid}/changes`);
  expect(Object.fromEntries(changesUrl.searchParams)).toEqual({ scope: 'backlog', from, to, type: 'all' });

  const boardUrl = new URL(
    resolveScopeRedirect('board', pid, iterId, { q: 'abc', swimlanes: true }),
    'http://localhost',
  );
  expect(boardUrl.pathname).toBe(`/projects/${pid}`);
  expect(Object.fromEntries(boardUrl.searchParams)).toEqual({ scope: iterId, tab: 'board', lanes: '1', q: 'abc' });

  const tableUrl = new URL(
    resolveScopeRedirect('table', pid, iterId, { q: 'hello', view: 'view-1' }),
    'http://localhost',
  );
  expect(tableUrl.pathname).toBe(`/projects/${pid}`);
  expect(Object.fromEntries(tableUrl.searchParams)).toEqual({ scope: iterId, q: 'hello', view: 'view-1' });
});

test('renders_header_tabs_and_scope_trigger_with_decorative_svg_icons_and_preserved_names', async () => {
  const { ProjectHeader } = await import('../../src/ui/workspace/project-header');
  const { container } = render(
    <ProjectHeader
      project={makeProject({ name: '核心平台', code: 'CORE' })}
      scope={{ kind: 'iteration', iterationId: iterId }}
      iterations={[{ id: iterId, name: 'Sprint 1', startsOn: '2026-11-01', endsOn: '2026-11-10', archivedAt: null }]}
      activeTab="table"
      admin
      tabHrefs={{
        table: `/projects/${pid}?scope=${iterId}`,
        board: `/projects/${pid}?scope=${iterId}&tab=board`,
        timeline: `/projects/${pid}?scope=${iterId}&tab=timeline`,
        stats: `/projects/${pid}/stats?scope=${iterId}`,
        changes: `/projects/${pid}/changes?scope=${iterId}`,
      }}
      switchScope={async () => {}}
    />,
  );

  expect(container.textContent).not.toContain('▾');
  const svgs = Array.from(container.querySelectorAll('svg'));
  expect(svgs.length).toBeGreaterThanOrEqual(7);
  for (const svg of svgs) expect(svg).toHaveAttribute('aria-hidden', 'true');

  const tabs = Array.from(container.querySelectorAll('a.ws-tab')).map((a) => a.textContent?.trim());
  expect(tabs).toEqual(['表格', '看板', '时间线', '成员统计', '变更记录']);
});
