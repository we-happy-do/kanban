'use client';

import { addDays, addYears } from 'date-fns';
import { Calendar as CalendarIcon, Clock } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { useLocale } from '@/ui/i18n/locale-context';
import { useCalendarI18n } from './use-calendar-i18n';
import { formatLocalIsoDateTime, formatTimezoneOffset, parseDateTimeDraft } from './date-utils';

export type DateTimePickerProps = {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  maxLength?: number;
  required?: boolean;
  disabled?: boolean;
  className?: string;
};

const subscribe = () => () => {};
const isClient = () => true;
const isServer = () => false;

const HOURS = Array.from({ length: 24 }, (_, idx) => String(idx).padStart(2, '0'));
const BASE_MINUTES = ['00', '15', '30', '45', '59'];

export function DateTimePicker({
  id,
  name,
  value,
  defaultValue = '',
  onChange,
  ariaLabel,
  placeholder = '2027-01-01T00:00:00+08:00',
  maxLength = 40,
  required = false,
  disabled = false,
  className,
}: DateTimePickerProps) {
  const { t } = useLocale();
  const calendarI18n = useCalendarI18n();
  const shellRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const mounted = useSyncExternalStore(subscribe, isClient, isServer);
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);

  const currentValue = isControlled ? value : internalValue;
  const parsed = useMemo(() => parseDateTimeDraft(currentValue), [currentValue]);
  const [month, setMonth] = useState<Date>(() => parsed.date ?? new Date());
  const [draftTime, setDraftTime] = useState({ hour: '23', minute: '59' });

  const activeHour = parsed.date ? parsed.hour : draftTime.hour;
  const activeMinute = parsed.date ? parsed.minute : draftTime.minute;
  const tzOffset = useMemo(() => {
    if (parsed.offset) return parsed.offset;
    if (!mounted) return '+08:00';
    const base = parsed.date ?? new Date();
    const target = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate(),
      Number(activeHour),
      Number(activeMinute),
    );
    return formatTimezoneOffset(target.getTimezoneOffset());
  }, [parsed.offset, parsed.date, mounted, activeHour, activeMinute]);

  useEffect(() => {
    if (isControlled) return;
    const form = inputRef.current?.form;
    if (!form) return;
    const onReset = () => {
      setInternalValue(defaultValue);
      setOpen(false);
      setDraftTime({ hour: '23', minute: '59' });
    };
    form.addEventListener('reset', onReset);
    return () => form.removeEventListener('reset', onReset);
  }, [isControlled, defaultValue]);

  const minuteOptions = useMemo(
    () => (BASE_MINUTES.includes(activeMinute) ? BASE_MINUTES : [...BASE_MINUTES, activeMinute].sort()),
    [activeMinute],
  );

  const presets = useMemo(() => {
    if (!mounted) return [];
    const now = new Date();
    const h = Number(activeHour);
    const m = Number(activeMinute);
    return [
      { label: t('date.after7d'), value: formatLocalIsoDateTime(addDays(now, 7), h, m) },
      { label: t('date.after30d'), value: formatLocalIsoDateTime(addDays(now, 30), h, m) },
      { label: t('date.after90d'), value: formatLocalIsoDateTime(addDays(now, 90), h, m) },
      { label: t('date.after1y'), value: formatLocalIsoDateTime(addYears(now, 1), h, m) },
    ];
  }, [mounted, activeHour, activeMinute, t]);

  function applyValue(next: string) {
    if (!isControlled) setInternalValue(next);
    onChange?.(next);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (disabled && nextOpen) return;
    if (nextOpen) {
      setMonth(parsed.date ?? new Date());
      setDraftTime({ hour: parsed.hour, minute: parsed.minute });
    }
    setOpen(nextOpen);
  }

  function handleTimeChange(nextHour: string, nextMinute: string) {
    setDraftTime({ hour: nextHour, minute: nextMinute });
    if (parsed.date) {
      applyValue(formatLocalIsoDateTime(parsed.date, Number(nextHour), Number(nextMinute), parsed.offset ?? undefined));
    }
  }

  const timeSelectClass =
    'h-7 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card px-1.5 text-xs text-foreground tabular-nums outline-none focus-visible:border-[var(--ws-primary)] focus-visible:ring-2 focus-visible:ring-focus-tint';

  return (
    <Popover open={open && !disabled} onOpenChange={handleOpenChange}>
      <div
        ref={shellRef}
        className={cn(
          'relative inline-flex h-9 w-full items-center rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card transition-colors focus-within:border-[var(--ws-primary)] focus-within:ring-2 focus-within:ring-focus-tint has-[>input:disabled]:cursor-not-allowed has-[>input:disabled]:bg-[var(--ws-surface-subtle)] has-[>input:disabled]:opacity-70',
          open && !disabled && 'border-[var(--ws-primary)] ring-2 ring-focus-tint',
          disabled && 'cursor-not-allowed bg-[var(--ws-surface-subtle)] opacity-70',
          className,
        )}
      >
        <input
          ref={inputRef}
          id={id}
          name={name}
          type="text"
          autoComplete="off"
          aria-label={ariaLabel}
          placeholder={placeholder}
          maxLength={maxLength}
          required={required}
          disabled={disabled}
          value={currentValue}
          onChange={(event) => {
            const next = event.currentTarget.value;
            applyValue(next);
            const nextParsed = parseDateTimeDraft(next);
            if (nextParsed.date) {
              setMonth(nextParsed.date);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              if (open) {
                event.preventDefault();
                event.stopPropagation();
                event.nativeEvent.stopImmediatePropagation();
                setOpen(false);
              }
            }
          }}
          className="h-full w-full min-w-0 bg-transparent pl-2.5 pr-8 text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:shadow-none tabular-nums"
        />
        <PopoverTrigger
          type="button"
          disabled={disabled}
          aria-label={t('date.openDateTimeCalendar')}
          className="absolute right-0.5 inline-flex size-7 cursor-pointer items-center justify-center rounded-[var(--ws-radius-sm)] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-primary)] focus-visible:shadow-none disabled:pointer-events-none disabled:opacity-40"
        >
          <CalendarIcon size={14} strokeWidth={1.75} aria-hidden="true" />
        </PopoverTrigger>
      </div>

      <PopoverContent
        anchor={shellRef}
        align="start"
        className="w-auto max-w-[calc(100vw-24px)] p-2.5"
        aria-label={ariaLabel ? t('date.pickerOf', { label: ariaLabel }) : t('date.pickDateTime')}
      >
        <Calendar
          {...calendarI18n}
          mode="single"
          required
          selected={parsed.date ?? undefined}
          month={month}
          onMonthChange={setMonth}
          onSelect={(date) => {
            if (!date) return;
            applyValue(
              formatLocalIsoDateTime(date, Number(activeHour), Number(activeMinute), parsed.offset ?? undefined),
            );
            setOpen(false);
          }}
        />
        <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--ws-border)] pt-2">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <Clock size={12} strokeWidth={1.75} aria-hidden="true" />
            {t('date.time')}
          </span>
          <div className="inline-flex items-center gap-1">
            <select
              aria-label={t('date.hour')}
              value={activeHour}
              onChange={(event) => handleTimeChange(event.currentTarget.value, activeMinute)}
              className={timeSelectClass}
            >
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
            <span className="text-xs text-muted-foreground" aria-hidden="true">
              :
            </span>
            <select
              aria-label={t('date.minute')}
              value={activeMinute}
              onChange={(event) => handleTimeChange(activeHour, event.currentTarget.value)}
              className={timeSelectClass}
            >
              {minuteOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <span className="ml-1 rounded bg-[var(--ws-surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
              {tzOffset}
            </span>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--ws-border)] pt-2">
          <div className="flex flex-wrap items-center gap-1">
            {presets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  const presetParsed = parseDateTimeDraft(preset.value);
                  if (presetParsed.date) setMonth(presetParsed.date);
                  applyValue(preset.value);
                  setOpen(false);
                }}
                className={cn(
                  'cursor-pointer rounded-[var(--ws-radius-sm)] px-2 py-1 text-xs font-medium transition-colors',
                  currentValue === preset.value
                    ? 'bg-[var(--ws-primary-soft)] text-[var(--ws-primary-hover)]'
                    : 'bg-[var(--ws-surface-subtle)] text-foreground hover:bg-muted',
                )}
              >
                {preset.label}
              </button>
            ))}
          </div>
          {!required && (
            <button
              type="button"
              onClick={() => {
                applyValue('');
                setOpen(false);
              }}
              className="cursor-pointer rounded-[var(--ws-radius-sm)] px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {t('date.clear')}
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
