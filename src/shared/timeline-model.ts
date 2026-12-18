import { DomainError, type Id, type StatusColor } from './contracts';
import type { ItemProgress, Iteration, WorkItem } from './work-item-types';

const MS_PER_DAY = 86_400_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Maximum active work items loaded per timeline view query. */
export const TIMELINE_MAX_ITEMS = 500;
export const timelineScales = ['day', 'week'] as const;
export const timelineGroupBys = ['hierarchy', 'assignee'] as const;
export type TimelineScale = (typeof timelineScales)[number];
export type TimelineGroupBy = (typeof timelineGroupBys)[number];

/** Timeline work item projection consumed by geometry and UI modules. */
export type TimelineItem = Omit<
  WorkItem,
  'description' | 'archivedAt' | 'projectId' | 'priority' | 'scope' | 'createdAt' | 'externalKey' | 'externalUrl'
> &
  Partial<Pick<WorkItem, 'projectId' | 'priority' | 'scope' | 'createdAt'>> & {
    statusName: string;
    statusColor: StatusColor | null;
    assigneeName: string | null;
    assigneeActive: boolean | null;
    parentNumber: number | null;
    parentArchived: boolean;
    childProgress: ItemProgress | null;
    hasActiveChildInScope: boolean;
    blockedByCount: number;
  };

/** Directed `blocks` link (`sourceId` blocks `targetId`) among timeline items. */
export type TimelineEdge = { id: Id; sourceId: Id; targetId: Id };
export type TimelineBarKind = 'explicit' | 'single_start' | 'single_due' | 'envelope';
export type ResolvedTimelineBar = { kind: TimelineBarKind; startDate: string; endDate: string };
export type TimelineDayColumn = { date: string; dayOfMonth: number; weekday: number; isWeekend: boolean; x: number };
export type TimelineHeaderSpan = {
  key: string;
  label: string;
  /** Month spans only: calendar year/month so the UI can localize the heading. */
  year?: number;
  month?: number;
  /** Day-scale sub headers only: weekday index (0 = Sunday) for UI localization. */
  weekday?: number;
  x: number;
  width: number;
  isWeekend?: boolean;
};
export type TimelineRowHeights = { item: number; groupHeader: number };

export type TimelineGroupHeaderRow = {
  kind: 'group_header';
  key: string;
  assigneeId: Id | null;
  /** Stable zh-CN sort/fallback label; the UI renders the localized label from assigneeName/assigneeActive. */
  label: string;
  assigneeName: string | null;
  assigneeActive: boolean | null;
  itemCount: number;
  estimateDaysSum: number;
  collapsed: boolean;
};

export type TimelineItemRow = {
  kind: 'item';
  item: TimelineItem;
  bar: ResolvedTimelineBar;
  depth: 0 | 1;
  hasChildren: boolean;
  collapsed: boolean;
  isOrphan: boolean;
};

export type TimelineRow = TimelineGroupHeaderRow | TimelineItemRow;

export type TimelineViewport = {
  scale: TimelineScale;
  startDate: string;
  endDate: string;
  totalDays: number;
  pxPerDay: number;
  totalWidth: number;
  todayIso: string;
  todayX: number | null;
  days: TimelineDayColumn[];
  topHeaders: TimelineHeaderSpan[];
  subHeaders: TimelineHeaderSpan[];
};

export type TimelineConnector = {
  id: Id;
  sourceId: Id;
  targetId: Id;
  sourceNumber: number;
  targetNumber: number;
  sourceEndDate: string;
  targetStartDate: string;
  conflict: boolean;
  path: string;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
};

const SCALE_CONFIG: Record<TimelineScale, { pxPerDay: number; padLeft: number; padRight: number }> = {
  day: { pxPerDay: 36, padLeft: 7, padRight: 14 },
  week: { pxPerDay: 18, padLeft: 7, padRight: 21 },
};

function parseUtcDayMs(isoDate: string): number {
  const match = ISO_DATE_RE.exec(isoDate);
  if (!match) throw new DomainError('invalid', '无效的日期格式');
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (new Date(ms).toISOString().slice(0, 10) !== isoDate) throw new DomainError('invalid', '无效的日历日期');
  return ms;
}

const formatUtcDayMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addUtcDays = (isoDate: string, delta: number) => formatUtcDayMs(parseUtcDayMs(isoDate) + delta * MS_PER_DAY);
const diffUtcDays = (fromIso: string, toIso: string) =>
  Math.round((parseUtcDayMs(toIso) - parseUtcDayMs(fromIso)) / MS_PER_DAY);

function alignStartByScale(isoDate: string, scale: TimelineScale): string {
  const ms = parseUtcDayMs(isoDate);
  if (scale === 'week') return formatUtcDayMs(ms - ((new Date(ms).getUTCDay() + 6) % 7) * MS_PER_DAY);
  return isoDate;
}

function isoWeekNumber(mondayMs: number): number {
  const thu = new Date(mondayMs + 3 * MS_PER_DAY);
  const jan4 = new Date(Date.UTC(thu.getUTCFullYear(), 0, 4));
  const jan4MondayMs = jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * MS_PER_DAY;
  return Math.floor((mondayMs - jan4MondayMs) / (7 * MS_PER_DAY)) + 1;
}

function groupDaySpans(
  days: readonly TimelineDayColumn[],
  pxPerDay: number,
  describe: (day: TimelineDayColumn, index: number) => Omit<TimelineHeaderSpan, 'x' | 'width'>,
): TimelineHeaderSpan[] {
  const spans: TimelineHeaderSpan[] = [];
  for (let i = 0; i < days.length; i += 1) {
    const meta = describe(days[i], i);
    const prev = spans[spans.length - 1];
    if (prev && prev.key === meta.key) prev.width += pxPerDay;
    else spans.push({ ...meta, x: days[i].x, width: pxPerDay });
  }
  return spans;
}

function pushBucket<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const bucket = map.get(key);
  if (bucket) bucket.push(value);
  else map.set(key, [value]);
}

/** Parses `scale` URL query parameter, defaulting to `'week'`. */
export const parseTimelineScale = (raw?: string): TimelineScale => (raw === 'day' || raw === 'week' ? raw : 'week');

/** Parses `group` URL query parameter, defaulting to `'hierarchy'`. */
export const parseTimelineGroupBy = (raw?: string): TimelineGroupBy =>
  raw === 'hierarchy' || raw === 'assignee' ? raw : 'hierarchy';

/** Computes padded, aligned timeline viewport geometry and header columns. */
export function resolveTimelineRange(
  items: readonly TimelineItem[],
  iteration: Pick<Iteration, 'startsOn' | 'endsOn'> | undefined | null,
  todayIso: string,
  scale: TimelineScale,
): TimelineViewport {
  const dates: string[] = iteration ? [iteration.startsOn, iteration.endsOn] : [];
  for (const item of items) {
    if (item.startDate) dates.push(item.startDate);
    if (item.dueDate) dates.push(item.dueDate);
  }
  const contentStart = dates.length ? dates.reduce((a, b) => (b < a ? b : a)) : addUtcDays(todayIso, -7);
  const contentEnd = dates.length ? dates.reduce((a, b) => (b > a ? b : a)) : addUtcDays(todayIso, 35);
  const { pxPerDay, padLeft, padRight } = SCALE_CONFIG[scale];
  const startDate = alignStartByScale(addUtcDays(contentStart, -padLeft), scale);
  const endDate = addUtcDays(contentEnd, padRight);
  const startMs = parseUtcDayMs(startDate);
  const totalDays = Math.max(1, diffUtcDays(startDate, endDate) + 1);

  const days: TimelineDayColumn[] = Array.from({ length: totalDays }, (_, i) => {
    const ms = startMs + i * MS_PER_DAY;
    const d = new Date(ms);
    const weekday = d.getUTCDay();
    return {
      date: formatUtcDayMs(ms),
      dayOfMonth: d.getUTCDate(),
      weekday,
      isWeekend: weekday === 0 || weekday === 6,
      x: i * pxPerDay,
    };
  });

  const topHeaders = groupDaySpans(days, pxPerDay, (day) => {
    const [yyyy, mm] = day.date.split('-');
    return { key: `${yyyy}-${mm}`, label: `${yyyy}-${mm}`, year: Number(yyyy), month: Number(mm) };
  });
  const subHeaders = groupDaySpans(days, pxPerDay, (day, idx) => {
    if (scale === 'day')
      return {
        key: day.date,
        label: String(day.dayOfMonth),
        weekday: day.weekday,
        isWeekend: day.isWeekend,
      };
    const weekIdx = Math.floor(idx / 7);
    const ms = parseUtcDayMs(days[weekIdx * 7].date);
    const d = new Date(ms);
    return { key: `w-${weekIdx}`, label: `W${isoWeekNumber(ms)} · ${d.getUTCMonth() + 1}/${d.getUTCDate()}` };
  });
  const todayX = todayIso >= startDate && todayIso <= endDate ? diffUtcDays(startDate, todayIso) * pxPerDay : null;
  return {
    scale,
    startDate,
    endDate,
    totalDays,
    pxPerDay,
    totalWidth: totalDays * pxPerDay,
    todayIso,
    todayX,
    days,
    topHeaders,
    subHeaders,
  };
}

/** Converts an ISO date to its pixel X coordinate on the timeline viewport. */
export const dateToTimelineX = (viewport: Pick<TimelineViewport, 'startDate' | 'pxPerDay'>, dateIso: string): number =>
  diffUtcDays(viewport.startDate, dateIso) * viewport.pxPerDay;

/** Computes horizontal pixel geometry (`left`, `width`) for a resolved timeline bar. */
export function resolveBarRect(
  bar: Pick<ResolvedTimelineBar, 'kind' | 'startDate' | 'endDate'>,
  viewport: Pick<TimelineViewport, 'startDate' | 'pxPerDay'>,
): { left: number; width: number } {
  const left = dateToTimelineX(viewport, bar.startDate);
  const spanDays = Math.max(1, diffUtcDays(bar.startDate, bar.endDate) + 1);
  const minWidth =
    bar.kind === 'single_start' || bar.kind === 'single_due'
      ? Math.max(viewport.pxPerDay, 20)
      : Math.max(viewport.pxPerDay, 8);
  return { left, width: Math.max(spanDays * viewport.pxPerDay, minWidth) };
}

/** Resolves explicit, single-sided, or parent envelope bar dates for an item. */
export function resolveItemBar(
  item: Pick<TimelineItem, 'startDate' | 'dueDate'>,
  visibleChildren: readonly Pick<TimelineItem, 'startDate' | 'dueDate'>[],
): ResolvedTimelineBar | null {
  if (item.startDate !== null && item.dueDate !== null) {
    return {
      kind: 'explicit',
      startDate: item.startDate,
      endDate: item.dueDate >= item.startDate ? item.dueDate : item.startDate,
    };
  }
  if (item.startDate !== null) return { kind: 'single_start', startDate: item.startDate, endDate: item.startDate };
  if (item.dueDate !== null) return { kind: 'single_due', startDate: item.dueDate, endDate: item.dueDate };
  let minStart: string | null = null;
  let maxEnd: string | null = null;
  for (const child of visibleChildren) {
    const childBar = resolveItemBar(child, []);
    if (!childBar) continue;
    if (minStart === null || childBar.startDate < minStart) minStart = childBar.startDate;
    if (maxEnd === null || childBar.endDate > maxEnd) maxEnd = childBar.endDate;
  }
  return minStart !== null && maxEnd !== null ? { kind: 'envelope', startDate: minStart, endDate: maxEnd } : null;
}

type ScheduledEntry = { item: TimelineItem; bar: ResolvedTimelineBar };
const compareScheduled = (a: ScheduledEntry, b: ScheduledEntry) =>
  a.bar.startDate.localeCompare(b.bar.startDate) || a.item.number - b.item.number || a.item.id.localeCompare(b.item.id);
const toItemRow = (
  entry: ScheduledEntry,
  depth: 0 | 1 = 0,
  hasChildren = false,
  collapsed = false,
  isOrphan = false,
): TimelineItemRow => ({
  kind: 'item',
  item: entry.item,
  bar: entry.bar,
  depth,
  hasChildren,
  collapsed,
  isOrphan,
});

/** Builds visible timeline rows (hierarchy tree or assignee groups) and unscheduled items. */
export function buildTimelineRows(
  items: readonly TimelineItem[],
  groupBy: TimelineGroupBy,
  collapsedIds: ReadonlySet<string>,
): { rows: TimelineRow[]; unscheduled: TimelineItem[] } {
  const childrenByParent = new Map<Id, TimelineItem[]>();
  for (const item of items) if (item.parentId) pushBucket(childrenByParent, item.parentId, item);

  const scheduled: ScheduledEntry[] = [];
  const unscheduled: TimelineItem[] = [];
  for (const item of items) {
    const bar = resolveItemBar(item, childrenByParent.get(item.id) ?? []);
    if (bar) scheduled.push({ item, bar });
    else unscheduled.push(item);
  }
  unscheduled.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));

  const rows: TimelineRow[] = [];
  if (groupBy === 'hierarchy') {
    const scheduledIds = new Set(scheduled.map((e) => e.item.id));
    const scheduledChildren = new Map<Id, ScheduledEntry[]>();
    const topLevel: ScheduledEntry[] = [];
    for (const entry of scheduled) {
      if (entry.item.parentId && scheduledIds.has(entry.item.parentId))
        pushBucket(scheduledChildren, entry.item.parentId, entry);
      else topLevel.push(entry);
    }
    for (const entry of topLevel.sort(compareScheduled)) {
      const kids = (scheduledChildren.get(entry.item.id) ?? []).sort(compareScheduled);
      const collapsed = collapsedIds.has(entry.item.id);
      rows.push(toItemRow(entry, 0, kids.length > 0, collapsed, entry.item.parentId !== null));
      if (!collapsed) for (const kid of kids) rows.push(toItemRow(kid, 1));
    }
    return { rows, unscheduled };
  }

  const byAssignee = new Map<string, ScheduledEntry[]>();
  for (const entry of scheduled) pushBucket(byAssignee, entry.item.assigneeId ?? 'unassigned', entry);
  const orderedGroups = [...byAssignee.entries()]
    .map(([key, entries]) => {
      const sample = entries[0].item;
      const label = sample.assigneeId
        ? `${sample.assigneeName ?? '未知成员'}${sample.assigneeActive === false ? '（已退出）' : ''}`
        : '未分配';
      const rank = sample.assigneeId === null ? 2 : sample.assigneeActive === false ? 1 : 0;
      return {
        key,
        assigneeId: sample.assigneeId,
        assigneeName: sample.assigneeName ?? null,
        label,
        assigneeActive: sample.assigneeActive,
        rank,
        entries,
      };
    })
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label, 'zh-CN') || a.key.localeCompare(b.key));

  for (const group of orderedGroups) {
    group.entries.sort(compareScheduled);
    let rawEstimateSum = 0;
    for (const { item } of group.entries)
      if (!item.hasActiveChildInScope && item.estimateDays !== null) rawEstimateSum += item.estimateDays;
    const collapsed = collapsedIds.has(group.key);
    rows.push({
      kind: 'group_header',
      key: group.key,
      assigneeId: group.assigneeId,
      label: group.label,
      assigneeName: group.assigneeName,
      assigneeActive: group.assigneeActive,
      itemCount: group.entries.length,
      estimateDaysSum: Math.round(rawEstimateSum * 100) / 100,
      collapsed,
    });
    if (!collapsed)
      for (const entry of group.entries) rows.push(toItemRow(entry, 0, false, false, entry.item.parentId !== null));
  }
  return { rows, unscheduled };
}

function buildConnectorPath(sx: number, sy: number, tx: number, ty: number, itemHeight: number): string {
  const lead = 12;
  if (tx >= sx + lead * 2) {
    if (sy === ty) return `M ${sx} ${sy} L ${tx} ${ty}`;
    const mx = Math.round((sx + tx) / 2);
    return `M ${sx} ${sy} L ${mx} ${sy} L ${mx} ${ty} L ${tx} ${ty}`;
  }
  const midY = Math.abs(ty - sy) <= itemHeight ? (sy + ty) / 2 : sy + (ty >= sy ? 1 : -1) * (itemHeight / 2);
  return `M ${sx} ${sy} L ${sx + lead} ${sy} L ${sx + lead} ${midY} L ${tx - lead} ${midY} L ${tx - lead} ${ty} L ${tx} ${ty}`;
}

/** Computes visible Finish-to-Start dependency connectors and schedule conflict flags. */
export function computeDependencyConnectors(
  rows: readonly TimelineRow[],
  edges: readonly TimelineEdge[],
  viewport: Pick<TimelineViewport, 'startDate' | 'pxPerDay'>,
  rowHeights: TimelineRowHeights = { item: 40, groupHeader: 34 },
): TimelineConnector[] {
  const visible = new Map<Id, { row: TimelineItemRow; centerY: number; left: number; right: number }>();
  let y = 0;
  for (const row of rows) {
    const height = row.kind === 'group_header' ? rowHeights.groupHeader : rowHeights.item;
    if (row.kind === 'item') {
      const rect = resolveBarRect(row.bar, viewport);
      visible.set(row.item.id, { row, centerY: y + height / 2, left: rect.left, right: rect.left + rect.width });
    }
    y += height;
  }

  const connectors: TimelineConnector[] = [];
  for (const edge of edges) {
    const source = visible.get(edge.sourceId);
    const target = visible.get(edge.targetId);
    if (!source || !target) continue;
    connectors.push({
      id: edge.id,
      sourceId: edge.sourceId,
      targetId: edge.targetId,
      sourceNumber: source.row.item.number,
      targetNumber: target.row.item.number,
      sourceEndDate: source.row.bar.endDate,
      targetStartDate: target.row.bar.startDate,
      conflict: source.row.item.statusCategory !== 'completed' && target.row.bar.startDate < source.row.bar.endDate,
      path: buildConnectorPath(source.right, source.centerY, target.left, target.centerY, rowHeights.item),
      sourceX: source.right,
      sourceY: source.centerY,
      targetX: target.left,
      targetY: target.centerY,
    });
  }
  return connectors;
}

/** Computes updated `[startDate, dueDate]` after pointer drag, preserving single-sided move semantics. */
export function computeDraggedDates(
  item: Pick<TimelineItem, 'startDate' | 'dueDate'>,
  mode: 'move' | 'resize-start' | 'resize-end',
  deltaDays: number,
): { startDate: string | null; dueDate: string | null } {
  const delta = Math.round(deltaDays) || 0;
  if (item.startDate === null && item.dueDate === null) return { startDate: null, dueDate: null };
  if (mode === 'move') {
    if (item.startDate !== null && item.dueDate !== null) {
      const end = item.dueDate >= item.startDate ? item.dueDate : item.startDate;
      return { startDate: addUtcDays(item.startDate, delta), dueDate: addUtcDays(end, delta) };
    }
    return item.startDate !== null
      ? { startDate: addUtcDays(item.startDate, delta), dueDate: null }
      : { startDate: null, dueDate: addUtcDays(item.dueDate!, delta) };
  }
  const rawStart = item.startDate ?? item.dueDate!;
  const rawEnd = item.dueDate ?? item.startDate!;
  const clampedEnd = rawEnd >= rawStart ? rawEnd : rawStart;
  if (mode === 'resize-start') {
    const candidate = addUtcDays(rawStart, delta);
    return { startDate: candidate <= clampedEnd ? candidate : clampedEnd, dueDate: clampedEnd };
  }
  const candidate = addUtcDays(clampedEnd, delta);
  return { startDate: rawStart, dueDate: candidate >= rawStart ? candidate : rawStart };
}

/** Computes default schedule dates when quick-scheduling an unscheduled item. */
export function computeQuickScheduleDates(
  estimateDays: number | null,
  iteration: Pick<Iteration, 'startsOn' | 'endsOn'> | undefined | null,
  todayIso: string,
): { startDate: string; dueDate: string } {
  const durationDays = Math.max(1, Math.ceil(estimateDays ?? 1));
  if (!iteration) return { startDate: todayIso, dueDate: addUtcDays(todayIso, durationDays - 1) };
  const startDate = todayIso > iteration.endsOn || todayIso < iteration.startsOn ? iteration.startsOn : todayIso;
  const rawDue = addUtcDays(startDate, durationDays - 1);
  const clampedDue = rawDue > iteration.endsOn ? iteration.endsOn : rawDue;
  return { startDate, dueDate: clampedDue >= startDate ? clampedDue : startDate };
}
