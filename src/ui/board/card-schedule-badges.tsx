'use client';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { BoardCard, CardFieldPrefs } from '@/shared/board-model';

export function CardScheduleBadges({
  item,
  cardFields,
  overdue,
  withTooltip,
}: {
  item: BoardCard;
  cardFields: CardFieldPrefs;
  overdue: boolean;
  withTooltip: boolean;
}) {
  const hasStart = cardFields.startDate && Boolean(item.startDate);
  const showDueInSchedule = cardFields.dueDate && Boolean(item.dueDate);
  const scheduleOverdue = hasStart && showDueInSchedule && overdue;
  const scheduleText = showDueInSchedule
    ? `${scheduleOverdue ? '已逾期 · ' : ''}${item.startDate} ~ ${item.dueDate}`
    : `始 ${item.startDate}`;
  const scheduleCls = scheduleOverdue
    ? 'board-chip board-chip-schedule board-card-due-overdue'
    : 'board-chip board-chip-schedule';
  const dueCls = overdue ? 'board-card-due board-card-due-overdue' : 'board-card-due';
  return (
    <>
      {hasStart &&
        (withTooltip ? (
          <Tooltip>
            <TooltipTrigger
              render={<span className={scheduleCls} data-overdue={scheduleOverdue ? 'true' : undefined} />}
            >
              {scheduleText}
            </TooltipTrigger>
            <TooltipContent>
              计划开始：{item.startDate}
              {showDueInSchedule ? `，截止：${item.dueDate}` : ''}
            </TooltipContent>
          </Tooltip>
        ) : (
          <span className={scheduleCls} data-overdue={scheduleOverdue ? 'true' : undefined}>
            {scheduleText}
          </span>
        ))}
      {cardFields.dueDate && item.dueDate && !hasStart && (
        <span className={dueCls} data-overdue={overdue ? 'true' : undefined}>
          {overdue ? `已逾期 · ${item.dueDate}` : item.dueDate}
        </span>
      )}
    </>
  );
}
