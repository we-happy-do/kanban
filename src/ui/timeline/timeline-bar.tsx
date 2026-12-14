'use client';

import { AlertTriangle } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { cn } from '@/lib/utils';
import type { Id } from '@/shared/contracts';
import type { MessageKey } from '@/shared/i18n';
import {
  computeDraggedDates,
  resolveBarRect,
  type TimelineItem,
  type TimelineItemRow,
  type TimelineViewport,
} from '@/shared/timeline-model';
import { useLocale } from '@/ui/i18n/locale-context';
import { resolveStatusColor } from '@/ui/workspace/status-colors';

type DragMode = 'move' | 'resize-start' | 'resize-end';
type ScheduleDates = { startDate: string | null; dueDate: string | null };
const MS_PER_DAY = 86_400_000;

function computeOverdueDays(
  dueDate: string | null,
  todayIso: string,
  statusCategory: TimelineItem['statusCategory'],
): number {
  if (statusCategory === 'completed' || !dueDate || dueDate >= todayIso) return 0;
  const [dy, dm, dd] = dueDate.split('-').map(Number);
  const [ty, tm, td] = todayIso.split('-').map(Number);
  return Math.max(0, Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(dy, dm - 1, dd)) / MS_PER_DAY));
}

type Props = {
  projectCode: string;
  row: TimelineItemRow;
  rowTop: number;
  rowHeight: number;
  viewport: TimelineViewport;
  readOnly: boolean;
  isPending: boolean;
  isHighlighted: boolean;
  isHovered: boolean;
  onHoverItem: (itemId: Id | null) => void;
  onOpenItem: (itemId: Id) => void;
  onDragPreview: (itemId: Id, nextDates: ScheduleDates | null) => void;
  onCommitSchedule: (item: TimelineItem, nextDates: ScheduleDates) => void;
};

type DragTooltip = {
  clientX: number;
  clientY: number;
  startDate: string | null;
  dueDate: string | null;
};

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

function formatDragBadge(dates: DragTooltip, t: Translate): string {
  if (dates.startDate && dates.dueDate) return `${dates.startDate.slice(5)} ~ ${dates.dueDate.slice(5)}`;
  if (dates.startDate) return t('ins.tl.dragStart', { date: dates.startDate.slice(5) });
  if (dates.dueDate) return t('ins.tl.dragDue', { date: dates.dueDate.slice(5) });
  return '';
}

function datesChanged(prev: Pick<TimelineItem, 'startDate' | 'dueDate'>, next: ScheduleDates): boolean {
  return prev.startDate !== next.startDate || prev.dueDate !== next.dueDate;
}

/**
 * Interactive Gantt bar supporting explicit, single-sided, and parent envelope visualization with drag/resize.
 */
export function TimelineBar({
  projectCode,
  row,
  rowTop,
  rowHeight,
  viewport,
  readOnly,
  isPending,
  isHighlighted,
  isHovered,
  onHoverItem,
  onOpenItem,
  onDragPreview,
  onCommitSchedule,
}: Props) {
  const { t } = useLocale();
  const { item, bar } = row;
  const rect = resolveBarRect(bar, viewport);
  const isEnvelope = bar.kind === 'envelope';
  const isSingle = bar.kind === 'single_start' || bar.kind === 'single_due';
  const canDrag = !readOnly && !isEnvelope && !isPending;
  const showResizeHandles = canDrag && rect.width >= 16;
  const resizeHandleWidthClass = rect.width < 24 ? 'w-1' : 'w-1.5';
  const statusColor = resolveStatusColor(item.statusColor, item.statusCategory);
  const overdueDays = isEnvelope ? 0 : computeOverdueDays(item.dueDate, viewport.todayIso, item.statusCategory);
  const isOverdue = overdueDays > 0;
  const barColor = isOverdue ? 'rose' : statusColor;

  const [dragTooltip, setDragTooltip] = useState<DragTooltip | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => () => cleanupDragRef.current?.(), []);

  function startPointerDrag(event: ReactPointerEvent<HTMLElement>, mode: DragMode) {
    if (!canDrag) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    cleanupDragRef.current?.();

    const startX = event.clientX;
    const startY = event.clientY;
    const origStart = item.startDate;
    const origDue = item.dueDate;
    let moved = false;
    let lastDeltaDays = 0;
    let latestDates: ScheduleDates = { startDate: origStart, dueDate: origDue };

    const handleMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!moved) {
        if (Math.hypot(dx, dy) < 4) return;
        moved = true;
      }
      const deltaDays = Math.round(dx / viewport.pxPerDay);
      if (deltaDays !== lastDeltaDays) {
        lastDeltaDays = deltaDays;
        latestDates = computeDraggedDates({ startDate: origStart, dueDate: origDue }, mode, deltaDays);
        onDragPreview(item.id, latestDates);
      }
      setDragTooltip({
        clientX: moveEvent.clientX,
        clientY: moveEvent.clientY,
        startDate: latestDates.startDate,
        dueDate: latestDates.dueDate,
      });
    };

    const finish = (commit: boolean) => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
      setDragTooltip(null);
      onDragPreview(item.id, null);

      if (moved) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        if (commit && datesChanged({ startDate: origStart, dueDate: origDue }, latestDates)) {
          onCommitSchedule(item, latestDates);
        }
      } else if (commit && mode === 'move') {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        onOpenItem(item.id);
      }
    };

    const handleUp = () => finish(true);
    const handleCancel = () => finish(false);
    const handleKeyDown = (keyEvent: globalThis.KeyboardEvent) => {
      if (keyEvent.key === 'Escape') {
        keyEvent.preventDefault();
        finish(false);
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleCancel);
    window.addEventListener('keydown', handleKeyDown);

    cleanupDragRef.current = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleCancel);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }

  function handleBodyClick() {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onOpenItem(item.id);
  }

  function handleBodyKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onOpenItem(item.id);
    }
  }

  const codeLabel = `${projectCode}-${item.number}`;
  const overdueSuffix = isOverdue ? t('ins.tl.overdueSuffix', { days: overdueDays }) : '';
  const blockedSuffix = item.blockedByCount > 0 ? t('ins.tl.blockedSuffix', { count: item.blockedByCount }) : '';
  const rangeText = `${bar.startDate} ~ ${bar.endDate}`;
  const singleDragHint = readOnly ? '' : t('ins.tl.singleDragHint');
  const titleParams = { code: codeLabel, title: item.title, overdue: overdueSuffix, blocked: blockedSuffix };
  const barTitle = isEnvelope
    ? t('ins.tl.barEnvelope', { ...titleParams, range: rangeText })
    : bar.kind === 'single_start'
      ? t('ins.tl.barSingleStart', { ...titleParams, date: bar.startDate, hint: singleDragHint })
      : bar.kind === 'single_due'
        ? t('ins.tl.barSingleDue', { ...titleParams, date: bar.endDate, hint: singleDragHint })
        : t('ins.tl.barRange', { ...titleParams, range: rangeText });

  if (isEnvelope) {
    const top = rowTop + Math.round((rowHeight - 16) / 2);
    const progressText = item.childProgress ? `${item.childProgress.completed}/${item.childProgress.total}` : '';
    return (
      <div
        data-timeline-bar={item.id}
        data-bar-kind={bar.kind}
        style={{ left: rect.left, width: rect.width, top, height: 16 }}
        onMouseEnter={() => onHoverItem(item.id)}
        onMouseLeave={() => onHoverItem(null)}
        className={cn(
          'absolute z-[15] flex items-center rounded-t-[3px] border border-input bg-muted text-[11px] font-medium text-[var(--ws-text-secondary)] select-none',
          isHovered && 'border-primary bg-accent',
          isHighlighted && 'ring-2 ring-[var(--ws-primary)] ring-offset-1',
        )}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-[5px] left-[-1px] h-0 w-0 border-t-[5px] border-r-[5px] border-t-muted-foreground border-r-transparent"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-[-1px] -bottom-[5px] h-0 w-0 border-t-[5px] border-l-[5px] border-t-muted-foreground border-l-transparent"
        />
        <button
          type="button"
          title={barTitle}
          aria-label={barTitle}
          onClick={handleBodyClick}
          className="flex h-full w-full min-w-0 cursor-pointer items-center justify-between gap-1.5 overflow-hidden px-2 text-left"
        >
          <span className="truncate">{rect.width >= 110 ? item.title : `#${item.number}`}</span>
          {progressText && rect.width >= 68 && (
            <span className="shrink-0 text-[10px] font-semibold tabular-nums">{progressText}</span>
          )}
        </button>
      </div>
    );
  }

  const barHeight = 26;
  const top = rowTop + Math.round((rowHeight - barHeight) / 2);
  const showMeta = rect.width >= (isOverdue ? 260 : 200) && (item.assigneeName || item.estimateDays !== null);

  return (
    <>
      <div
        data-timeline-bar={item.id}
        data-bar-kind={bar.kind}
        data-status-color={barColor}
        data-overdue={isOverdue ? 'true' : undefined}
        aria-busy={isPending || undefined}
        style={{ left: rect.left, width: rect.width, top, height: barHeight }}
        onMouseEnter={() => onHoverItem(item.id)}
        onMouseLeave={() => onHoverItem(null)}
        className={cn(
          'group/bar absolute z-[15] flex items-center bg-[var(--ws-status-bg)] text-[var(--ws-status-fg)] shadow-xs select-none transition-[box-shadow,opacity]',
          isSingle
            ? 'rounded-full border-[1.5px] border-dashed border-[var(--ws-status-dot)]'
            : 'rounded-[5px] border border-[var(--ws-status-border)] border-l-[3px] border-l-[var(--ws-status-dot)]',
          isPending && 'opacity-65',
          isHovered && 'ring-1 ring-primary',
          isHighlighted && 'ring-2 ring-[var(--ws-primary)] ring-offset-1',
        )}
      >
        {showResizeHandles && (
          <button
            type="button"
            aria-label={t('ins.tl.resizeStart')}
            onPointerDown={(e) => startPointerDrag(e, 'resize-start')}
            className={cn(
              'absolute inset-y-0 left-0 z-10 cursor-ew-resize rounded-l-[inherit] bg-transparent opacity-0 transition-opacity hover:bg-[var(--ws-focus-tint)] focus-visible:opacity-100 group-hover/bar:opacity-100',
              resizeHandleWidthClass,
            )}
          />
        )}
        <div
          role="button"
          tabIndex={0}
          title={barTitle}
          aria-label={barTitle}
          onPointerDown={(e) => startPointerDrag(e, 'move')}
          onClick={handleBodyClick}
          onKeyDown={handleBodyKeyDown}
          className={cn(
            'flex h-full w-full min-w-0 items-center justify-between gap-1.5 overflow-hidden text-xs font-medium',
            rect.width >= 40 ? 'px-2' : rect.width >= 20 ? 'px-1' : 'px-0.5',
            canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
          )}
        >
          <span className="flex min-w-0 items-center gap-1 overflow-hidden">
            {item.blockedByCount > 0 && (
              <AlertTriangle size={12} strokeWidth={2} aria-hidden="true" className="shrink-0 text-warning" />
            )}
            {isOverdue && rect.width >= 52 && (
              <span className="shrink-0 text-[10px] font-semibold tabular-nums">
                {rect.width >= 110 ? t('ins.tl.overdueLong', { days: overdueDays }) : t('ins.tl.overdueShort')}
              </span>
            )}
            <span className="truncate">
              {rect.width >= 88
                ? item.title
                : isSingle
                  ? bar.kind === 'single_start'
                    ? t('ins.tl.singleStartShort')
                    : t('ins.tl.singleDueShort')
                  : `#${item.number}`}
            </span>
          </span>
          {showMeta && (
            <span className="shrink-0 text-[11px] opacity-80 tabular-nums">
              {item.assigneeName ?? ''}
              {item.assigneeName && item.estimateDays !== null ? ' · ' : ''}
              {item.estimateDays !== null ? `${item.estimateDays}d` : ''}
            </span>
          )}
        </div>
        {showResizeHandles && (
          <button
            type="button"
            aria-label={t('ins.tl.resizeEnd')}
            onPointerDown={(e) => startPointerDrag(e, 'resize-end')}
            className={cn(
              'absolute inset-y-0 right-0 z-10 cursor-ew-resize rounded-r-[inherit] bg-transparent opacity-0 transition-opacity hover:bg-[var(--ws-focus-tint)] focus-visible:opacity-100 group-hover/bar:opacity-100',
              resizeHandleWidthClass,
            )}
          />
        )}
      </div>

      {dragTooltip && (
        <div
          role="status"
          style={{
            left: Math.max(8, Math.min(dragTooltip.clientX + 12, window.innerWidth - 180)),
            top: Math.max(8, dragTooltip.clientY - 30),
          }}
          className="pointer-events-none fixed z-50 rounded-sm bg-foreground px-2 py-1 text-xs font-medium whitespace-nowrap text-card shadow-[var(--ws-shadow-md)] tabular-nums"
        >
          {formatDragBadge(dragTooltip, t)}
        </div>
      )}
    </>
  );
}
