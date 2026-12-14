'use client';

import { CalendarPlus, ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { Id } from '@/shared/contracts';
import { computeQuickScheduleDates, type TimelineItem } from '@/shared/timeline-model';
import type { Iteration } from '@/shared/work-item-types';
import { getTypeLabelsT } from '@/ui/table/config';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';
import { BlockedBadge } from '@/ui/workspace/blocked-badge';
import { resolveStatusColor } from '@/ui/workspace/status-colors';

type Props = {
  projectCode: string;
  items: readonly TimelineItem[];
  scheduledCount: number;
  iteration: Pick<Iteration, 'startsOn' | 'endsOn'> | undefined | null;
  todayIso: string;
  readOnly: boolean;
  pendingItemIds: ReadonlySet<Id>;
  onOpenItem: (itemId: Id) => void;
  onQuickSchedule: (item: TimelineItem) => void;
};

/**
 * Collapsible bottom drawer listing unscheduled items with one-click quick scheduling into the timeline.
 */
export function TimelineUnscheduled({
  projectCode,
  items,
  scheduledCount,
  iteration,
  todayIso,
  readOnly,
  pendingItemIds,
  onOpenItem,
  onQuickSchedule,
}: Props) {
  const { t } = useLocale();
  const [expandedOverride, setExpandedOverride] = useState<boolean | null>(null);
  const expanded = expandedOverride ?? (scheduledCount === 0 && items.length > 0);

  return (
    <section aria-label={t('ins.tl.unscheduledTitle')} className="mt-3 overflow-hidden border-y border-border bg-card">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpandedOverride(!expanded)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 bg-[var(--ws-surface-subtle)] px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--ws-surface-hover)]"
      >
        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
          {expanded ? (
            <ChevronDown size={15} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <ChevronRight size={15} strokeWidth={1.75} aria-hidden="true" />
          )}
          <span>{t('ins.tl.unscheduledHeading', { count: items.length })}</span>
        </span>
        {scheduledCount === 0 && items.length > 0 && !readOnly && (
          <span className="hidden text-xs text-muted-foreground sm:inline">{t('ins.tl.unscheduledHint')}</span>
        )}
      </button>

      {expanded && (
        <div className="border-t border-border">
          {items.length === 0 ? (
            <p className="m-0 px-4 py-3 text-[13px] text-muted-foreground">{t('ins.tl.allScheduled')}</p>
          ) : (
            <ul className="m-0 divide-y divide-border p-0">
              {items.map((item) => {
                const statusColor = resolveStatusColor(item.statusColor, item.statusCategory);
                const assigneeText = item.assigneeId
                  ? `${item.assigneeName ?? t('ins.tl.unknownMember')}${item.assigneeActive === false ? t('ins.tl.inactiveSuffix') : ''}`
                  : t('ins.tl.unassigned');
                const quickDates = computeQuickScheduleDates(item.estimateDays, iteration, todayIso);
                const isPending = pendingItemIds.has(item.id);

                return (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-[13px] hover:bg-[var(--ws-surface-subtle)]"
                  >
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                      <span
                        className="ws-status-dot shrink-0"
                        data-status-color={statusColor}
                        title={statusLabel(item.statusName, t)}
                        aria-hidden="true"
                      />
                      <span className="shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
                        {projectCode}-{item.number}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenItem(item.id)}
                        className="min-w-0 cursor-pointer truncate text-left font-medium text-foreground hover:text-[var(--ws-primary)] hover:underline"
                      >
                        {item.title}
                      </button>
                      {item.blockedByCount > 0 && <BlockedBadge count={item.blockedByCount} compact />}
                      <span className="rounded border border-border bg-[var(--ws-surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ws-text-secondary)]">
                        {getTypeLabelsT(t)[item.type]}
                      </span>
                      <span className="text-xs text-[var(--ws-text-secondary)]">{assigneeText}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {item.estimateDays !== null
                          ? t('ins.tl.days', { n: item.estimateDays })
                          : t('ins.tl.noEstimate')}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={readOnly || isPending}
                      title={
                        readOnly
                          ? t('ins.tl.archivedNoSchedule')
                          : t('ins.tl.quickScheduleTitle', { start: quickDates.startDate, due: quickDates.dueDate })
                      }
                      onClick={() => onQuickSchedule(item)}
                      className="ws-btn h-7 shrink-0 px-2.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <CalendarPlus size={13} strokeWidth={1.75} aria-hidden="true" />
                      <span>{isPending ? t('ins.tl.scheduling') : t('ins.tl.quickSchedule')}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
