// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TIMELINE_MAX_ITEMS,
  buildTimelineRows,
  computeDependencyConnectors,
  resolveTimelineRange,
  type TimelineItem,
} from '@/shared/timeline-model';
import { defaultView } from '@/shared/view-config';
import { UI_IDS, makeProject, makeStatus, makeTimelineItem } from '../support/ui-fixtures';

const mockUpdateTimelineScheduleAction = vi.fn();
const mockToastError = vi.fn();
const mockToastSuccess = vi.fn();

vi.mock('@/actions/timeline', () => ({
  updateTimelineScheduleAction: (...a: unknown[]) => mockUpdateTimelineScheduleAction(...a),
}));
vi.mock('next/link', async () => ({ default: (await import('../support/ui-fixtures')).MockNextLink }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => `/projects/${UI_IDS.project}`,
  useSearchParams: () => new URLSearchParams(`scope=${UI_IDS.iter}&tab=timeline`),
}));
vi.mock('nuqs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('nuqs')>()),
  useQueryStates: () => [{ q: '', scale: null, group: null, item: null, drawerProject: null }, vi.fn()],
}));
vi.mock('sonner', () => ({
  toast: {
    error: (...a: unknown[]) => mockToastError(...a),
    success: (...a: unknown[]) => mockToastSuccess(...a),
    warning: vi.fn(),
    dismiss: vi.fn(),
  },
}));

import { TimelineBar } from '@/ui/timeline/timeline-bar';
import { TimelineConnectors } from '@/ui/timeline/timeline-connectors';
import { TimelineGrid } from '@/ui/timeline/timeline-grid';
import { TimelineUnscheduled } from '@/ui/timeline/timeline-unscheduled';
import {
  TimelineView,
  applyTimelineOverrides,
  runTimelineScheduleCommit,
  type TimelineScheduleOverride,
} from '@/ui/timeline/timeline-view';

function buildGridProps(
  overrides: Partial<ComponentProps<typeof TimelineGrid>> &
    Pick<ComponentProps<typeof TimelineGrid>, 'viewport' | 'rows'>,
): ComponentProps<typeof TimelineGrid> {
  return {
    projectCode: 'DEV',
    rowHeights: { item: 40, groupHeader: 34 },
    connectors: [],
    showConnectors: true,
    iteration: undefined,
    readOnly: false,
    pendingItemIds: new Set<string>(),
    highlightedId: null,
    hoveredItemId: null,
    hoveredEdgeId: null,
    scrollContainerRef: { current: null },
    leftColumnRef: { current: null },
    onHoverItem: vi.fn(),
    onHoverEdge: vi.fn(),
    onToggleCollapse: vi.fn(),
    onOpenItem: vi.fn(),
    onDragPreview: vi.fn(),
    onCommitSchedule: vi.fn(),
    ...overrides,
  };
}

function buildBarProps(
  overrides: Partial<ComponentProps<typeof TimelineBar>> & Pick<ComponentProps<typeof TimelineBar>, 'viewport' | 'row'>,
): ComponentProps<typeof TimelineBar> {
  return {
    projectCode: 'DEV',
    rowTop: 0,
    rowHeight: 40,
    readOnly: false,
    isPending: false,
    isHighlighted: false,
    isHovered: false,
    onHoverItem: vi.fn(),
    onOpenItem: vi.fn(),
    onDragPreview: vi.fn(),
    onCommitSchedule: vi.fn(),
    ...overrides,
  };
}

function findItemRow(items: TimelineItem[], id: string) {
  const found = buildTimelineRows(items, 'hierarchy', new Set()).rows.find(
    (r) => r.kind === 'item' && r.item.id === id,
  );
  if (found?.kind !== 'item') throw new Error(`Missing row ${id}`);
  return found;
}

describe('timeline UI components & optimistic schedule rollback (Review Focus #5)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders TimelineView with region semantics, bar kinds, connectors, truncation banner, and readOnly state', () => {
    const parent = makeTimelineItem({
      id: 'item-p',
      number: 1,
      type: 'requirement',
      title: '登录认证需求',
      childProgress: { completed: 0, total: 1 },
      hasActiveChildInScope: true,
    });
    const child = makeTimelineItem({
      id: 'item-c',
      number: 2,
      parentId: 'item-p',
      parentNumber: 1,
      title: '接口实现',
      startDate: '2026-12-02',
      dueDate: '2026-12-06',
    });
    const downstream = makeTimelineItem({
      id: 'item-d',
      number: 3,
      title: '联调测试',
      statusCategory: 'unstarted',
      statusColor: 'slate',
      startDate: '2026-12-04',
      blockedByCount: 1,
    });
    const unscheduled = makeTimelineItem({ id: 'item-u', number: 4, title: '待排期上线', estimateDays: 2 });

    const commonProps: ComponentProps<typeof TimelineView> = {
      project: makeProject({ code: 'DEV', name: '核心平台' }),
      iteration: { id: UI_IDS.iter, name: 'Sprint 1', startsOn: '2026-12-01', endsOn: '2026-12-14', archivedAt: null },
      result: {
        items: [parent, child, downstream, unscheduled],
        edges: [{ id: 'edge-1', sourceId: 'item-c', targetId: 'item-d' }],
        totalCount: TIMELINE_MAX_ITEMS + 2,
        truncated: true,
        todayIso: '2026-12-05',
      },
      scale: 'week',
      group: 'hierarchy',
      statuses: [makeStatus({ id: UI_IDS.statusDoing, name: '进行中', category: 'started', color: 'blue' })],
      members: [],
      customFields: [],
      config: defaultView,
      search: '',
      quickFilters: [],
      href: `/projects/${UI_IDS.project}?scope=${UI_IDS.iter}&tab=timeline`,
      canCreate: true,
      readOnly: false,
    };

    const { container, rerender } = render(<TimelineView {...commonProps} />);
    expect(screen.getByRole('region', { name: '时间线排期' })).toBeInTheDocument();
    expect(container.querySelector('[data-timeline-bar="item-p"][data-bar-kind="envelope"]')).not.toBeNull();
    expect(container.querySelector('[data-timeline-bar="item-c"][data-bar-kind="explicit"]')).not.toBeNull();
    expect(container.querySelector('[data-timeline-bar="item-d"][data-bar-kind="single_start"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="调整开始日期"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="调整截止日期"]')).not.toBeNull();
    expect(container.querySelector('[data-connector-id="edge-1"][data-conflict="true"]')).not.toBeNull();
    expect(container.querySelector('svg path[stroke="var(--ws-rose-dot)"]')).not.toBeNull();
    expect(container.textContent).toContain('DEV-2 阻塞 DEV-3（排期倒挂：前置截止 12-06，后置计划 12-04 开始）');
    expect(container.textContent).toContain(`当前范围超过 ${TIMELINE_MAX_ITEMS} 项（共 ${TIMELINE_MAX_ITEMS + 2} 项）`);
    expect(container.textContent).toContain('未排期工作项（1）');
    expect(container.querySelector('[aria-expanded="false"]')).not.toBeNull();
    for (const label of ['层级树', '按负责人', '依赖连线']) expect(container.textContent).toContain(label);

    rerender(<TimelineView {...commonProps} readOnly canCreate={false} />);
    expect(container.querySelector('[aria-label="调整开始日期"]')).toBeNull();
    expect(container.querySelector('[aria-label="调整截止日期"]')).toBeNull();
  });

  it('auto-expands TimelineUnscheduled when 0 scheduled items exist and disables quick-schedule in readOnly', () => {
    const unscheduled = makeTimelineItem({ id: 'u1', number: 7, title: '未排期工作项 A', estimateDays: 3 });
    const baseProps = {
      projectCode: 'DEV',
      items: [unscheduled],
      scheduledCount: 0,
      iteration: null,
      todayIso: '2026-12-05',
      pendingItemIds: new Set<string>(),
      onOpenItem: vi.fn(),
      onQuickSchedule: vi.fn(),
    };
    const { container, rerender } = render(<TimelineUnscheduled {...baseProps} readOnly={false} />);
    expect(container.querySelector('[aria-expanded="true"]')).not.toBeNull();
    expect(container.textContent).toContain('未排期工作项（1）');
    expect(container.textContent).toContain('未排期工作项 A');
    const quickBtn = () =>
      Array.from(container.querySelectorAll('li button')).find((b) =>
        b.textContent?.includes('一键排期'),
      ) as HTMLButtonElement;
    expect(quickBtn()).toBeDefined();
    expect(quickBtn()).toBeEnabled();

    rerender(<TimelineUnscheduled {...baseProps} readOnly />);
    expect(container.querySelector('[aria-expanded="true"]')).not.toBeNull();
    expect(container.textContent).toContain('未排期工作项（1）');
    expect(container.textContent).toContain('未排期工作项 A');
    expect(quickBtn()).toBeDisabled();
  });

  it('reverts optimistic bar dates AND live SVG connectors and calls toast.error when updateTimelineScheduleAction fails (Review Focus #5)', async () => {
    const predecessor = makeTimelineItem({
      id: 'pred',
      number: 10,
      startDate: '2026-12-01',
      dueDate: '2026-12-05',
      version: 2,
    });
    const successor = makeTimelineItem({
      id: 'succ',
      number: 11,
      statusCategory: 'unstarted',
      startDate: '2026-12-06',
      dueDate: '2026-12-09',
      version: 4,
    });
    const serverItems = [predecessor, successor];
    const edges = [{ id: 'e-dep', sourceId: 'pred', targetId: 'succ' }];
    const viewport = resolveTimelineRange(serverItems, undefined, '2026-12-05', 'week');

    let resolveAction!: (val: { ok: false; error: string }) => void;
    mockUpdateTimelineScheduleAction.mockImplementation(
      () =>
        new Promise((r) => {
          resolveAction = r;
        }),
    );

    let overrides: Record<string, TimelineScheduleOverride> = {};
    const refreshMock = vi.fn();
    const doneMock = vi.fn();
    const commitPromise = runTimelineScheduleCommit({
      projectId: UI_IDS.project,
      item: successor,
      nextDates: { startDate: '2026-12-03', dueDate: '2026-12-06' },
      seq: 1,
      highlightOnSuccess: false,
      serverItems,
      setOverrides: (u) => {
        overrides = u(overrides);
      },
      isLatestSeq: () => true,
      onSuccessHighlight: vi.fn(),
      onRefresh: refreshMock,
      onDone: doneMock,
    });

    const optItems = applyTimelineOverrides(serverItems, overrides);
    expect(optItems.find((i) => i.id === 'succ')).toMatchObject({ startDate: '2026-12-03', dueDate: '2026-12-06' });
    expect(
      computeDependencyConnectors(buildTimelineRows(optItems, 'hierarchy', new Set()).rows, edges, viewport)[0]
        ?.conflict,
    ).toBe(true);

    resolveAction({ ok: false, error: '工作项已被其他人修改，请刷新后重试。' });
    expect(await commitPromise).toBe(false);
    expect(mockToastError).toHaveBeenCalledWith('工作项已被其他人修改，请刷新后重试。');
    expect(refreshMock).not.toHaveBeenCalled();
    expect(doneMock).toHaveBeenCalledTimes(1);

    const revertedItems = applyTimelineOverrides(serverItems, overrides);
    expect(revertedItems.find((i) => i.id === 'succ')).toMatchObject({
      startDate: '2026-12-06',
      dueDate: '2026-12-09',
      version: 4,
    });
    const revertedConnectors = computeDependencyConnectors(
      buildTimelineRows(revertedItems, 'hierarchy', new Set()).rows,
      edges,
      viewport,
    );
    expect(revertedConnectors[0]).toMatchObject({ conflict: false, targetStartDate: '2026-12-06' });

    const { container } = render(
      <TimelineConnectors
        projectCode="DEV"
        connectors={revertedConnectors}
        width={viewport.totalWidth}
        height={120}
        hoveredItemId={null}
        hoveredEdgeId={null}
        onHoverEdge={vi.fn()}
      />,
    );
    expect(container.querySelector('[data-conflict="false"]')).not.toBeNull();
    expect(container.querySelector('svg path[stroke="var(--ws-slate-dot)"]')).not.toBeNull();
  });

  it('renders TimelineGrid sticky column classes with a bounded desktop width', () => {
    const item = makeTimelineItem({ id: 'g1', number: 1, startDate: '2026-12-01', dueDate: '2026-12-03' });
    const viewport = resolveTimelineRange([item], undefined, '2026-12-02', 'day');
    const { container } = render(
      <TimelineGrid
        {...buildGridProps({
          viewport,
          rows: buildTimelineRows([item], 'hierarchy', new Set()).rows,
          unscheduledCount: 1,
        })}
      />,
    );
    const leftPane = container.querySelector('.shrink-0.border-r.border-border.bg-card');
    expect(leftPane).toHaveClass('w-[150px]', 'sm:w-[clamp(310px,25vw,420px)]');
    expect(container.querySelector('.sticky.top-0.z-20')).not.toBeNull();
    expect(container.querySelector('.overflow-auto')).not.toBeNull();
  });

  it('renders TimelineGrid empty state above weekend shading and marker lines (z-[15], below z-20 sticky header)', () => {
    const viewport = resolveTimelineRange([], undefined, '2026-12-05', 'day');
    const { container } = render(<TimelineGrid {...buildGridProps({ viewport, rows: [], unscheduledCount: 1 })} />);
    const emptyMsg = '当前范围或筛选条件下暂无已排期工作项，可在下方「未排期工作项」一键排期。';
    expect(container.textContent).toContain(emptyMsg);
    expect(container.querySelector('.relative.z-\\[15\\]')?.textContent).toContain(emptyMsg);
    expect(container.querySelector('.relative.z-\\[15\\] .sticky.bg-card')?.textContent).toContain(emptyMsg);
  });

  it('uses z-[15] on TimelineBar (below z-20 sticky header) and disables drag/resize handles when isPending is true', () => {
    const items = [
      makeTimelineItem({ id: 'b-exp', number: 1, title: '进行中任务', startDate: '2026-12-02', dueDate: '2026-12-06' }),
      makeTimelineItem({
        id: 'b-env',
        number: 2,
        type: 'requirement',
        title: '包络父项',
        childProgress: { completed: 0, total: 1 },
        hasActiveChildInScope: true,
      }),
      makeTimelineItem({
        id: 'b-env-child',
        number: 3,
        parentId: 'b-env',
        parentNumber: 2,
        startDate: '2026-12-02',
        dueDate: '2026-12-04',
      }),
    ];
    const viewport = resolveTimelineRange(items, undefined, '2026-12-03', 'week');
    const { rows } = buildTimelineRows(items, 'hierarchy', new Set());

    const rEnv = render(<TimelineBar {...buildBarProps({ viewport, row: findItemRow(items, 'b-env') })} />);
    const envBar = rEnv.container.querySelector('[data-timeline-bar="b-env"]');
    expect(envBar).toHaveClass('z-[15]');
    expect(envBar).not.toHaveClass('z-20');
    rEnv.unmount();

    const rExp = render(<TimelineBar {...buildBarProps({ viewport, row: findItemRow(items, 'b-exp') })} />);
    const activeBar = rExp.container.querySelector('[data-timeline-bar="b-exp"]');
    expect(activeBar).toHaveClass('z-[15]');
    expect(activeBar).not.toHaveClass('z-20');
    expect(activeBar?.querySelector('[role="button"]')).toHaveClass('cursor-grab');
    expect(rExp.container.querySelector('[aria-label="调整开始日期"]')).not.toBeNull();
    expect(rExp.container.querySelector('[aria-label="调整截止日期"]')).not.toBeNull();

    rExp.rerender(<TimelineBar {...buildBarProps({ viewport, row: findItemRow(items, 'b-exp'), isPending: true })} />);
    const pendingBar = rExp.container.querySelector('[data-timeline-bar="b-exp"]');
    expect(pendingBar).toHaveClass('z-[15]');
    const pendingBody = pendingBar?.querySelector('[role="button"]');
    expect(pendingBody).toHaveClass('cursor-pointer');
    expect(pendingBody).not.toHaveClass('cursor-grab');
    expect(rExp.container.querySelector('[aria-label="调整开始日期"]')).toBeNull();
    expect(rExp.container.querySelector('[aria-label="调整截止日期"]')).toBeNull();
    rExp.unmount();

    const rGrid = render(
      <TimelineGrid
        {...buildGridProps({ viewport, rows, showConnectors: false, pendingItemIds: new Set(['b-exp']) })}
      />,
    );
    expect(rGrid.container.querySelectorAll('[aria-label="调整开始日期"]')).toHaveLength(1);
    expect(rGrid.container.querySelectorAll('[aria-label="调整截止日期"]')).toHaveLength(1);
  });

  it('hides resize handles on narrow bars (< 20px, e.g. 1-day explicit at month scale) and omits drag hint in readOnly barTitle', () => {
    const items = [
      makeTimelineItem({ id: 'm-1d', number: 10, title: '单日窄条', startDate: '2026-12-05', dueDate: '2026-12-05' }),
      makeTimelineItem({ id: 'm-ss', number: 11, title: '仅开始时间', startDate: '2026-12-05' }),
      makeTimelineItem({ id: 'm-sd', number: 12, title: '仅截止时间', dueDate: '2026-12-08' }),
      makeTimelineItem({ id: 'm-4d', number: 13, title: '四日宽条', startDate: '2026-12-05', dueDate: '2026-12-08' }),
    ];
    const viewport = resolveTimelineRange(items, undefined, '2026-12-05', 'week');

    const { container, rerender } = render(
      <TimelineBar {...buildBarProps({ viewport, row: findItemRow(items, 'm-1d') })} />,
    );
    const narrowBar = container.querySelector('[data-timeline-bar="m-1d"]');
    expect(narrowBar).toHaveStyle({ width: '18px' });
    expect(narrowBar?.querySelector('[role="button"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="调整开始日期"]')).toHaveClass('w-1');
    expect(container.querySelector('[aria-label="调整截止日期"]')).toHaveClass('w-1');

    rerender(<TimelineBar {...buildBarProps({ viewport, row: findItemRow(items, 'm-4d') })} />);
    expect(container.querySelector('[data-timeline-bar="m-4d"]')).toHaveStyle({ width: '72px' });
    expect(container.querySelector('[aria-label="调整开始日期"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="调整截止日期"]')).not.toBeNull();

    rerender(<TimelineBar {...buildBarProps({ viewport, row: findItemRow(items, 'm-ss') })} />);
    const editableSingle = container.querySelector('[data-timeline-bar="m-ss"]');
    expect(editableSingle).toHaveStyle({ width: '20px' });
    expect(container.querySelector('[aria-label="调整开始日期"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="调整截止日期"]')).not.toBeNull();
    expect(editableSingle?.querySelector('[title]')?.getAttribute('title')).toContain(
      '仅计划开始 2026-12-05，拖动左右手柄可补齐区间',
    );

    rerender(<TimelineBar {...buildBarProps({ viewport, row: findItemRow(items, 'm-ss'), readOnly: true })} />);
    const roStartTitle = container.querySelector('[data-timeline-bar="m-ss"] [title]')?.getAttribute('title') ?? '';
    expect(roStartTitle).not.toContain('拖动左右手柄可补齐区间');
    expect(roStartTitle).toContain('仅计划开始 2026-12-05）');

    rerender(<TimelineBar {...buildBarProps({ viewport, row: findItemRow(items, 'm-sd'), readOnly: true })} />);
    const roDueTitle = container.querySelector('[data-timeline-bar="m-sd"] [title]')?.getAttribute('title') ?? '';
    expect(roDueTitle).not.toContain('拖动左右手柄可补齐区间');
    expect(roDueTitle).toContain('仅截止日期 2026-12-08）');
  });

  it('marks aria-current="date" only on the day tick containing today and never on week ticks or ranges without today', () => {
    const tItem = makeTimelineItem({ id: 't1', number: 1, startDate: '2026-12-01', dueDate: '2026-12-10' });
    const tRows = buildTimelineRows([tItem], 'hierarchy', new Set()).rows;
    const { container, rerender } = render(
      <TimelineGrid
        {...buildGridProps({
          viewport: resolveTimelineRange([tItem], undefined, '2026-12-05', 'day'),
          rows: tRows,
          showConnectors: false,
        })}
      />,
    );
    expect(container.querySelectorAll('[aria-current="date"]')).toHaveLength(1);

    rerender(
      <TimelineGrid
        {...buildGridProps({
          viewport: resolveTimelineRange([tItem], undefined, '2026-12-05', 'week'),
          rows: tRows,
          showConnectors: false,
        })}
      />,
    );
    expect(container.querySelectorAll('[aria-current="date"]')).toHaveLength(0);

    rerender(
      <TimelineGrid
        {...buildGridProps({
          viewport: resolveTimelineRange([tItem], undefined, '2027-02-01', 'day'),
          rows: tRows,
          showConnectors: false,
        })}
      />,
    );
    expect(container.querySelectorAll('[aria-current="date"]')).toHaveLength(0);
  });

  it('marks overdue non-completed bars with rose color and explicit overdue text while leaving completed bars normal', () => {
    const ovItems = [
      makeTimelineItem({ id: 'ov-1', number: 20, title: '已逾期任务', startDate: '2026-12-01', dueDate: '2026-12-04' }),
      makeTimelineItem({
        id: 'done-1',
        number: 21,
        title: '已完成历史任务',
        statusCategory: 'completed',
        statusColor: 'emerald',
        startDate: '2026-12-01',
        dueDate: '2026-12-04',
      }),
    ];
    const ovViewport = resolveTimelineRange(ovItems, undefined, '2026-12-06', 'day');
    const { container, rerender } = render(
      <TimelineBar {...buildBarProps({ viewport: ovViewport, row: findItemRow(ovItems, 'ov-1') })} />,
    );
    const overdueBar = container.querySelector('[data-timeline-bar="ov-1"]');
    expect(overdueBar).toHaveAttribute('data-overdue', 'true');
    expect(overdueBar).toHaveAttribute('data-status-color', 'rose');
    expect(overdueBar?.querySelector('[title]')?.getAttribute('title')).toContain('已逾期 2 天');
    expect(container.textContent).toContain('逾期 2 天');

    rerender(<TimelineBar {...buildBarProps({ viewport: ovViewport, row: findItemRow(ovItems, 'done-1') })} />);
    const doneBar = container.querySelector('[data-timeline-bar="done-1"]');
    expect(doneBar).not.toHaveAttribute('data-overdue', 'true');
    expect(doneBar).toHaveAttribute('data-status-color', 'emerald');
    expect(doneBar?.querySelector('[title]')?.getAttribute('title') ?? '').not.toContain('已逾期');
  });
});
