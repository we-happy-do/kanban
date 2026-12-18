import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { TableRow } from '@/server/views/queries';
import type { TableSummary } from '@/shared/table-summary';
import { defaultView } from '@/shared/view-config';
import type { Status } from '@/shared/work-item-types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock('nuqs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('nuqs')>();
  return {
    ...actual,
    useQueryStates: () => [{ item: null, drawerProject: null }, vi.fn()],
  };
});

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    scroll: _scroll,
    prefetch: _prefetch,
    ...rest
  }: {
    href: string;
    children?: ReactNode;
    scroll?: boolean;
    prefetch?: boolean;
    [key: string]: unknown;
  }) => {
    void _scroll;
    void _prefetch;
    return createElement('a', { href, ...rest }, children);
  },
}));

vi.mock('@/ui/workspace/toast', () => ({
  notifySuccess: vi.fn(),
}));

const projectId = '11111111-1111-4111-8111-111111111111';
const statusTodoId = '22222222-2222-4222-8222-222222222201';
const statusDoingId = '22222222-2222-4222-8222-222222222202';

const project: ProjectRef = {
  id: projectId,
  code: 'SUM',
  name: '汇总测试项目',
  description: '',
  color: null,
  archivedAt: null,
  requiredBuiltinFields: [],
};

const statuses: Status[] = [
  {
    id: statusTodoId,
    name: '未开始',
    category: 'unstarted',
    color: 'slate',
    position: 1,
    enabled: true,
    isDefault: true,
    applicableTypes: ['task', 'requirement', 'defect'],
  },
  {
    id: statusDoingId,
    name: '进行中',
    category: 'started',
    color: 'blue',
    position: 2,
    enabled: true,
    isDefault: false,
    applicableTypes: ['task', 'requirement', 'defect'],
  },
];

const members: ProjectMember[] = [
  { id: '33333333-3333-4333-8333-333333333301', displayName: '成员甲', role: 'member', active: true, assignable: true },
];

function makeRow(overrides: Partial<TableRow> & Pick<TableRow, 'id' | 'number' | 'title'>): TableRow {
  return {
    projectId,
    description: '',
    type: 'task',
    statusId: statusTodoId,
    statusName: '未开始',
    statusCategory: 'unstarted',
    statusColor: 'slate',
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
    blockedByCount: 0,
    estimateRolledUp: false,
    depth: 0,
    childProgress: null,
    customFields: {},
    version: 1,
    archivedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

const textOf = (html: string) => html.replace(/<[^>]+>/g, '');

describe('P8 Task 11: table-summary-row & WorkTable summary mounting', () => {
  test('GroupSummaryBadge renders only when estimateDaysCount > 0 without dedup tooltip', async () => {
    const { GroupSummaryBadge } = await import('@/ui/table/table-summary-row');

    const emptyEstimate: TableSummary = {
      totalCount: 2,
      estimateDaysSum: 0,
      estimateDaysCount: 0,
      dedupedParentCount: 1,
    };
    expect(renderToStaticMarkup(createElement(GroupSummaryBadge, { summary: emptyEstimate }))).toBe('');

    const withoutDedup: TableSummary = {
      totalCount: 2,
      estimateDaysSum: 3.5,
      estimateDaysCount: 2,
      dedupedParentCount: 0,
    };
    const noDedupHtml = renderToStaticMarkup(createElement(GroupSummaryBadge, { summary: withoutDedup }));
    expect(noDedupHtml).toContain('· 预估人天 3.5');
    expect(noDedupHtml).not.toContain('title=');

    const withDedup: TableSummary = {
      totalCount: 3,
      estimateDaysSum: 5,
      estimateDaysCount: 2,
      dedupedParentCount: 1,
    };
    const withDedupHtml = renderToStaticMarkup(createElement(GroupSummaryBadge, { summary: withDedup }));
    expect(withDedupHtml).toContain('· 预估人天 5');
    expect(withDedupHtml).not.toContain('已自动去重');
  });

  test('TableSummaryInline shows totalCount and conditional estimate on one line', async () => {
    const { TableSummaryInline } = await import('@/ui/table/table-summary-row');

    expect(
      renderToStaticMarkup(
        createElement(TableSummaryInline, {
          summary: { totalCount: 0, estimateDaysSum: 0, estimateDaysCount: 0, dedupedParentCount: 0 },
        }),
      ),
    ).toBe('');

    const noEstHtml = renderToStaticMarkup(
      createElement(TableSummaryInline, {
        summary: { totalCount: 4, estimateDaysSum: 0, estimateDaysCount: 0, dedupedParentCount: 0 },
      }),
    );
    expect(noEstHtml).toContain('aria-label="表格汇总"');
    expect(textOf(noEstHtml)).toContain('共 4 项');
    expect(noEstHtml).not.toContain('预估');

    const withEstHtml = renderToStaticMarkup(
      createElement(TableSummaryInline, {
        summary: { totalCount: 3, estimateDaysSum: 5, estimateDaysCount: 2, dedupedParentCount: 1 },
      }),
    );
    expect(textOf(withEstHtml)).toContain('共 3 项');
    expect(textOf(withEstHtml)).toContain(' · 预估人天 5');
    expect(withEstHtml).not.toContain('已自动去重');
  });

  test('WorkTable shows inline summary (no tfoot) in flat mode and GroupSummaryBadge + inline summary in grouped mode', async () => {
    const { WorkTable } = await import('@/ui/table/work-table');

    const parent = makeRow({ id: 'item-p', number: 1, title: '父需求', estimateDays: 10 });
    const child = makeRow({
      id: 'item-c',
      number: 2,
      title: '子任务',
      parentId: 'item-p',
      statusId: statusDoingId,
      statusName: '进行中',
      statusCategory: 'started',
      statusPosition: 2,
      estimateDays: 3,
    });
    const standalone = makeRow({ id: 'item-s', number: 3, title: '独立项', estimateDays: 2 });

    const flatHtml = renderToStaticMarkup(
      createElement(WorkTable, {
        project,
        scope: { kind: 'backlog' },
        statuses,
        members,
        iterations: [],
        config: { ...defaultView, titlePinned: true },
        result: {
          kind: 'flat',
          items: [parent],
          nextCursor: 'next-cursor',
          summary: { totalCount: 55, estimateDaysSum: 5, estimateDaysCount: 2, dedupedParentCount: 1 },
        },
        archived: false,
        href: `/projects/${projectId}`,
        mutate: vi.fn(async () => ({ ok: true as const })),
      }),
    );
    expect(flatHtml).not.toContain('<tfoot>');
    expect(textOf(flatHtml)).toContain('共 55 项');
    expect(textOf(flatHtml)).toContain(' · 预估人天 5');
    expect(flatHtml).not.toContain('已自动去重');

    const groupedHtml = renderToStaticMarkup(
      createElement(WorkTable, {
        project,
        scope: { kind: 'backlog' },
        statuses,
        members,
        iterations: [],
        config: { ...defaultView, groupBy: ['status'] },
        result: {
          kind: 'grouped',
          groups: [
            {
              key: statusTodoId,
              label: '未开始',
              count: 2,
              summary: { totalCount: 2, estimateDaysSum: 12, estimateDaysCount: 2, dedupedParentCount: 0 },
              children: [],
              rows: [parent, standalone],
            },
            {
              key: statusDoingId,
              label: '进行中',
              count: 1,
              summary: { totalCount: 1, estimateDaysSum: 3, estimateDaysCount: 1, dedupedParentCount: 0 },
              children: [],
              rows: [child],
            },
          ],
          summary: { totalCount: 3, estimateDaysSum: 5, estimateDaysCount: 2, dedupedParentCount: 1 },
        },
        archived: false,
        href: `/projects/${projectId}`,
        mutate: vi.fn(async () => ({ ok: true as const })),
      }),
    );
    expect(groupedHtml).not.toContain('<tfoot>');
    expect(groupedHtml).toContain('未开始（2）');
    expect(groupedHtml).toContain('· 预估人天 12');
    expect(groupedHtml).toContain('进行中（1）');
    expect(groupedHtml).toContain('· 预估人天 3');
    expect(textOf(groupedHtml)).toContain('共 3 项');
    expect(textOf(groupedHtml)).toContain('共 3 项 · 预估人天 5');
    expect(groupedHtml).not.toContain('已自动去重');
  });
});
