// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { defaultView } from '@/shared/view-config';
import { UI_IDS, makeMember, makeProject, makeStatus, makeTableRow } from '../support/ui-fixtures';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('nuqs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('nuqs')>()),
  useQueryStates: () => [{ item: null, drawerProject: null }, vi.fn()],
}));
vi.mock('next/link', async () => ({ default: (await import('../support/ui-fixtures')).MockNextLink }));
vi.mock('@/ui/workspace/toast', () => ({ notifySuccess: vi.fn() }));

const project = makeProject({ code: 'SUM', name: '汇总测试项目' });
const statuses = [
  makeStatus({ name: '未开始' }),
  makeStatus({
    id: UI_IDS.statusDoing,
    name: '进行中',
    category: 'started',
    color: 'blue',
    position: 2,
    isDefault: false,
  }),
];
const members = [makeMember({ displayName: '成员甲', role: 'member' })];

describe('P8 Task 11: table-summary-row & WorkTable summary mounting', () => {
  test('GroupSummaryBadge renders only when estimateDaysCount > 0 without dedup tooltip', async () => {
    const { GroupSummaryBadge } = await import('@/ui/table/table-summary-row');
    const { container, rerender } = render(
      <GroupSummaryBadge
        summary={{ totalCount: 2, estimateDaysSum: 0, estimateDaysCount: 0, dedupedParentCount: 1 }}
      />,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <GroupSummaryBadge
        summary={{ totalCount: 2, estimateDaysSum: 3.5, estimateDaysCount: 2, dedupedParentCount: 0 }}
      />,
    );
    expect(container.textContent).toContain('· 预估人天 3.5');
    expect(container.querySelector('[title]')).toBeNull();

    rerender(
      <GroupSummaryBadge
        summary={{ totalCount: 3, estimateDaysSum: 5, estimateDaysCount: 2, dedupedParentCount: 1 }}
      />,
    );
    expect(container.textContent).toContain('· 预估人天 5');
    expect(container.textContent).not.toContain('已自动去重');
  });

  test('TableSummaryInline shows totalCount and conditional estimate on one line', async () => {
    const { TableSummaryInline } = await import('@/ui/table/table-summary-row');
    const { container, rerender } = render(
      <TableSummaryInline
        summary={{ totalCount: 0, estimateDaysSum: 0, estimateDaysCount: 0, dedupedParentCount: 0 }}
      />,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <TableSummaryInline
        summary={{ totalCount: 4, estimateDaysSum: 0, estimateDaysCount: 0, dedupedParentCount: 0 }}
      />,
    );
    expect(container.querySelector('[aria-label="表格汇总"]')).not.toBeNull();
    expect(container.textContent).toContain('共 4 项');
    expect(container.textContent).not.toContain('预估');

    rerender(
      <TableSummaryInline
        summary={{ totalCount: 3, estimateDaysSum: 5, estimateDaysCount: 2, dedupedParentCount: 1 }}
      />,
    );
    expect(container.textContent).toContain('共 3 项 · 预估人天 5');
    expect(container.textContent).not.toContain('已自动去重');
  });

  test('WorkTable shows inline summary (no tfoot) in flat mode and GroupSummaryBadge + inline summary in grouped mode', async () => {
    const { WorkTable } = await import('@/ui/table/work-table');
    const parent = makeTableRow({ id: 'item-p', number: 1, title: '父需求', statusName: '未开始', estimateDays: 10 });
    const child = makeTableRow({
      id: 'item-c',
      number: 2,
      title: '子任务',
      parentId: 'item-p',
      statusId: UI_IDS.statusDoing,
      statusName: '进行中',
      statusCategory: 'started',
      statusPosition: 2,
      estimateDays: 3,
    });
    const standalone = makeTableRow({
      id: 'item-s',
      number: 3,
      title: '独立项',
      statusName: '未开始',
      estimateDays: 2,
    });
    const baseProps = {
      project,
      scope: { kind: 'backlog' as const },
      statuses,
      members,
      iterations: [],
      archived: false,
      href: `/projects/${UI_IDS.project}`,
      mutate: vi.fn(async () => ({ ok: true as const })),
    };

    const { container, rerender } = render(
      <WorkTable
        {...baseProps}
        config={{ ...defaultView, titlePinned: true }}
        result={{
          kind: 'flat',
          items: [parent],
          nextCursor: 'next-cursor',
          summary: { totalCount: 55, estimateDaysSum: 5, estimateDaysCount: 2, dedupedParentCount: 1 },
        }}
      />,
    );
    expect(container.querySelector('tfoot')).toBeNull();
    expect(container.textContent).toContain('共 55 项 · 预估人天 5');
    expect(container.textContent).not.toContain('已自动去重');

    rerender(
      <WorkTable
        {...baseProps}
        config={{ ...defaultView, groupBy: ['status'] }}
        result={{
          kind: 'grouped',
          groups: [
            {
              key: UI_IDS.statusTodo,
              label: '未开始',
              count: 2,
              summary: { totalCount: 2, estimateDaysSum: 12, estimateDaysCount: 2, dedupedParentCount: 0 },
              children: [],
              rows: [parent, standalone],
            },
            {
              key: UI_IDS.statusDoing,
              label: '进行中',
              count: 1,
              summary: { totalCount: 1, estimateDaysSum: 3, estimateDaysCount: 1, dedupedParentCount: 0 },
              children: [],
              rows: [child],
            },
          ],
          summary: { totalCount: 3, estimateDaysSum: 5, estimateDaysCount: 2, dedupedParentCount: 1 },
        }}
      />,
    );
    expect(container.querySelector('tfoot')).toBeNull();
    for (const txt of ['未开始（2）', '· 预估人天 12', '进行中（1）', '· 预估人天 3', '共 3 项 · 预估人天 5']) {
      expect(container.textContent).toContain(txt);
    }
    expect(container.textContent).not.toContain('已自动去重');
  });
});
