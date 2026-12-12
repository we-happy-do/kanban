import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TIMELINE_MAX_ITEMS,
  buildTimelineRows,
  computeDependencyConnectors,
  resolveTimelineRange,
  type TimelineItem,
} from '@/shared/timeline-model';
import { defaultView } from '@/shared/view-config';

const mockUpdateTimelineScheduleAction = vi.fn();
const mockToastError = vi.fn();
const mockToastSuccess = vi.fn();

vi.mock('@/actions/timeline', () => ({
  updateTimelineScheduleAction: (...args: unknown[]) => mockUpdateTimelineScheduleAction(...args),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/projects/11111111-1111-4111-8111-111111111111',
  useSearchParams: () => new URLSearchParams('scope=22222222-2222-4222-8222-222222222222&tab=timeline'),
}));

vi.mock('nuqs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('nuqs')>();
  return {
    ...actual,
    useQueryStates: () => [{ q: '', scale: null, group: null, item: null, drawerProject: null }, vi.fn()],
  };
});

vi.mock('sonner', () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    success: (...args: unknown[]) => mockToastSuccess(...args),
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

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const ITER_ID = '22222222-2222-4222-8222-222222222222';
const STATUS_ID = '33333333-3333-4333-8333-333333333333';

function makeItem(overrides: Partial<TimelineItem> & Pick<TimelineItem, 'id' | 'number'>): TimelineItem {
  return {
    projectId: PROJECT_ID,
    title: `工作项 ${overrides.number}`,
    type: 'task',
    statusId: STATUS_ID,
    statusName: '进行中',
    statusColor: 'blue',
    statusCategory: 'started',
    priority: 'normal',
    assigneeId: null,
    assigneeName: null,
    assigneeActive: null,
    startDate: null,
    dueDate: null,
    estimateDays: null,
    scope: { kind: 'iteration', iterationId: ITER_ID },
    parentId: null,
    parentNumber: null,
    parentArchived: false,
    childProgress: null,
    hasActiveChildInScope: false,
    blockedByCount: 0,
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('timeline UI components & optimistic schedule rollback (Review Focus #5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders TimelineView with region semantics, bar kinds, connectors, truncation banner, and readOnly state', () => {
    const parent = makeItem({
      id: 'item-p',
      number: 1,
      type: 'requirement',
      title: '登录认证需求',
      childProgress: { completed: 0, total: 1 },
      hasActiveChildInScope: true,
    });
    const child = makeItem({
      id: 'item-c',
      number: 2,
      parentId: 'item-p',
      parentNumber: 1,
      title: '接口实现',
      startDate: '2026-12-02',
      dueDate: '2026-12-06',
    });
    const downstream = makeItem({
      id: 'item-d',
      number: 3,
      title: '联调测试',
      statusCategory: 'unstarted',
      statusColor: 'slate',
      startDate: '2026-12-04',
      dueDate: null,
      blockedByCount: 1,
    });
    const unscheduled = makeItem({
      id: 'item-u',
      number: 4,
      title: '待排期上线',
      estimateDays: 2,
    });

    const commonProps = {
      project: {
        id: PROJECT_ID,
        code: 'DEV',
        name: '核心平台',
        description: '',
        color: null,
        archivedAt: null,
        requiredBuiltinFields: [],
      },
      iteration: { id: ITER_ID, name: 'Sprint 1', startsOn: '2026-12-01', endsOn: '2026-12-14', archivedAt: null },
      result: {
        items: [parent, child, downstream, unscheduled],
        edges: [{ id: 'edge-1', sourceId: 'item-c', targetId: 'item-d' }],
        totalCount: TIMELINE_MAX_ITEMS + 2,
        truncated: true,
        todayIso: '2026-12-05',
      },
      scale: 'week' as const,
      group: 'hierarchy' as const,
      statuses: [
        {
          id: STATUS_ID,
          name: '进行中',
          category: 'started' as const,
          color: 'blue' as const,
          position: 1,
          enabled: true,
          isDefault: true,
          applicableTypes: ['task' as const, 'requirement' as const, 'defect' as const],
        },
      ],
      members: [],
      customFields: [],
      config: defaultView,
      search: '',
      quickFilters: [],
      href: `/projects/${PROJECT_ID}?scope=${ITER_ID}&tab=timeline`,
      canCreate: true,
    };

    const editableHtml = renderToStaticMarkup(createElement(TimelineView, { ...commonProps, readOnly: false }));
    expect(editableHtml).toContain('role="region" aria-label="时间线排期"');
    expect(editableHtml).toContain('data-timeline-bar="item-p" data-bar-kind="envelope"');
    expect(editableHtml).toContain('data-timeline-bar="item-c" data-bar-kind="explicit"');
    expect(editableHtml).toContain('data-timeline-bar="item-d" data-bar-kind="single_start"');
    expect(editableHtml).toContain('aria-label="调整开始日期"');
    expect(editableHtml).toContain('aria-label="调整截止日期"');
    expect(editableHtml).toContain('data-connector-id="edge-1" data-conflict="true"');
    expect(editableHtml).toContain('stroke="var(--ws-rose-dot)"');
    expect(editableHtml).toContain('DEV-2 阻塞 DEV-3（排期倒挂：前置截止 12-06，后置计划 12-04 开始）');
    expect(editableHtml).toContain(`当前范围超过 ${TIMELINE_MAX_ITEMS} 项（共 ${TIMELINE_MAX_ITEMS + 2} 项）`);
    expect(editableHtml).toContain('未排期工作项（1）');
    expect(editableHtml).toContain('aria-expanded="false"');
    expect(editableHtml).toContain('层级树');
    expect(editableHtml).toContain('按负责人');
    expect(editableHtml).toContain('依赖连线');

    const readOnlyHtml = renderToStaticMarkup(
      createElement(TimelineView, { ...commonProps, readOnly: true, canCreate: false }),
    );
    expect(readOnlyHtml).not.toContain('aria-label="调整开始日期"');
    expect(readOnlyHtml).not.toContain('aria-label="调整截止日期"');
  });

  it('auto-expands TimelineUnscheduled when 0 scheduled items exist and disables quick-schedule in readOnly', () => {
    const unscheduled = makeItem({ id: 'u1', number: 7, title: '未排期工作项 A', estimateDays: 3 });
    const editableUnscheduledHtml = renderToStaticMarkup(
      createElement(TimelineUnscheduled, {
        projectCode: 'DEV',
        items: [unscheduled],
        scheduledCount: 0,
        iteration: null,
        todayIso: '2026-12-05',
        readOnly: false,
        pendingItemIds: new Set<string>(),
        onOpenItem: vi.fn(),
        onQuickSchedule: vi.fn(),
      }),
    );
    expect(editableUnscheduledHtml).toContain('aria-expanded="true"');
    expect(editableUnscheduledHtml).toContain('未排期工作项（1）');
    expect(editableUnscheduledHtml).toContain('未排期工作项 A');
    expect(editableUnscheduledHtml).toContain('一键排期');
    expect(editableUnscheduledHtml).not.toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]*一键排期/);

    const readOnlyHtml = renderToStaticMarkup(
      createElement(TimelineUnscheduled, {
        projectCode: 'DEV',
        items: [unscheduled],
        scheduledCount: 0,
        iteration: null,
        todayIso: '2026-12-05',
        readOnly: true,
        pendingItemIds: new Set<string>(),
        onOpenItem: vi.fn(),
        onQuickSchedule: vi.fn(),
      }),
    );

    expect(readOnlyHtml).toContain('aria-expanded="true"');
    expect(readOnlyHtml).toContain('未排期工作项（1）');
    expect(readOnlyHtml).toContain('未排期工作项 A');
    expect(readOnlyHtml).toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]*一键排期/);
  });

  it('reverts optimistic bar dates AND live SVG connectors and calls toast.error when updateTimelineScheduleAction fails (Review Focus #5)', async () => {
    const predecessor = makeItem({
      id: 'pred',
      number: 10,
      statusCategory: 'started',
      startDate: '2026-12-01',
      dueDate: '2026-12-05',
      version: 2,
    });
    const successor = makeItem({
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
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );

    let overrides: Record<string, TimelineScheduleOverride> = {};
    const setOverrides = (
      updater: (prev: Readonly<Record<string, TimelineScheduleOverride>>) => Record<string, TimelineScheduleOverride>,
    ) => {
      overrides = updater(overrides);
    };
    const refreshMock = vi.fn();
    const doneMock = vi.fn();

    // Drag successor earlier into 2026-12-03..2026-12-06 (creates schedule conflict!)
    const commitPromise = runTimelineScheduleCommit({
      projectId: PROJECT_ID,
      item: successor,
      nextDates: { startDate: '2026-12-03', dueDate: '2026-12-06' },
      seq: 1,
      highlightOnSuccess: false,
      serverItems,
      setOverrides,
      isLatestSeq: () => true,
      onSuccessHighlight: vi.fn(),
      onRefresh: refreshMock,
      onDone: doneMock,
    });

    // Optimistic state is applied immediately before server resolves
    const optimisticItems = applyTimelineOverrides(serverItems, overrides);
    expect(optimisticItems.find((i) => i.id === 'succ')).toMatchObject({
      startDate: '2026-12-03',
      dueDate: '2026-12-06',
    });
    const optimisticRows = buildTimelineRows(optimisticItems, 'hierarchy', new Set()).rows;
    const optimisticConnectors = computeDependencyConnectors(optimisticRows, edges, viewport);
    expect(optimisticConnectors[0]?.conflict).toBe(true);

    // Server returns conflict error
    resolveAction({ ok: false, error: '工作项已被其他人修改，请刷新后重试。' });
    const ok = await commitPromise;

    expect(ok).toBe(false);
    expect(mockToastError).toHaveBeenCalledWith('工作项已被其他人修改，请刷新后重试。');
    expect(refreshMock).not.toHaveBeenCalled();
    expect(doneMock).toHaveBeenCalledTimes(1);

    // Both bar dates and live SVG connectors must revert to server dates
    const revertedItems = applyTimelineOverrides(serverItems, overrides);
    expect(revertedItems.find((i) => i.id === 'succ')).toMatchObject({
      startDate: '2026-12-06',
      dueDate: '2026-12-09',
      version: 4,
    });
    const revertedRows = buildTimelineRows(revertedItems, 'hierarchy', new Set()).rows;
    const revertedConnectors = computeDependencyConnectors(revertedRows, edges, viewport);
    expect(revertedConnectors[0]?.conflict).toBe(false);
    expect(revertedConnectors[0]?.targetStartDate).toBe('2026-12-06');

    const connectorMarkup = renderToStaticMarkup(
      createElement(TimelineConnectors, {
        projectCode: 'DEV',
        connectors: revertedConnectors,
        width: viewport.totalWidth,
        height: 120,
        hoveredItemId: null,
        hoveredEdgeId: null,
        onHoverEdge: vi.fn(),
      }),
    );
    expect(connectorMarkup).toContain('data-conflict="false"');
    expect(connectorMarkup).toContain('stroke="var(--ws-slate-dot)"');
  });

  it('renders TimelineGrid sticky column classes with a bounded desktop width', () => {
    const item = makeItem({ id: 'g1', number: 1, startDate: '2026-12-01', dueDate: '2026-12-03' });
    const viewport = resolveTimelineRange([item], undefined, '2026-12-02', 'day');
    const { rows } = buildTimelineRows([item], 'hierarchy', new Set());
    const html = renderToStaticMarkup(
      createElement(TimelineGrid, {
        projectCode: 'DEV',
        viewport,
        rows,
        rowHeights: { item: 40, groupHeader: 34 },
        connectors: [],
        showConnectors: true,
        iteration: undefined,
        readOnly: false,
        unscheduledCount: 1,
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
      }),
    );
    expect(html).toContain('w-[150px] shrink-0 border-r border-border bg-card sm:w-[clamp(310px,25vw,420px)]');
    expect(html).toContain('sticky top-0 z-20');
    expect(html).toContain('overflow-auto');
  });

  it('renders TimelineGrid empty state above weekend shading and marker lines (z-[15], below z-20 sticky header)', () => {
    const viewport = resolveTimelineRange([], undefined, '2026-12-05', 'day');
    const html = renderToStaticMarkup(
      createElement(TimelineGrid, {
        projectCode: 'DEV',
        viewport,
        rows: [],
        rowHeights: { item: 40, groupHeader: 34 },
        connectors: [],
        showConnectors: true,
        iteration: undefined,
        readOnly: false,
        unscheduledCount: 1,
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
      }),
    );

    expect(html).toContain('当前范围或筛选条件下暂无已排期工作项，可在下方「未排期工作项」一键排期。');
    expect(html).toMatch(
      /class="[^"]*\brelative\b[^"]*\bz-\[15\][^"]*"[^>]*>[\s\S]*当前范围或筛选条件下暂无已排期工作项/,
    );
    expect(html).toMatch(
      /class="[^"]*\bsticky\b[^"]*\bbg-card\b[^"]*"[^>]*>当前范围或筛选条件下暂无已排期工作项，可在下方「未排期工作项」一键排期。/,
    );
  });

  it('uses z-[15] on TimelineBar (below z-20 sticky header) and disables drag/resize handles when isPending is true', () => {
    const explicitItem = makeItem({
      id: 'b-exp',
      number: 1,
      title: '进行中任务',
      startDate: '2026-12-02',
      dueDate: '2026-12-06',
    });
    const envelopeParent = makeItem({
      id: 'b-env',
      number: 2,
      type: 'requirement',
      title: '包络父项',
      childProgress: { completed: 0, total: 1 },
      hasActiveChildInScope: true,
    });
    const envChild = makeItem({
      id: 'b-env-child',
      number: 3,
      parentId: 'b-env',
      parentNumber: 2,
      startDate: '2026-12-02',
      dueDate: '2026-12-04',
    });
    const items = [explicitItem, envelopeParent, envChild];
    const viewport = resolveTimelineRange(items, undefined, '2026-12-03', 'week');
    const { rows } = buildTimelineRows(items, 'hierarchy', new Set());
    const envelopeRow = rows.find((r) => r.kind === 'item' && r.item.id === 'b-env');
    const explicitRow = rows.find((r) => r.kind === 'item' && r.item.id === 'b-exp');
    if (envelopeRow?.kind !== 'item' || explicitRow?.kind !== 'item') {
      throw new Error('Expected item rows');
    }

    const baseBarProps = {
      projectCode: 'DEV',
      rowTop: 0,
      rowHeight: 40,
      viewport,
      readOnly: false,
      isHighlighted: false,
      isHovered: false,
      onHoverItem: vi.fn(),
      onOpenItem: vi.fn(),
      onDragPreview: vi.fn(),
      onCommitSchedule: vi.fn(),
    };

    const envelopeHtml = renderToStaticMarkup(
      createElement(TimelineBar, { ...baseBarProps, row: envelopeRow, isPending: false }),
    );
    expect(envelopeHtml).toContain('z-[15]');
    expect(envelopeHtml).not.toContain('z-20');

    const activeHtml = renderToStaticMarkup(
      createElement(TimelineBar, { ...baseBarProps, row: explicitRow, isPending: false }),
    );
    expect(activeHtml).toContain('z-[15]');
    expect(activeHtml).not.toContain('z-20');
    expect(activeHtml).toContain('cursor-grab');
    expect(activeHtml).toContain('aria-label="调整开始日期"');
    expect(activeHtml).toContain('aria-label="调整截止日期"');

    const pendingHtml = renderToStaticMarkup(
      createElement(TimelineBar, { ...baseBarProps, row: explicitRow, isPending: true }),
    );
    expect(pendingHtml).toContain('z-[15]');
    expect(pendingHtml).toContain('role="button"');
    expect(pendingHtml).toContain('cursor-pointer');
    expect(pendingHtml).not.toContain('cursor-grab');
    expect(pendingHtml).not.toContain('aria-label="调整开始日期"');
    expect(pendingHtml).not.toContain('aria-label="调整截止日期"');

    // TimelineGrid propagates pendingItemIds to the pending bar while keeping sibling bars draggable
    const gridHtml = renderToStaticMarkup(
      createElement(TimelineGrid, {
        projectCode: 'DEV',
        viewport,
        rows,
        rowHeights: { item: 40, groupHeader: 34 },
        connectors: [],
        showConnectors: false,
        iteration: undefined,
        readOnly: false,
        pendingItemIds: new Set(['b-exp']),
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
      }),
    );
    // Only b-env-child retains resize handles (1 start + 1 end); b-exp has none
    expect(gridHtml.match(/aria-label="调整开始日期"/g)).toHaveLength(1);
    expect(gridHtml.match(/aria-label="调整截止日期"/g)).toHaveLength(1);
  });

  it('hides resize handles on narrow bars (< 20px, e.g. 1-day explicit at month scale) and omits drag hint in readOnly barTitle', () => {
    const oneDayMonth = makeItem({
      id: 'm-1d',
      number: 10,
      title: '单日窄条',
      startDate: '2026-12-05',
      dueDate: '2026-12-05',
    });
    const singleStart = makeItem({
      id: 'm-ss',
      number: 11,
      title: '仅开始时间',
      startDate: '2026-12-05',
      dueDate: null,
    });
    const singleDue = makeItem({
      id: 'm-sd',
      number: 12,
      title: '仅截止时间',
      startDate: null,
      dueDate: '2026-12-08',
    });
    const multiDayMonth = makeItem({
      id: 'm-4d',
      number: 13,
      title: '四日宽条',
      startDate: '2026-12-05',
      dueDate: '2026-12-08',
    });
    const items = [oneDayMonth, singleStart, singleDue, multiDayMonth];
    const viewport = resolveTimelineRange(items, undefined, '2026-12-05', 'week');
    const { rows } = buildTimelineRows(items, 'hierarchy', new Set());
    const rowFor = (id: string) => {
      const found = rows.find((r) => r.kind === 'item' && r.item.id === id);
      if (found?.kind !== 'item') throw new Error(`Missing row ${id}`);
      return found;
    };

    const commonProps = {
      projectCode: 'DEV',
      rowTop: 0,
      rowHeight: 40,
      viewport,
      isPending: false,
      isHighlighted: false,
      isHovered: false,
      onHoverItem: vi.fn(),
      onOpenItem: vi.fn(),
      onDragPreview: vi.fn(),
      onCommitSchedule: vi.fn(),
    };

    // 1-day explicit at week scale -> width 18px (>= 16px): narrow resize handles rendered, body remains clickable
    const narrowHtml = renderToStaticMarkup(
      createElement(TimelineBar, { ...commonProps, row: rowFor('m-1d'), readOnly: false }),
    );
    expect(narrowHtml).toContain('width:18px');
    expect(narrowHtml).toContain('role="button"');
    expect(narrowHtml).toContain('aria-label="调整开始日期"');
    expect(narrowHtml).toContain('aria-label="调整截止日期"');
    expect(narrowHtml).toContain('w-1');

    // 4-day explicit at week scale -> width 72px (>= 20px): resize handles rendered
    const wideHtml = renderToStaticMarkup(
      createElement(TimelineBar, { ...commonProps, row: rowFor('m-4d'), readOnly: false }),
    );
    expect(wideHtml).toContain('width:72px');
    expect(wideHtml).toContain('aria-label="调整开始日期"');
    expect(wideHtml).toContain('aria-label="调整截止日期"');

    // 20px single_start / single_due at week scale: resize handles rendered and drag hint included when editable
    const editableSingleStartHtml = renderToStaticMarkup(
      createElement(TimelineBar, { ...commonProps, row: rowFor('m-ss'), readOnly: false }),
    );
    expect(editableSingleStartHtml).toContain('width:20px');
    expect(editableSingleStartHtml).toContain('aria-label="调整开始日期"');
    expect(editableSingleStartHtml).toContain('aria-label="调整截止日期"');
    expect(editableSingleStartHtml).toContain('仅计划开始 2026-12-05，拖动左右手柄可补齐区间');

    // readOnly omits drag hint from single_start and single_due barTitle
    const readOnlySingleStartHtml = renderToStaticMarkup(
      createElement(TimelineBar, { ...commonProps, row: rowFor('m-ss'), readOnly: true }),
    );
    expect(readOnlySingleStartHtml).not.toContain('拖动左右手柄可补齐区间');
    expect(readOnlySingleStartHtml).toContain('仅计划开始 2026-12-05）');

    const readOnlySingleDueHtml = renderToStaticMarkup(
      createElement(TimelineBar, { ...commonProps, row: rowFor('m-sd'), readOnly: true }),
    );
    expect(readOnlySingleDueHtml).not.toContain('拖动左右手柄可补齐区间');
    expect(readOnlySingleDueHtml).toContain('仅截止日期 2026-12-08）');
  });

  it('marks aria-current="date" only on the day tick containing today and never on week ticks or ranges without today', () => {
    const item = makeItem({ id: 't1', number: 1, startDate: '2026-12-01', dueDate: '2026-12-10' });
    const { rows } = buildTimelineRows([item], 'hierarchy', new Set());
    const baseGridProps = {
      projectCode: 'DEV',
      rows,
      rowHeights: { item: 40, groupHeader: 34 },
      connectors: [],
      showConnectors: false,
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
    };

    const dayWithTodayHtml = renderToStaticMarkup(
      createElement(TimelineGrid, {
        ...baseGridProps,
        viewport: resolveTimelineRange([item], undefined, '2026-12-05', 'day'),
      }),
    );
    expect(dayWithTodayHtml.match(/aria-current="date"/g)).toHaveLength(1);

    const weekWithTodayHtml = renderToStaticMarkup(
      createElement(TimelineGrid, {
        ...baseGridProps,
        viewport: resolveTimelineRange([item], undefined, '2026-12-05', 'week'),
      }),
    );
    expect(weekWithTodayHtml).not.toContain('aria-current="date"');

    const dayWithoutTodayHtml = renderToStaticMarkup(
      createElement(TimelineGrid, {
        ...baseGridProps,
        viewport: resolveTimelineRange([item], undefined, '2027-02-01', 'day'),
      }),
    );
    expect(dayWithoutTodayHtml).not.toContain('aria-current="date"');
  });

  it('marks overdue non-completed bars with rose color and explicit overdue text while leaving completed bars normal', () => {
    const overdueItem = makeItem({
      id: 'ov-1',
      number: 20,
      title: '已逾期任务',
      statusCategory: 'started',
      statusColor: 'blue',
      startDate: '2026-12-01',
      dueDate: '2026-12-04',
    });
    const completedPastItem = makeItem({
      id: 'done-1',
      number: 21,
      title: '已完成历史任务',
      statusCategory: 'completed',
      statusColor: 'emerald',
      startDate: '2026-12-01',
      dueDate: '2026-12-04',
    });
    const items = [overdueItem, completedPastItem];
    const viewport = resolveTimelineRange(items, undefined, '2026-12-06', 'day');
    const { rows } = buildTimelineRows(items, 'hierarchy', new Set());
    const rowFor = (id: string) => {
      const found = rows.find((r) => r.kind === 'item' && r.item.id === id);
      if (found?.kind !== 'item') throw new Error(`Missing row ${id}`);
      return found;
    };
    const commonProps = {
      projectCode: 'DEV',
      rowTop: 0,
      rowHeight: 40,
      viewport,
      readOnly: false,
      isPending: false,
      isHighlighted: false,
      isHovered: false,
      onHoverItem: vi.fn(),
      onOpenItem: vi.fn(),
      onDragPreview: vi.fn(),
      onCommitSchedule: vi.fn(),
    };

    const overdueHtml = renderToStaticMarkup(createElement(TimelineBar, { ...commonProps, row: rowFor('ov-1') }));
    expect(overdueHtml).toContain('data-overdue="true"');
    expect(overdueHtml).toContain('data-status-color="rose"');
    expect(overdueHtml).toContain('逾期 2 天');
    expect(overdueHtml).toContain('已逾期 2 天');

    const completedHtml = renderToStaticMarkup(createElement(TimelineBar, { ...commonProps, row: rowFor('done-1') }));
    expect(completedHtml).not.toContain('data-overdue="true"');
    expect(completedHtml).toContain('data-status-color="emerald"');
    expect(completedHtml).not.toContain('已逾期');
  });
});
