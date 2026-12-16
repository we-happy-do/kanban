'use client';

import { Calendar as CalendarIcon, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Popover, PopoverContent } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { useLocale } from '@/ui/i18n/locale-context';

import { RequiredMark } from '@/ui/workspace/required-field-helpers';
import { formatIsoDate, parseIsoDateStrict } from './date-utils';
import {
  EMPTY_SCHEDULE,
  SCHEDULE_FIELDS,
  SchedulePopoverBody,
  type ScheduleDates,
  type ScheduleField,
} from './schedule-popover-body';

type Props = {
  inline?: boolean;
  baseId: string;
  form?: string;
  value?: ScheduleDates;
  defaultValue?: ScheduleDates;
  onChange?: (value: ScheduleDates) => void;
  requireStartDate: boolean;
  requireDueDate: boolean;
  disabled: boolean;
};

export function SchedulePicker({
  inline = false,
  baseId,
  form,
  value,
  defaultValue = EMPTY_SCHEDULE,
  onChange,
  requireStartDate,
  requireDueDate,
  disabled,
}: Props) {
  const { t } = useLocale();
  const anchor = useRef<HTMLDivElement>(null);
  const [local, setLocal] = useState(defaultValue);
  const dates = value ?? local;
  const [draft, setDraft] = useState<{ field: ScheduleField; text: string } | null>(null);
  const [active, setActive] = useState<ScheduleField | null>(null);
  const [month, setMonth] = useState(() => new Date());
  const [hover, setHover] = useState<Date | null>(null);
  const start = parseIsoDateStrict(dates.startDate);
  const due = parseIsoDateStrict(dates.dueDate);

  function update(next: ScheduleDates) {
    if (!value) setLocal(next);
    onChange?.(next);
  }

  function open(field: ScheduleField) {
    setActive(field);
    setHover(null);
    setMonth(parseIsoDateStrict(dates[field]) ?? start ?? due ?? new Date());
  }

  function finishInput() {
    if (!draft) return;
    if (!draft.text.trim()) update({ ...dates, [draft.field]: '' });
    setDraft(null);
  }

  function choose(isoDate: string, day: Date) {
    if (!active) return;
    update({ ...dates, [active]: isoDate });
    setHover(null);
    setMonth(day);
    setActive(active === 'startDate' && !due ? 'dueDate' : null);
  }

  return (
    <Popover
      open={!!active && !disabled}
      onOpenChange={(next, details) => {
        if (next) return;
        const target = details.event.target;
        if (details.reason === 'outside-press' && target instanceof Node && anchor.current?.contains(target)) return;
        setActive(null);
      }}
    >
      <div
        ref={anchor}
        className={
          inline
            ? 'col-span-full grid grid-cols-2 gap-2 min-[1920px]:col-span-2 [&_.app-field>div]:h-7'
            : 'col-span-2 grid grid-cols-2 gap-2'
        }
      >
        {SCHEDULE_FIELDS.map((field) => {
          const first = field === 'startDate';
          const label = first ? t('date.startDate') : t('tbl.row.dueDate');
          const required = first ? requireStartDate : requireDueDate;
          const id = baseId + (first ? '-start-date' : '-due-date');
          return (
            <div key={field} className={form ? 'app-field' : 'flex min-w-0 flex-col gap-1.5 text-[13px] font-medium'}>
              <label className={form ? 'item-rail-label' : undefined} htmlFor={id}>
                {label}
                {required && <RequiredMark />}
              </label>
              <div
                className={cn(
                  'flex h-9 items-center rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card px-1 focus-within:border-[var(--ws-primary)]',
                  active === field && 'border-[var(--ws-primary)] ring-2 ring-focus-tint',
                  disabled && 'opacity-70',
                )}
              >
                <input type="hidden" name={field} form={form} value={dates[field]} />
                <input
                  id={id}
                  form={form}
                  type="text"
                  autoComplete="off"
                  aria-label={label}
                  required={required}
                  disabled={disabled}
                  placeholder="YYYY-MM-DD"
                  className="min-w-0 flex-1 bg-transparent pl-1 text-[13px] placeholder:text-muted-foreground tabular-nums outline-none focus-visible:shadow-none"
                  value={draft?.field === field ? draft.text : dates[field]}
                  onClick={() => open(field)}
                  onChange={(event) => {
                    const text = event.currentTarget.value;
                    setDraft({ field, text });
                    const parsed = parseIsoDateStrict(text);
                    if (parsed) {
                      update({ ...dates, [field]: formatIsoDate(parsed) });
                      setMonth(parsed);
                    }
                  }}
                  onBlur={finishInput}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && (draft || active)) {
                      event.preventDefault();
                      finishInput();
                      setActive(null);
                    } else if (event.key === 'Escape') {
                      if (active || draft) {
                        event.preventDefault();
                        event.stopPropagation();
                        event.nativeEvent.stopImmediatePropagation();
                        setDraft(null);
                        setActive(null);
                      }
                    }
                  }}
                />
                {dates[field] && !required && (
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={first ? t('date.clearStart') : t('date.clearDue')}
                    className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted"
                    onClick={() => {
                      update({ ...dates, [field]: '' });
                      open(field);
                    }}
                  >
                    <X size={13} />
                  </button>
                )}
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={t('date.openCalendar')}
                  aria-expanded={active === field}
                  className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted"
                  onClick={() => (active === field ? setActive(null) : open(field))}
                >
                  <CalendarIcon size={14} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {active && !disabled && (
        <PopoverContent
          anchor={anchor}
          align="start"
          initialFocus={false}
          aria-label={t('date.scheduleCalendar')}
          className="w-auto p-2.5"
        >
          <SchedulePopoverBody
            dates={dates}
            active={active}
            month={month}
            hover={hover}
            requireStartDate={requireStartDate}
            requireDueDate={requireDueDate}
            onActiveChange={open}
            onMonthChange={setMonth}
            onHoverChange={setHover}
            onSelectDay={choose}
            onClearAll={() => {
              update(EMPTY_SCHEDULE);
              setActive(null);
            }}
          />
        </PopoverContent>
      )}
    </Popover>
  );
}
