import { describe, expect, test } from 'vitest';
import type { TimelineEdge, TimelineItem } from '@/shared/timeline-model';
import {
  TIMELINE_MAX_ITEMS,
  buildTimelineRows,
  computeDependencyConnectors,
  computeDraggedDates,
  computeQuickScheduleDates,
  parseTimelineGroupBy,
  parseTimelineScale,
  resolveItemBar,
  resolveTimelineRange,
  timelineGroupBys,
  timelineScales,
} from '@/shared/timeline-model';
import { resolveScopeRedirect } from '@/shared/workspace-model';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const ITER_ID = '22222222-2222-4222-8222-222222222222';

function makeItem(overrides: Partial<TimelineItem> & Pick<TimelineItem, 'id' | 'number'>): TimelineItem {
  return {
    projectId: PROJECT_ID,
    title: `工作项 ${overrides.number}`,
    type: 'task',
    statusId: 'status-open',
    statusName: '待处理',
    statusColor: 'slate',
    statusCategory: 'unstarted',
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

describe('timeline constants and query parsers', () => {
  test('exposes expected constants and safe query parsers with defaults', () => {
    expect(TIMELINE_MAX_ITEMS).toBe(500);
    expect(timelineScales).toEqual(['day', 'week']);
    expect(timelineGroupBys).toEqual(['hierarchy', 'assignee']);

    expect(parseTimelineScale(undefined)).toBe('week');
    expect(parseTimelineScale('invalid')).toBe('week');
    expect(parseTimelineScale('month')).toBe('week');
    expect(parseTimelineScale('day')).toBe('day');
    expect(parseTimelineScale('week')).toBe('week');

    expect(parseTimelineGroupBy(undefined)).toBe('hierarchy');
    expect(parseTimelineGroupBy('bad')).toBe('hierarchy');
    expect(parseTimelineGroupBy('hierarchy')).toBe('hierarchy');
    expect(parseTimelineGroupBy('assignee')).toBe('assignee');
  });
});

describe('resolveTimelineRange', () => {
  test('uses union of iteration bounds and out-of-range items with day scale padding and weekend flags', () => {
    // Iteration: 2026-12-07 (Mon) ~ 2026-12-18 (Fri)
    // Out-of-range item extends before start (2026-12-04) and after end (2026-12-22)
    // Day padding: left -7d => 2026-11-27, right +14d => 2027-01-05
    const items = [
      makeItem({ id: 'i1', number: 1, startDate: '2026-12-04', dueDate: '2026-12-10' }),
      makeItem({ id: 'i2', number: 2, startDate: null, dueDate: '2026-12-22' }),
    ];
    const vp = resolveTimelineRange(items, { startsOn: '2026-12-07', endsOn: '2026-12-18' }, '2026-12-10', 'day');

    expect(vp.pxPerDay).toBe(36);
    expect(vp.startDate).toBe('2026-11-27');
    expect(vp.endDate).toBe('2027-01-05');
    expect(vp.totalDays).toBe(40);
    expect(vp.totalWidth).toBe(40 * 36);
    expect(vp.todayX).toBe(13 * 36);

    const sat = vp.days.find((d) => d.date === '2026-12-05');
    const sun = vp.days.find((d) => d.date === '2026-12-06');
    const mon = vp.days.find((d) => d.date === '2026-12-07');
    expect(sat?.isWeekend).toBe(true);
    expect(sun?.isWeekend).toBe(true);
    expect(mon?.isWeekend).toBe(false);
  });

  test('aligns left edge to Monday in week scale and computes pxPerDay = 18', () => {
    // 2026-12-10 (Thu) - 7d = 2026-12-03 (Thu) -> aligned Monday = 2026-11-30
    // 2026-12-20 + 21d = 2027-01-10
    const items = [makeItem({ id: 'i1', number: 1, startDate: '2026-12-10', dueDate: '2026-12-20' })];
    const vp = resolveTimelineRange(items, undefined, '2026-12-10', 'week');

    expect(vp.pxPerDay).toBe(18);
    expect(vp.startDate).toBe('2026-11-30');
    expect(vp.endDate).toBe('2027-01-10');
    expect(vp.days[0]?.weekday).toBe(1);
    expect(vp.topHeaders.reduce((acc, h) => acc + h.width, 0)).toBe(vp.totalWidth);
    expect(vp.subHeaders.reduce((acc, h) => acc + h.width, 0)).toBe(vp.totalWidth);
  });

  test('uses empty backlog fallback [today - 7d, today + 35d] plus scale padding and returns null todayX when out of window', () => {
    // today = 2026-12-09 (Wed): fallback content [2026-12-02, 2027-01-13]
    // week padding: left 2026-12-02 - 7d = 2026-11-25 (Wed) -> Monday 2026-11-23; right 2027-01-13 + 21d = 2027-02-03
    const emptyVp = resolveTimelineRange([], undefined, '2026-12-09', 'week');
    expect(emptyVp.startDate).toBe('2026-11-23');
    expect(emptyVp.endDate).toBe('2027-02-03');
    expect(emptyVp.todayX).not.toBeNull();

    // Past iteration does not include todayIso = 2026-12-09
    const pastVp = resolveTimelineRange([], { startsOn: '2026-01-05', endsOn: '2026-01-16' }, '2026-12-09', 'day');
    expect(pastVp.todayX).toBeNull();
  });
});

describe('resolveItemBar', () => {
  test('resolves explicit, single_start, single_due, envelope, and null bars', () => {
    const explicit = makeItem({ id: 'e', number: 1, startDate: '2026-12-02', dueDate: '2026-12-06' });
    expect(resolveItemBar(explicit, [])).toEqual({
      kind: 'explicit',
      startDate: '2026-12-02',
      endDate: '2026-12-06',
    });

    const singleStart = makeItem({ id: 'ss', number: 2, startDate: '2026-12-03', dueDate: null });
    expect(resolveItemBar(singleStart, [])).toEqual({
      kind: 'single_start',
      startDate: '2026-12-03',
      endDate: '2026-12-03',
    });

    const singleDue = makeItem({ id: 'sd', number: 3, startDate: null, dueDate: '2026-12-08' });
    expect(resolveItemBar(singleDue, [])).toEqual({
      kind: 'single_due',
      startDate: '2026-12-08',
      endDate: '2026-12-08',
    });

    const undatedParent = makeItem({ id: 'p', number: 4, type: 'requirement', startDate: null, dueDate: null });
    const unscheduledChild = makeItem({ id: 'c0', number: 5, parentId: 'p', startDate: null, dueDate: null });
    const c1 = makeItem({ id: 'c1', number: 6, parentId: 'p', startDate: '2026-12-04', dueDate: null });
    const c2 = makeItem({ id: 'c2', number: 7, parentId: 'p', startDate: null, dueDate: '2026-12-12' });
    const c3 = makeItem({ id: 'c3', number: 8, parentId: 'p', startDate: '2026-12-06', dueDate: '2026-12-09' });

    expect(resolveItemBar(undatedParent, [unscheduledChild, c1, c2, c3])).toEqual({
      kind: 'envelope',
      startDate: '2026-12-04',
      endDate: '2026-12-12',
    });

    expect(resolveItemBar(undatedParent, [unscheduledChild])).toBeNull();
    expect(resolveItemBar(undatedParent, [])).toBeNull();
  });
});

describe('buildTimelineRows', () => {
  test('hierarchy mode nests children, supports collapsing, keeps orphan at depth 0, and collects unscheduled items', () => {
    const parent = makeItem({
      id: 'p1',
      number: 1,
      type: 'requirement',
      startDate: null,
      dueDate: null,
      hasActiveChildInScope: true,
    });
    const child1 = makeItem({
      id: 'c1',
      number: 2,
      parentId: 'p1',
      parentNumber: 1,
      startDate: '2026-12-05',
      dueDate: '2026-12-08',
    });
    const childUnscheduled = makeItem({
      id: 'c2',
      number: 3,
      parentId: 'p1',
      parentNumber: 1,
      startDate: null,
      dueDate: null,
    });
    const orphanChild = makeItem({
      id: 'orphan',
      number: 4,
      parentId: 'missing-parent',
      parentNumber: 99,
      startDate: '2026-12-02',
      dueDate: '2026-12-04',
    });
    const unscheduledStandalone = makeItem({ id: 'u1', number: 5, startDate: null, dueDate: null });

    const expanded = buildTimelineRows(
      [parent, child1, childUnscheduled, orphanChild, unscheduledStandalone],
      'hierarchy',
      new Set(),
    );

    expect(
      expanded.rows.map((r) =>
        r.kind === 'item' ? { id: r.item.id, depth: r.depth, kind: r.bar.kind, hasChildren: r.hasChildren } : null,
      ),
    ).toEqual([
      { id: 'orphan', depth: 0, kind: 'explicit', hasChildren: false },
      { id: 'p1', depth: 0, kind: 'envelope', hasChildren: true },
      { id: 'c1', depth: 1, kind: 'explicit', hasChildren: false },
    ]);
    expect(expanded.unscheduled.map((i) => i.id)).toEqual(['c2', 'u1']);

    const collapsed = buildTimelineRows(
      [parent, child1, childUnscheduled, orphanChild, unscheduledStandalone],
      'hierarchy',
      new Set(['p1']),
    );
    expect(collapsed.rows.map((r) => (r.kind === 'item' ? { id: r.item.id, collapsed: r.collapsed } : null))).toEqual([
      { id: 'orphan', collapsed: false },
      { id: 'p1', collapsed: true },
    ]);
    expect(collapsed.unscheduled.map((i) => i.id)).toEqual(['c2', 'u1']);
  });

  test('assignee mode orders active alphabetically, inactive next, unassigned last, keeps envelope parents scheduled, and skips parents with hasActiveChildInScope in estimateDaysSum (Review Focus #4)', () => {
    // Parent assigned to Bob with estimateDays = 10 and hasActiveChildInScope = true,
    // while its scheduled child belongs to Alice (estimateDays = 3).
    // Parent is undated -> envelope bar stays scheduled in Bob's group,
    // AND Bob's estimateDaysSum MUST skip parent's 10 days even though child is in Alice's group!
    const parentBob = makeItem({
      id: 'p-bob',
      number: 1,
      type: 'requirement',
      assigneeId: 'u-bob',
      assigneeName: 'Bob',
      assigneeActive: true,
      estimateDays: 10,
      hasActiveChildInScope: true,
      startDate: null,
      dueDate: null,
    });
    const childAlice = makeItem({
      id: 'c-alice',
      number: 2,
      parentId: 'p-bob',
      parentNumber: 1,
      assigneeId: 'u-alice',
      assigneeName: 'Alice',
      assigneeActive: true,
      estimateDays: 3,
      hasActiveChildInScope: false,
      startDate: '2026-12-03',
      dueDate: '2026-12-05',
    });
    const standaloneBob = makeItem({
      id: 's-bob',
      number: 3,
      assigneeId: 'u-bob',
      assigneeName: 'Bob',
      assigneeActive: true,
      estimateDays: 2.5,
      hasActiveChildInScope: false,
      startDate: '2026-12-06',
      dueDate: '2026-12-08',
    });
    // A parent whose children are NOT in scope (e.g. archived or in another scope) still counts its estimateDays
    const leafParentInactive = makeItem({
      id: 'inactive-item',
      number: 4,
      assigneeId: 'u-charlie',
      assigneeName: 'AaronInactive',
      assigneeActive: false,
      estimateDays: 4,
      hasActiveChildInScope: false,
      startDate: '2026-12-02',
      dueDate: '2026-12-03',
    });
    const unassignedTask = makeItem({
      id: 'unassigned-task',
      number: 5,
      assigneeId: null,
      assigneeName: null,
      assigneeActive: null,
      estimateDays: 1.5,
      startDate: '2026-12-04',
      dueDate: null,
    });
    const unscheduledBob = makeItem({
      id: 'u-bob-unsched',
      number: 6,
      assigneeId: 'u-bob',
      assigneeName: 'Bob',
      assigneeActive: true,
      estimateDays: 7,
      startDate: null,
      dueDate: null,
    });

    const result = buildTimelineRows(
      [parentBob, childAlice, standaloneBob, leafParentInactive, unassignedTask, unscheduledBob],
      'assignee',
      new Set(['u-charlie']),
    );

    const headers = result.rows.filter((r) => r.kind === 'group_header');
    expect(
      headers.map((h) => ({
        key: h.key,
        label: h.label,
        itemCount: h.itemCount,
        estimateDaysSum: h.estimateDaysSum,
        collapsed: h.collapsed,
      })),
    ).toEqual([
      { key: 'u-alice', label: 'Alice', itemCount: 1, estimateDaysSum: 3, collapsed: false },
      { key: 'u-bob', label: 'Bob', itemCount: 2, estimateDaysSum: 2.5, collapsed: false },
      { key: 'u-charlie', label: 'AaronInactive（已退出）', itemCount: 1, estimateDaysSum: 4, collapsed: true },
      { key: 'unassigned', label: '未分配', itemCount: 1, estimateDaysSum: 1.5, collapsed: false },
    ]);

    const itemIdsInRows = result.rows.filter((r) => r.kind === 'item').map((r) => r.item.id);
    // p-bob stays scheduled as envelope; inactive-item is omitted because u-charlie group is collapsed
    expect(itemIdsInRows).toEqual(['c-alice', 'p-bob', 's-bob', 'unassigned-task']);
    expect(result.unscheduled.map((i) => i.id)).toEqual(['u-bob-unsched']);
  });
});

describe('computeDraggedDates (Review Focus #5)', () => {
  test('move shifts explicit range equally and preserves single-sided semantics', () => {
    expect(computeDraggedDates({ startDate: '2026-12-10', dueDate: '2026-12-15' }, 'move', 3)).toEqual({
      startDate: '2026-12-13',
      dueDate: '2026-12-18',
    });
    expect(computeDraggedDates({ startDate: '2026-01-02', dueDate: '2026-01-05' }, 'move', -4)).toEqual({
      startDate: '2025-12-29',
      dueDate: '2026-01-01',
    });

    // dueDate-only preserves startDate: null
    expect(computeDraggedDates({ startDate: null, dueDate: '2026-12-10' }, 'move', 5)).toEqual({
      startDate: null,
      dueDate: '2026-12-15',
    });
    // startDate-only preserves dueDate: null
    expect(computeDraggedDates({ startDate: '2026-12-10', dueDate: null }, 'move', -3)).toEqual({
      startDate: '2026-12-07',
      dueDate: null,
    });
  });

  test('resize-start and resize-end populate full range on single-sided items and clamp startDate <= dueDate', () => {
    // resize-start on dueDate-only
    expect(computeDraggedDates({ startDate: null, dueDate: '2026-12-10' }, 'resize-start', -4)).toEqual({
      startDate: '2026-12-06',
      dueDate: '2026-12-10',
    });
    expect(computeDraggedDates({ startDate: null, dueDate: '2026-12-10' }, 'resize-start', 50)).toEqual({
      startDate: '2026-12-10',
      dueDate: '2026-12-10',
    });

    // resize-end on startDate-only
    expect(computeDraggedDates({ startDate: '2026-12-10', dueDate: null }, 'resize-end', 4)).toEqual({
      startDate: '2026-12-10',
      dueDate: '2026-12-14',
    });
    expect(computeDraggedDates({ startDate: '2026-12-10', dueDate: null }, 'resize-end', -50)).toEqual({
      startDate: '2026-12-10',
      dueDate: '2026-12-10',
    });

    // explicit range clamping on extreme deltas + DST dates
    expect(computeDraggedDates({ startDate: '2026-03-07', dueDate: '2026-03-10' }, 'resize-start', 100)).toEqual({
      startDate: '2026-03-10',
      dueDate: '2026-03-10',
    });
    expect(computeDraggedDates({ startDate: '2026-03-07', dueDate: '2026-03-10' }, 'resize-end', -100)).toEqual({
      startDate: '2026-03-07',
      dueDate: '2026-03-07',
    });
    expect(computeDraggedDates({ startDate: '2026-03-07', dueDate: '2026-03-09' }, 'move', 3)).toEqual({
      startDate: '2026-03-10',
      dueDate: '2026-03-12',
    });
  });
});

describe('computeQuickScheduleDates', () => {
  test('clamps inside iteration bounds and uses todayIso in backlog', () => {
    const iter = { startsOn: '2026-12-01', endsOn: '2026-12-14' };

    // Today inside iteration, fits within endsOn
    expect(computeQuickScheduleDates(2.5, iter, '2026-12-05')).toEqual({
      startDate: '2026-12-05',
      dueDate: '2026-12-07',
    });

    // Today near end of iteration -> clamped to endsOn
    expect(computeQuickScheduleDates(5, iter, '2026-12-12')).toEqual({
      startDate: '2026-12-12',
      dueDate: '2026-12-14',
    });

    // Today before iteration starts -> startsOn
    expect(computeQuickScheduleDates(null, iter, '2026-11-20')).toEqual({
      startDate: '2026-12-01',
      dueDate: '2026-12-01',
    });

    // Today after iteration ends -> startsOn
    expect(computeQuickScheduleDates(3, iter, '2026-12-25')).toEqual({
      startDate: '2026-12-01',
      dueDate: '2026-12-03',
    });

    // Backlog starts at todayIso with ceil(estimateDays ?? 1)
    expect(computeQuickScheduleDates(0, undefined, '2026-12-09')).toEqual({
      startDate: '2026-12-09',
      dueDate: '2026-12-09',
    });
    expect(computeQuickScheduleDates(4, undefined, '2026-12-09')).toEqual({
      startDate: '2026-12-09',
      dueDate: '2026-12-12',
    });
  });
});

describe('computeDependencyConnectors', () => {
  test('omits hidden/collapsed/unscheduled edges and marks conflict accurately', () => {
    const sourceOpen = makeItem({
      id: 'a',
      number: 1,
      statusCategory: 'started',
      assigneeId: 'u1',
      assigneeName: 'Alice',
      assigneeActive: true,
      startDate: '2026-12-05',
      dueDate: '2026-12-10',
    });
    const targetConflict = makeItem({
      id: 'b',
      number: 2,
      statusCategory: 'unstarted',
      assigneeId: 'u1',
      assigneeName: 'Alice',
      assigneeActive: true,
      startDate: '2026-12-09',
      dueDate: '2026-12-12',
    });
    const targetAligned = makeItem({
      id: 'c',
      number: 3,
      statusCategory: 'unstarted',
      assigneeId: 'u1',
      assigneeName: 'Alice',
      assigneeActive: true,
      startDate: '2026-12-10',
      dueDate: '2026-12-14',
    });
    const sourceDone = makeItem({
      id: 'd',
      number: 4,
      statusCategory: 'completed',
      assigneeId: 'u1',
      assigneeName: 'Alice',
      assigneeActive: true,
      startDate: '2026-12-05',
      dueDate: '2026-12-10',
    });
    const collapsedParent = makeItem({
      id: 'p',
      number: 5,
      type: 'requirement',
      assigneeId: 'u2',
      assigneeName: 'Bob',
      assigneeActive: true,
      startDate: '2026-12-01',
      dueDate: '2026-12-04',
    });
    const hiddenChild = makeItem({
      id: 'h',
      number: 6,
      parentId: 'p',
      parentNumber: 5,
      assigneeId: 'u2',
      assigneeName: 'Bob',
      assigneeActive: true,
      startDate: '2026-12-02',
      dueDate: '2026-12-03',
    });
    const unscheduled = makeItem({ id: 'u', number: 7, startDate: null, dueDate: null });

    const allItems = [sourceOpen, targetConflict, targetAligned, sourceDone, collapsedParent, hiddenChild, unscheduled];
    const vp = resolveTimelineRange(allItems, undefined, '2026-12-05', 'week');
    const { rows } = buildTimelineRows(allItems, 'hierarchy', new Set(['p']));

    const edges: TimelineEdge[] = [
      { id: 'e-conflict', sourceId: 'a', targetId: 'b' },
      { id: 'e-ok-same-day', sourceId: 'a', targetId: 'c' },
      { id: 'e-ok-completed', sourceId: 'd', targetId: 'b' },
      { id: 'e-hidden-child', sourceId: 'h', targetId: 'b' },
      { id: 'e-unscheduled', sourceId: 'a', targetId: 'u' },
    ];

    const connectors = computeDependencyConnectors(rows, edges, vp, { item: 40, groupHeader: 34 });
    expect(connectors.map((c) => ({ id: c.id, conflict: c.conflict }))).toEqual([
      { id: 'e-conflict', conflict: true },
      { id: 'e-ok-same-day', conflict: false },
      { id: 'e-ok-completed', conflict: false },
    ]);
    expect(connectors[0]?.path).toMatch(/^M\s/);

    // Verify y-coordinates respect groupHeader height in assignee mode
    const assigneeBuilt = buildTimelineRows(allItems, 'assignee', new Set());
    const assigneeConnectors = computeDependencyConnectors(assigneeBuilt.rows, [edges[0]], vp, {
      item: 40,
      groupHeader: 34,
    });
    expect(assigneeConnectors).toHaveLength(1);
    // Row 0 is group_header (34px), Row 1 is 'a' (center = 34 + 20 = 54)
    expect(assigneeConnectors[0]?.sourceY).toBe(54);
  });
});

describe('resolveScopeRedirect for timeline', () => {
  test('preserves tab=timeline, scale, group, q, qf and omits lanes', () => {
    const url = new URL(
      resolveScopeRedirect('timeline', PROJECT_ID, ITER_ID, {
        q: '接口',
        qf: 'blocked,mine',
        view: 'view-1',
        scale: 'day',
        group: 'assignee',
        swimlanes: true,
      }),
      'http://localhost',
    );
    expect(url.pathname).toBe(`/projects/${PROJECT_ID}`);
    expect(url.searchParams.get('scope')).toBe(ITER_ID);
    expect(url.searchParams.get('tab')).toBe('timeline');
    expect(url.searchParams.get('scale')).toBe('day');
    expect(url.searchParams.get('group')).toBe('assignee');
    expect(url.searchParams.get('q')).toBe('接口');
    expect(url.searchParams.get('qf')).toBe('blocked,mine');
    expect(url.searchParams.get('view')).toBe('view-1');
    expect(url.searchParams.has('lanes')).toBe(false);
  });
});
