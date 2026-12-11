import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

vi.mock('../../src/ui/workspace/iteration-rollover-dialog', () => ({
  IterationRolloverButton: () => createElement('button', { type: 'button' }, '结转迭代'),
}));

const pid = '11111111-1111-4111-8111-111111111111';
const iterId = '22222222-2222-4222-8222-222222222222';

test('formatIterationRange formats start and end dates with tilde separator', async () => {
  const { formatIterationRange } = await import('@/shared/workspace-model');
  expect(formatIterationRange({ startsOn: '2026-11-01', endsOn: '2026-11-10' })).toBe('2026-11-01 ~ 2026-11-10');
});

test('countActiveFilters counts non-empty filter dimensions', async () => {
  const { countActiveFilters } = await import('@/shared/workspace-model');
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
  const { resolveScopeRedirect } = await import('@/shared/workspace-model');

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

test('renders_header_tabs_and_scope_trigger_with_decorative_svg_icons_and_preserved_names', async () => {
  const { ProjectHeader } = await import('../../src/ui/workspace/project-header');
  const html = renderToStaticMarkup(
    createElement(ProjectHeader, {
      project: {
        id: pid,
        name: '核心平台',
        code: 'CORE',
        description: '',
        color: null,
        archivedAt: null,
        requiredBuiltinFields: [],
      },
      scope: { kind: 'iteration', iterationId: iterId },
      iterations: [
        {
          id: iterId,
          name: 'Sprint 1',
          startsOn: '2026-11-01',
          endsOn: '2026-11-10',
          archivedAt: null,
        },
      ],
      activeTab: 'table',
      admin: true,
      tabHrefs: {
        table: `/projects/${pid}?scope=${iterId}`,
        board: `/projects/${pid}?scope=${iterId}&tab=board`,
        timeline: `/projects/${pid}?scope=${iterId}&tab=timeline`,
        stats: `/projects/${pid}/stats?scope=${iterId}`,
        changes: `/projects/${pid}/changes?scope=${iterId}`,
      },
      switchScope: async () => {},
    }),
  );

  // Trigger must no longer render raw Unicode caret glyph
  expect(html).not.toContain('▾');

  // Decorative SVG icons must be present and every <svg> must carry aria-hidden="true"
  const svgTags = html.match(/<svg\b[^>]*>/g) ?? [];
  expect(svgTags.length).toBeGreaterThanOrEqual(7);
  for (const tag of svgTags) {
    expect(tag).toContain('aria-hidden="true"');
  }

  // Tab links must preserve exact Chinese accessible names
  const tabMatches = [...html.matchAll(/<a\b[^>]*class="ws-tab"[^>]*>([\s\S]*?)<\/a>/g)].map((m) =>
    m[1]
      .replace(/<svg\b[\s\S]*?<\/svg>/g, '')
      .replace(/<[^>]+>/g, '')
      .trim(),
  );
  expect(tabMatches).toEqual(['表格', '看板', '时间线', '成员统计', '变更记录']);
});
