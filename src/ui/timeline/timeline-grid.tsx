'use client';

import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useState, type RefObject } from 'react';
import { cn } from '@/lib/utils';
import type { Id } from '@/shared/contracts';
import {
  dateToTimelineX,
  type TimelineConnector,
  type TimelineItem,
  type TimelineRow,
  type TimelineRowHeights,
  type TimelineViewport,
} from '@/shared/timeline-model';
import type { Iteration } from '@/shared/work-item-types';
import { useLocale } from '@/ui/i18n/locale-context';
import { resolveStatusColor } from '@/ui/workspace/status-colors';
import { TimelineBar } from './timeline-bar';
import { TimelineConnectors } from './timeline-connectors';
import { extendViewportGrid, formatMonthHeader, weekdayKey } from './timeline-grid-helpers';

type ScheduleDates = { startDate: string | null; dueDate: string | null };

function buildRowOffsets(rows: readonly TimelineRow[], rowHeights: TimelineRowHeights) {
  let yCursor = 0;
  const offsets: Array<{ row: TimelineRow; top: number; height: number }> = [];
  for (const row of rows) {
    const height = row.kind === 'group_header' ? rowHeights.groupHeader : rowHeights.item;
    offsets.push({ row, top: yCursor, height });
    yCursor += height;
  }
  return { rowOffsets: offsets, totalBodyHeight: Math.max(yCursor, 120) };
}

type Props = {
  projectCode: string;
  viewport: TimelineViewport;
  rows: readonly TimelineRow[];
  rowHeights: TimelineRowHeights;
  connectors: readonly TimelineConnector[];
  showConnectors: boolean;
  iteration: Pick<Iteration, 'startsOn' | 'endsOn'> | undefined | null;
  readOnly: boolean;
  unscheduledCount?: number;
  pendingItemIds: ReadonlySet<Id>;
  highlightedId: Id | null;
  hoveredItemId: Id | null;
  hoveredEdgeId: Id | null;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  leftColumnRef: RefObject<HTMLDivElement | null>;
  onHoverItem: (itemId: Id | null) => void;
  onHoverEdge: (edgeId: Id | null) => void;
  onToggleCollapse: (key: string) => void;
  onOpenItem: (itemId: Id) => void;
  onDragPreview: (itemId: Id, dates: ScheduleDates | null) => void;
  onCommitSchedule: (item: TimelineItem, nextDates: ScheduleDates) => void;
};

/**
 * Split sticky-left task hierarchy/assignee list and horizontally scrollable Gantt timeline grid.
 */
export function TimelineGrid({
  projectCode,
  viewport,
  rows,
  rowHeights,
  connectors,
  showConnectors,
  iteration,
  readOnly,
  unscheduledCount = 0,
  pendingItemIds,
  highlightedId,
  hoveredItemId,
  hoveredEdgeId,
  scrollContainerRef,
  leftColumnRef,
  onHoverItem,
  onHoverEdge,
  onToggleCollapse,
  onOpenItem,
  onDragPreview,
  onCommitSchedule,
}: Props) {
  const { t } = useLocale();
  const { rowOffsets, totalBodyHeight } = buildRowOffsets(rows, rowHeights);
  const [canvasWidth, setCanvasWidth] = useState(0);

  useEffect(() => {
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl || typeof ResizeObserver === 'undefined') return;
    const leftEl = leftColumnRef.current;
    const sync = () => {
      const leftWidth = leftEl ? leftEl.getBoundingClientRect().width : 0;
      setCanvasWidth(Math.max(0, Math.ceil(scrollEl.clientWidth - leftWidth)));
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(scrollEl);
    if (leftEl) observer.observe(leftEl);
    return () => observer.disconnect();
  }, [scrollContainerRef, leftColumnRef]);

  const grid = useMemo(() => extendViewportGrid(viewport, canvasWidth), [viewport, canvasWidth]);

  const iterStartX = iteration ? dateToTimelineX(viewport, iteration.startsOn) : null;
  const iterEndX = iteration ? dateToTimelineX(viewport, iteration.endsOn) + viewport.pxPerDay : null;
  const showIterStart = iterStartX !== null && iterStartX >= 0 && iterStartX <= grid.totalWidth;
  const showIterEnd = iterEndX !== null && iterEndX >= 0 && iterEndX <= grid.totalWidth;
  const hasMarkers = viewport.todayX !== null || showIterStart || showIterEnd;
  const headerHeightClass = hasMarkers ? 'h-[74px]' : 'h-[52px]';
  const weekendDays = useMemo(() => grid.days.filter((day) => day.isWeekend), [grid.days]);
  const emptyMessage =
    unscheduledCount > 0
      ? readOnly
        ? t('ins.tl.emptyUnscheduledBelow')
        : t('ins.tl.emptyQuickSchedule')
      : t('ins.tl.emptyNoItems');

  return (
    <div
      role="region"
      aria-label={t('ins.tl.gridAria')}
      className="w-full max-w-full overflow-hidden rounded-md border border-border bg-card"
    >
      <div ref={scrollContainerRef} className="max-h-[72vh] w-full max-w-full overflow-auto">
        <div className="relative flex w-max min-w-full">
          {/* Sticky left task/group column */}
          <div
            ref={leftColumnRef}
            className="sticky left-0 z-30 w-[150px] shrink-0 border-r border-border bg-card sm:w-[clamp(310px,25vw,420px)]"
          >
            <div
              className={cn(
                'sticky top-0 z-40 flex items-center justify-between border-b border-border bg-[var(--ws-surface-subtle)] px-2.5 text-xs font-semibold text-[var(--ws-text-secondary)] sm:px-3',
                headerHeightClass,
              )}
            >
              <span>{t('ins.tl.colWorkItem')}</span>
              <span className="hidden text-[11px] font-normal text-muted-foreground sm:inline">
                {t('ins.tl.colCodeTitle')}
              </span>
            </div>

            {rows.length === 0 ? (
              <div className="flex h-[120px] items-center px-3 text-xs text-muted-foreground">
                {t('ins.tl.noScheduledRows')}
              </div>
            ) : (
              <div>
                {rowOffsets.map(({ row, height }) => {
                  if (row.kind === 'group_header') {
                    return (
                      <div
                        key={`left-group-${row.key}`}
                        style={{ height }}
                        className="flex items-center justify-between gap-1 border-b border-border bg-[var(--ws-surface-subtle)] px-2 text-xs font-semibold text-foreground sm:px-2.5"
                      >
                        <button
                          type="button"
                          aria-expanded={!row.collapsed}
                          onClick={() => onToggleCollapse(row.key)}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left"
                        >
                          {row.collapsed ? (
                            <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                          ) : (
                            <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                          )}
                          <span className="truncate">
                            {row.assigneeId === null
                              ? t('ins.tl.unassigned')
                              : `${row.assigneeName ?? t('ins.tl.unknownMember')}${row.assigneeActive === false ? t('ins.tl.inactiveSuffix') : ''}`}
                          </span>
                        </button>
                        <span className="shrink-0 text-[11px] font-medium text-muted-foreground tabular-nums">
                          {t('ins.tl.itemCount', { n: row.itemCount })}
                          <span className="hidden sm:inline">
                            {' '}
                            · {t('ins.tl.daysCompact', { n: row.estimateDaysSum })}
                          </span>
                        </span>
                      </div>
                    );
                  }

                  const { item } = row;
                  const statusColor = resolveStatusColor(item.statusColor, item.statusCategory);
                  const isHovered = hoveredItemId === item.id;
                  const isHighlighted = highlightedId === item.id;

                  return (
                    <div
                      key={`left-item-${item.id}`}
                      style={{ height }}
                      onMouseEnter={() => onHoverItem(item.id)}
                      onMouseLeave={() => onHoverItem(null)}
                      className={cn(
                        'flex items-center gap-1 border-b border-border px-2 transition-colors sm:gap-1.5 sm:px-2.5',
                        row.depth === 1 && 'pl-5 sm:pl-7',
                        isHovered && 'bg-accent',
                        isHighlighted && 'bg-[var(--ws-primary-soft)]',
                      )}
                    >
                      {row.hasChildren ? (
                        <button
                          type="button"
                          aria-label={row.collapsed ? t('ins.tl.expandChildren') : t('ins.tl.collapseChildren')}
                          aria-expanded={!row.collapsed}
                          onClick={() => onToggleCollapse(item.id)}
                          className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          {row.collapsed ? (
                            <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
                          ) : (
                            <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
                          )}
                        </button>
                      ) : (
                        <span aria-hidden="true" className="w-3 shrink-0 sm:w-5" />
                      )}

                      <button
                        type="button"
                        onClick={() => onOpenItem(item.id)}
                        title={`${projectCode}-${item.number} ${item.title}`}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left sm:gap-1.5"
                      >
                        <span className="ws-status-dot shrink-0" data-status-color={statusColor} aria-hidden="true" />
                        <span className="shrink-0 text-[11px] font-medium text-muted-foreground tabular-nums">
                          {projectCode}-{item.number}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground sm:text-[13px]">
                          {item.title}
                        </span>
                      </button>

                      {row.isOrphan && item.parentNumber !== null && (
                        <span
                          title={t('ins.tl.parentTitle', { code: `${projectCode}-${item.parentNumber}` })}
                          className="hidden shrink-0 rounded border border-border bg-[var(--ws-surface-subtle)] px-1 text-[10px] text-muted-foreground tabular-nums sm:inline-flex"
                        >
                          ↳ #{item.parentNumber}
                        </span>
                      )}

                      {item.assigneeName && (
                        <span
                          title={
                            item.assigneeActive === false
                              ? `${item.assigneeName}${t('ins.tl.inactiveSuffix')}`
                              : item.assigneeName
                          }
                          className="hidden max-w-[4.5rem] shrink-0 truncate text-[11px] text-muted-foreground sm:inline"
                        >
                          {item.assigneeName}
                        </span>
                      )}

                      {item.blockedByCount > 0 && (
                        <span
                          title={t('ins.tl.blockedTitle', { count: item.blockedByCount })}
                          className="hidden shrink-0 items-center text-warning sm:inline-flex"
                        >
                          <AlertTriangle size={13} strokeWidth={2} aria-hidden="true" />
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right horizontally scrollable timeline canvas */}
          <div className="relative min-w-0 flex-1 bg-card" style={{ minWidth: grid.totalWidth }}>
            <div
              className={cn(
                'sticky top-0 z-20 min-w-full border-b border-border bg-[var(--ws-surface-subtle)]',
                headerHeightClass,
              )}
              style={{ width: grid.totalWidth }}
            >
              {/* Top header row (Year-Month or Year) */}
              <div className="relative h-[24px] border-b border-border">
                {grid.topHeaders.map((span) => (
                  <div
                    key={span.key}
                    title={formatMonthHeader(span, t)}
                    style={{ left: span.x, width: span.width }}
                    className="absolute inset-y-0 flex items-center overflow-hidden border-r border-border px-1.5 text-[11px] font-semibold whitespace-nowrap text-[var(--ws-text-secondary)]"
                  >
                    {span.width >= 64 ? formatMonthHeader(span, t) : null}
                  </div>
                ))}
              </div>

              {/* Sub-header row (Day / Week) */}
              <div className="relative h-[28px]">
                {grid.subHeaders.map((span) => {
                  const isToday =
                    viewport.scale === 'day' && viewport.todayX !== null && span.key === viewport.todayIso;
                  const subLabel = span.weekday !== undefined ? t(weekdayKey(span.weekday, 'short')) : null;
                  const tickTitle = isToday
                    ? t('ins.tl.todayTick', {
                        label: span.label,
                        weekday: span.weekday !== undefined ? ` ${t(weekdayKey(span.weekday, 'long'))}` : '',
                      })
                    : subLabel
                      ? `${span.label} ${subLabel}`
                      : span.label;
                  return (
                    <div
                      key={span.key}
                      aria-current={isToday ? 'date' : undefined}
                      title={tickTitle}
                      style={{ left: span.x, width: span.width }}
                      className={cn(
                        'absolute inset-y-0 flex items-center justify-center gap-0.5 overflow-hidden border-r border-border px-1.5 text-[11px] whitespace-nowrap tabular-nums',
                        isToday
                          ? 'bg-[var(--ws-primary-soft)] font-semibold text-[var(--ws-primary)]'
                          : span.isWeekend
                            ? 'bg-muted text-muted-foreground'
                            : 'text-muted-foreground',
                      )}
                    >
                      {span.width >= 32 && (
                        <>
                          <span>{span.label}</span>
                          {subLabel && (
                            <span className={cn('text-[10px]', isToday ? 'opacity-90' : 'opacity-75')}>{subLabel}</span>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Dedicated sticky marker lane for iteration boundaries & today pill (never collides with Row 0 bars) */}
              {hasMarkers && (
                <div className="relative h-[22px] border-t border-border bg-card">
                  {showIterStart && iterStartX !== null && (
                    <div
                      aria-hidden="true"
                      style={{ left: iterStartX }}
                      className="pointer-events-none absolute inset-y-0 z-10 flex items-center border-l border-dashed border-[var(--ws-indigo-dot)]"
                    >
                      <span className="ml-1 inline-block rounded bg-[var(--ws-indigo-bg)] px-1 py-0.5 text-[10px] leading-none font-medium whitespace-nowrap text-[var(--ws-indigo-fg)]">
                        {t('ins.tl.iterationStart')}
                      </span>
                    </div>
                  )}
                  {showIterEnd && iterEndX !== null && (
                    <div
                      aria-hidden="true"
                      style={{ left: iterEndX }}
                      className="pointer-events-none absolute inset-y-0 z-10 flex items-center border-l border-dashed border-[var(--ws-indigo-dot)]"
                    >
                      <span className="-ml-1 inline-block -translate-x-full rounded bg-[var(--ws-indigo-bg)] px-1 py-0.5 text-[10px] leading-none font-medium whitespace-nowrap text-[var(--ws-indigo-fg)]">
                        {t('ins.tl.iterationEnd')}
                      </span>
                    </div>
                  )}
                  {viewport.todayX !== null && (
                    <div
                      aria-hidden="true"
                      style={{ left: viewport.todayX }}
                      className="pointer-events-none absolute inset-y-0 z-20 flex items-center border-l-2 border-primary"
                    >
                      <span className="ml-1 inline-block rounded bg-primary px-1.5 py-0.5 text-[10px] leading-none font-semibold whitespace-nowrap text-primary-foreground">
                        {t('ins.tl.today')}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="relative min-w-full" style={{ width: grid.totalWidth, height: totalBodyHeight }}>
              {/* Weekend vertical column shading */}
              {weekendDays.map((day) => (
                <div
                  key={`wknd-${day.date}`}
                  aria-hidden="true"
                  style={{ left: day.x, width: viewport.pxPerDay }}
                  className="pointer-events-none absolute inset-y-0 bg-muted"
                />
              ))}

              {/* Scale column divider grid lines */}
              {grid.subHeaders.map((span) => (
                <div
                  key={`col-${span.key}`}
                  aria-hidden="true"
                  style={{ left: span.x, width: span.width }}
                  className="pointer-events-none absolute inset-y-0 border-r border-border"
                />
              ))}

              {/* Row stripes / group header bands */}
              {rows.length === 0 ? (
                <div className="relative z-[15] flex h-[120px] items-center justify-center px-4 text-[13px] text-muted-foreground">
                  <span className="sticky right-4 left-[166px] rounded-md border border-border bg-card px-3 py-1.5 sm:left-[calc(clamp(310px,25vw,420px)+16px)]">
                    {emptyMessage}
                  </span>
                </div>
              ) : (
                rowOffsets.map(({ row, top, height }) => (
                  <div
                    key={`grid-row-${row.kind === 'group_header' ? row.key : row.item.id}`}
                    aria-hidden="true"
                    style={{ top, height, width: grid.totalWidth }}
                    className={cn(
                      'pointer-events-none absolute left-0 min-w-full border-b',
                      row.kind === 'group_header' ? 'border-border bg-secondary' : 'border-border',
                      row.kind === 'item' && hoveredItemId === row.item.id && 'bg-[var(--ws-chart-highlight)]',
                    )}
                  />
                ))
              )}

              {/* Iteration start/end dashed boundary vertical lines */}
              {showIterStart && iterStartX !== null && (
                <div
                  aria-hidden="true"
                  style={{ left: iterStartX }}
                  className="pointer-events-none absolute inset-y-0 z-10 border-l border-dashed border-[var(--ws-indigo-dot)]"
                />
              )}
              {showIterEnd && iterEndX !== null && (
                <div
                  aria-hidden="true"
                  style={{ left: iterEndX }}
                  className="pointer-events-none absolute inset-y-0 z-10 border-l border-dashed border-[var(--ws-indigo-dot)]"
                />
              )}

              {/* Today vertical blue highlight & line */}
              {viewport.todayX !== null && (
                <>
                  <div
                    aria-hidden="true"
                    style={{ left: viewport.todayX, width: viewport.pxPerDay }}
                    className="pointer-events-none absolute inset-y-0 bg-[var(--ws-chart-highlight)]"
                  />
                  <div
                    aria-hidden="true"
                    style={{ left: viewport.todayX }}
                    className="pointer-events-none absolute inset-y-0 z-10 w-[2px] bg-primary"
                  />
                </>
              )}

              {/* Dependency SVG connectors */}
              {showConnectors && (
                <TimelineConnectors
                  projectCode={projectCode}
                  connectors={connectors}
                  width={viewport.totalWidth}
                  height={totalBodyHeight}
                  hoveredItemId={hoveredItemId}
                  hoveredEdgeId={hoveredEdgeId}
                  onHoverEdge={onHoverEdge}
                />
              )}

              {/* Gantt bars */}
              {rowOffsets.map(({ row, top, height }) =>
                row.kind === 'item' ? (
                  <TimelineBar
                    key={`bar-${row.item.id}`}
                    projectCode={projectCode}
                    row={row}
                    rowTop={top}
                    rowHeight={height}
                    viewport={viewport}
                    readOnly={readOnly}
                    isPending={pendingItemIds.has(row.item.id)}
                    isHighlighted={highlightedId === row.item.id}
                    isHovered={hoveredItemId === row.item.id}
                    onHoverItem={onHoverItem}
                    onOpenItem={onOpenItem}
                    onDragPreview={onDragPreview}
                    onCommitSchedule={onCommitSchedule}
                  />
                ) : null,
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
