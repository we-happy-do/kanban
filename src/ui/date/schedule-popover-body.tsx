'use client';

import { Calendar } from '@/components/ui/calendar';
import { useLocale } from '@/ui/i18n/locale-context';
import { useCalendarI18n } from './use-calendar-i18n';
import { formatIsoDate, parseIsoDateStrict, quickDatePresets } from './date-utils';

export type ScheduleDates = { startDate: string; dueDate: string };
export type ScheduleField = keyof ScheduleDates;
export const SCHEDULE_FIELDS = ['startDate', 'dueDate'] as const;
export const EMPTY_SCHEDULE: ScheduleDates = { startDate: '', dueDate: '' };

type Props = {
  dates: ScheduleDates;
  active: ScheduleField;
  month: Date;
  hover: Date | null;
  requireStartDate: boolean;
  requireDueDate: boolean;
  onActiveChange: (field: ScheduleField) => void;
  onMonthChange: (month: Date) => void;
  onHoverChange: (day: Date | null) => void;
  onSelectDay: (isoDate: string, day: Date) => void;
  onClearAll: () => void;
};

/** Shared range calendar body used by both detail SchedulePicker and table schedule DatePicker. */
export function SchedulePopoverBody({
  dates,
  active,
  month,
  hover,
  requireStartDate,
  requireDueDate,
  onActiveChange,
  onMonthChange,
  onHoverChange,
  onSelectDay,
  onClearAll,
}: Props) {
  const { t } = useLocale();
  const calendarI18n = useCalendarI18n();
  const start = parseIsoDateStrict(dates.startDate);
  const due = parseIsoDateStrict(dates.dueDate);
  const from = active === 'startDate' && hover && due ? hover : start;
  const to = active === 'dueDate' && hover && start ? hover : due;

  function unavailable(day: Date) {
    return active === 'startDate' ? !!due && day > due : !!start && day < start;
  }

  function handleChoose(day: Date) {
    if (unavailable(day)) return;
    onSelectDay(formatIsoDate(day), day);
  }

  return (
    <>
      <div className="flex gap-1">
        {SCHEDULE_FIELDS.map((field) => (
          <button
            type="button"
            key={field}
            aria-pressed={active === field}
            onClick={() => onActiveChange(field)}
            className="flex-1 rounded py-1 text-xs hover:bg-muted aria-pressed:bg-[var(--ws-primary-soft)] aria-pressed:text-[var(--ws-primary-hover)]"
          >
            {field === 'startDate' ? t('date.start') : t('date.due')} {dates[field].slice(5) || t('date.unset')}
          </button>
        ))}
      </div>
      <Calendar
        {...calendarI18n}
        mode="range"
        month={month}
        onMonthChange={onMonthChange}
        selected={from || to ? { from: from ?? to ?? undefined, to: to ?? from ?? undefined } : undefined}
        disabled={unavailable}
        onSelect={(_, day) => handleChoose(day)}
        onDayMouseEnter={(day) => onHoverChange(unavailable(day) ? null : day)}
        onDayMouseLeave={() => onHoverChange(null)}
      />
      <div className="mt-2 flex justify-between border-t border-[var(--ws-border)] pt-2 text-xs">
        {quickDatePresets(undefined, t).map((preset) => {
          const day = parseIsoDateStrict(preset.value)!;
          return (
            <button
              type="button"
              key={preset.label}
              disabled={unavailable(day)}
              onClick={() => handleChoose(day)}
              className="rounded px-1.5 py-1 hover:bg-muted disabled:opacity-40"
            >
              {preset.label}
            </button>
          );
        })}
        {!requireStartDate && !requireDueDate && (
          <button
            type="button"
            className="rounded px-1.5 py-1 text-muted-foreground hover:bg-muted"
            onClick={onClearAll}
          >
            {t('date.clearAll')}
          </button>
        )}
      </div>
    </>
  );
}
