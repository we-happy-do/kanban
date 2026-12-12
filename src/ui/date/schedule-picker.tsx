'use client';

import { Calendar as CalendarIcon, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { RequiredMark } from '@/ui/workspace/required-field-helpers';
import { formatIsoDate, parseIsoDateStrict, quickDatePresets } from './date-utils';

type Schedule = { startDate: string; dueDate: string };
type Field = keyof Schedule;
const fields = ['startDate', 'dueDate'] as const;
const empty = { startDate: '', dueDate: '' };

type Props = {
  baseId: string;
  form?: string;
  value?: Schedule;
  defaultValue?: Schedule;
  onChange?: (value: Schedule) => void;
  requireStartDate: boolean;
  requireDueDate: boolean;
  disabled: boolean;
};

export function SchedulePicker({
  baseId,
  form,
  value,
  defaultValue = empty,
  onChange,
  requireStartDate,
  requireDueDate,
  disabled,
}: Props) {
  const anchor = useRef<HTMLDivElement>(null);
  const [local, setLocal] = useState(defaultValue);
  const dates = value ?? local;
  const [draft, setDraft] = useState<{ field: Field; text: string } | null>(null);
  const [active, setActive] = useState<Field | null>(null);
  const [month, setMonth] = useState(() => new Date());
  const [hover, setHover] = useState<Date | null>(null);
  const start = parseIsoDateStrict(dates.startDate);
  const due = parseIsoDateStrict(dates.dueDate);
  const from = active === 'startDate' && hover && due ? hover : start;
  const to = active === 'dueDate' && hover && start ? hover : due;

  function update(next: Schedule) {
    if (!value) setLocal(next);
    onChange?.(next);
  }

  function open(field: Field) {
    setActive(field);
    setHover(null);
    setMonth(parseIsoDateStrict(dates[field]) ?? start ?? due ?? new Date());
  }

  function finishInput() {
    if (!draft) return;
    if (!draft.text.trim()) update({ ...dates, [draft.field]: '' });
    setDraft(null);
  }

  function unavailable(day: Date) {
    return active === 'startDate' ? !!due && day > due : !!start && day < start;
  }

  function choose(day: Date) {
    if (!active || unavailable(day)) return;
    update({ ...dates, [active]: formatIsoDate(day) });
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
      <div ref={anchor} className="col-span-2 grid grid-cols-2 gap-2">
        {fields.map((field) => {
          const first = field === 'startDate';
          const label = first ? '计划开始日期' : '截止日期';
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
                  className="min-w-0 flex-1 bg-transparent pl-1 text-[13px] tabular-nums outline-none focus-visible:shadow-none"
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
                      setDraft(null);
                      setActive(null);
                    }
                  }}
                />
                {dates[field] && !required && (
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={first ? '清除开始' : '清除截止'}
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
                  aria-label="打开日历"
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
          aria-label="排期日历"
          className="w-auto p-2.5"
        >
          <div className="flex gap-1">
            {fields.map((field) => (
              <button
                type="button"
                key={field}
                aria-pressed={active === field}
                onClick={() => open(field)}
                className="flex-1 rounded py-1 text-xs hover:bg-muted aria-pressed:bg-[var(--ws-primary-soft)] aria-pressed:text-[var(--ws-primary-hover)]"
              >
                {field === 'startDate' ? '开始' : '截止'} {dates[field].slice(5) || '未设置'}
              </button>
            ))}
          </div>
          <Calendar
            mode="range"
            month={month}
            onMonthChange={setMonth}
            selected={from || to ? { from: from ?? to ?? undefined, to: to ?? from ?? undefined } : undefined}
            disabled={unavailable}
            onSelect={(_, day) => choose(day)}
            onDayMouseEnter={(day) => setHover(unavailable(day) ? null : day)}
            onDayMouseLeave={() => setHover(null)}
          />
          <div className="mt-2 flex justify-between border-t border-[var(--ws-border)] pt-2 text-xs">
            {quickDatePresets().map((preset) => {
              const day = parseIsoDateStrict(preset.value)!;
              return (
                <button
                  type="button"
                  key={preset.label}
                  disabled={unavailable(day)}
                  onClick={() => choose(day)}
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
                onClick={() => {
                  update(empty);
                  setActive(null);
                }}
              >
                全部清除
              </button>
            )}
          </div>
        </PopoverContent>
      )}
    </Popover>
  );
}
