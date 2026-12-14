'use client';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { BoardCard, CardFieldPrefs } from '@/shared/board-model';
import { useLocale } from '@/ui/i18n/locale-context';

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
  const { t } = useLocale();
  const hasStart = cardFields.startDate && Boolean(item.startDate);
  const showDueInSchedule = cardFields.dueDate && Boolean(item.dueDate);
  const scheduleOverdue = hasStart && showDueInSchedule && overdue;
  const scheduleText = showDueInSchedule
    ? `${scheduleOverdue ? t('shl.bd.overduePrefix') : ''}${item.startDate} ~ ${item.dueDate}`
    : t('shl.bd.sched.from', { date: item.startDate ?? '' });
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
              {t('shl.bd.sched.tipStart', { date: item.startDate ?? '' })}
              {showDueInSchedule ? t('shl.bd.sched.tipDue', { date: item.dueDate ?? '' }) : ''}
            </TooltipContent>
          </Tooltip>
        ) : (
          <span className={scheduleCls} data-overdue={scheduleOverdue ? 'true' : undefined}>
            {scheduleText}
          </span>
        ))}
      {cardFields.dueDate && item.dueDate && !hasStart && (
        <span className={dueCls} data-overdue={overdue ? 'true' : undefined}>
          {overdue ? `${t('shl.bd.overduePrefix')}${item.dueDate}` : item.dueDate}
        </span>
      )}
    </>
  );
}
