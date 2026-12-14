'use client';

import { ArrowRight, Calendar as CalendarIcon } from 'lucide-react';
import { useCallback, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import type { DateRange } from 'react-day-picker';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { useLocale } from '@/ui/i18n/locale-context';
import { useCalendarI18n } from './use-calendar-i18n';
import { formatIsoDate, parseIsoDateStrict } from './date-utils';

export type DateRangePreset = {
  label: string;
  startDate: string;
  endDate: string;
};

export type DateRangePickerProps = {
  startId?: string;
  endId?: string;
  startDate: string;
  endDate: string;
  onChange: (next: { startDate: string; endDate: string }) => void;
  onApply?: (next: { startDate: string; endDate: string }) => void;
  presets?: readonly DateRangePreset[];
  disabled?: boolean;
  startInputRef?: RefObject<HTMLInputElement | null>;
  className?: string;
};

function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => {};
      }
      const media = window.matchMedia(query);
      media.addEventListener('change', onStoreChange);
      return () => media.removeEventListener('change', onStoreChange);
    },
    [query],
  );

  const getSnapshot = useCallback(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(query).matches;
  }, [query]);

  const getServerSnapshot = useCallback(() => false, []);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function DateRangePicker({
  startId = 'date-range-start',
  endId = 'date-range-end',
  startDate,
  endDate,
  onChange,
  onApply,
  presets = [],
  disabled = false,
  startInputRef,
  className,
}: DateRangePickerProps) {
  const { t } = useLocale();
  const calendarI18n = useCalendarI18n();
  const isDesktop = useMediaQuery('(min-width: 640px)');
  const [open, setOpen] = useState(false);
  const [activeAnchor, setActiveAnchor] = useState<'start' | 'end'>('start');
  const containerRef = useRef<HTMLDivElement>(null);
  const startShellRef = useRef<HTMLDivElement>(null);
  const endShellRef = useRef<HTMLDivElement>(null);
  const endTriggerWasOpenRef = useRef<boolean | null>(null);
  const [startDraft, setStartDraft] = useState<string | null>(null);
  const [endDraft, setEndDraft] = useState<string | null>(null);
  const [pendingRange, setPendingRange] = useState<{ startDate: string; endDate: string }>({
    startDate,
    endDate,
  });
  const [month, setMonth] = useState<Date>(() => parseIsoDateStrict(startDate) ?? new Date());

  const displayStart = startDraft !== null ? startDraft : startDate;
  const displayEnd = endDraft !== null ? endDraft : endDate;

  const selectedRange = useMemo<DateRange | undefined>(() => {
    const from = parseIsoDateStrict(pendingRange.startDate) ?? undefined;
    const to = parseIsoDateStrict(pendingRange.endDate) ?? undefined;
    if (!from && !to) return undefined;
    return { from, to };
  }, [pendingRange.endDate, pendingRange.startDate]);

  function handleOpenChange(nextOpen: boolean) {
    if (disabled && nextOpen) return;
    if (nextOpen) {
      setPendingRange({ startDate, endDate });
      const anchor = parseIsoDateStrict(startDate) ?? parseIsoDateStrict(endDate) ?? new Date();
      setMonth(anchor);
    }
    setOpen(nextOpen);
  }

  function handleStartChange(raw: string) {
    setStartDraft(raw);
    const trimmed = raw.trim();
    if (trimmed === '') {
      return;
    }
    const parsed = parseIsoDateStrict(trimmed);
    if (parsed) {
      const normalized = formatIsoDate(parsed);
      onChange({ startDate: normalized, endDate });
      setMonth(parsed);
    }
  }

  function commitStartDraft() {
    if (startDraft === null) return;
    const trimmed = startDraft.trim();
    if (trimmed === '') {
      setStartDraft(null);
      onChange({ startDate: '', endDate });
      return;
    }
    const parsed = parseIsoDateStrict(trimmed);
    if (parsed) {
      const normalized = formatIsoDate(parsed);
      setStartDraft(null);
      onChange({ startDate: normalized, endDate });
      setMonth(parsed);
      return;
    }
    setStartDraft(null);
  }

  function handleEndChange(raw: string) {
    setEndDraft(raw);
    const trimmed = raw.trim();
    if (trimmed === '') {
      return;
    }
    const parsed = parseIsoDateStrict(trimmed);
    if (parsed) {
      const normalized = formatIsoDate(parsed);
      onChange({ startDate, endDate: normalized });
    }
  }

  function commitEndDraft() {
    if (endDraft === null) return;
    const trimmed = endDraft.trim();
    if (trimmed === '') {
      setEndDraft(null);
      onChange({ startDate, endDate: '' });
      return;
    }
    const parsed = parseIsoDateStrict(trimmed);
    if (parsed) {
      const normalized = formatIsoDate(parsed);
      setEndDraft(null);
      onChange({ startDate, endDate: normalized });
      return;
    }
    setEndDraft(null);
  }

  function handleRangeSelect(range: DateRange | undefined) {
    if (!range) {
      setPendingRange({ startDate: '', endDate: '' });
      return;
    }
    const nextStart = range.from ? formatIsoDate(range.from) : '';
    const nextEnd = range.to ? formatIsoDate(range.to) : '';
    setPendingRange({ startDate: nextStart, endDate: nextEnd });
  }

  function handleApplyRange() {
    if (!pendingRange.startDate) return;
    const next = {
      startDate: pendingRange.startDate,
      endDate: pendingRange.endDate || pendingRange.startDate,
    };
    setStartDraft(null);
    setEndDraft(null);
    onChange(next);
    onApply?.(next);
    setOpen(false);
  }

  function handlePresetSelect(preset: DateRangePreset) {
    const next = { startDate: preset.startDate, endDate: preset.endDate };
    setPendingRange(next);
    setStartDraft(null);
    setEndDraft(null);
    onChange(next);
    onApply?.(next);
    setOpen(false);
  }

  function handleClear() {
    const empty = { startDate: '', endDate: '' };
    setPendingRange(empty);
    setStartDraft(null);
    setEndDraft(null);
    onChange(empty);
    onApply?.(empty);
    setOpen(false);
  }

  const inputShellClass = cn(
    'relative inline-flex h-9 w-full items-center rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card transition-colors focus-within:border-[var(--ws-primary)] focus-within:ring-2 focus-within:ring-focus-tint has-[>input:disabled]:cursor-not-allowed has-[>input:disabled]:bg-[var(--ws-surface-subtle)] has-[>input:disabled]:opacity-70',
    open && !disabled && 'border-[var(--ws-primary)] ring-2 ring-focus-tint',
    disabled && 'cursor-not-allowed bg-[var(--ws-surface-subtle)] opacity-70',
  );

  const inputClass =
    'h-full w-full min-w-0 bg-transparent pl-2.5 pr-8 text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:shadow-none tabular-nums';

  const triggerBtnClass =
    'absolute right-0.5 inline-flex size-7 cursor-pointer items-center justify-center rounded-[var(--ws-radius-sm)] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-primary)] focus-visible:shadow-none disabled:pointer-events-none disabled:opacity-40';

  return (
    <Popover open={open && !disabled} onOpenChange={handleOpenChange}>
      <div
        ref={containerRef}
        className={cn(
          'grid min-w-0 grid-cols-1 items-end gap-2 sm:col-span-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]',
          className,
        )}
      >
        <div className="app-field min-w-0">
          <label htmlFor={startId} className="app-label">
            {t('date.startDate')}
          </label>
          <div ref={startShellRef} className={inputShellClass}>
            <input type="hidden" name="startDate" value={startDate} />
            <input
              ref={startInputRef}
              id={startId}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="YYYY-MM-DD"
              required
              disabled={disabled}
              value={displayStart}
              onChange={(event) => handleStartChange(event.currentTarget.value)}
              onBlur={commitStartDraft}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && startDraft !== null) {
                  event.preventDefault();
                  commitStartDraft();
                } else if (event.key === 'Escape') {
                  if (open || startDraft !== null) {
                    event.preventDefault();
                    event.stopPropagation();
                    event.nativeEvent.stopImmediatePropagation();
                    setStartDraft(null);
                    setOpen(false);
                  }
                }
              }}
              className={inputClass}
            />
            <PopoverTrigger
              type="button"
              disabled={disabled}
              aria-label={t('date.openRangeCalendar')}
              onClick={() => setActiveAnchor('start')}
              className={triggerBtnClass}
            >
              <CalendarIcon size={14} strokeWidth={1.75} aria-hidden="true" />
            </PopoverTrigger>
          </div>
        </div>

        <span
          aria-hidden="true"
          className="hidden h-9 items-center justify-center text-muted-foreground sm:inline-flex"
        >
          <ArrowRight size={14} strokeWidth={1.75} />
        </span>

        <div className="app-field min-w-0">
          <label htmlFor={endId} className="app-label">
            {t('date.endDate')}
          </label>
          <div ref={endShellRef} className={inputShellClass}>
            <input type="hidden" name="endDate" value={endDate} />
            <input
              id={endId}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="YYYY-MM-DD"
              required
              disabled={disabled}
              value={displayEnd}
              onChange={(event) => handleEndChange(event.currentTarget.value)}
              onBlur={commitEndDraft}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && endDraft !== null) {
                  event.preventDefault();
                  commitEndDraft();
                } else if (event.key === 'Escape') {
                  if (open || endDraft !== null) {
                    event.preventDefault();
                    event.stopPropagation();
                    event.nativeEvent.stopImmediatePropagation();
                    setEndDraft(null);
                    setOpen(false);
                  }
                }
              }}
              className={inputClass}
            />
            <button
              type="button"
              disabled={disabled}
              aria-label={t('date.expandRangeCalendar')}
              onPointerDown={() => {
                endTriggerWasOpenRef.current = open;
              }}
              onClick={() => {
                const wasOpen = endTriggerWasOpenRef.current ?? open;
                endTriggerWasOpenRef.current = null;
                if (!wasOpen) {
                  setActiveAnchor('end');
                }
                handleOpenChange(!wasOpen);
              }}
              className={triggerBtnClass}
            >
              <CalendarIcon size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <PopoverContent
        anchor={isDesktop ? containerRef : activeAnchor === 'end' ? endShellRef : startShellRef}
        align="start"
        className="w-auto max-w-[calc(100vw-24px)] p-3"
        aria-label={t('date.pickRange')}
        data-months={isDesktop ? '2' : '1'}
      >
        <Calendar
          {...calendarI18n}
          mode="range"
          numberOfMonths={isDesktop ? 2 : 1}
          showOutsideDays={!isDesktop}
          selected={selectedRange}
          month={month}
          onMonthChange={setMonth}
          onSelect={handleRangeSelect}
        />
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ws-border)] pt-2.5">
          <div className="flex flex-wrap items-center gap-1">
            {presets.map((preset) => {
              const active = pendingRange.startDate === preset.startDate && pendingRange.endDate === preset.endDate;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => handlePresetSelect(preset)}
                  className={cn(
                    'cursor-pointer rounded-[var(--ws-radius-sm)] px-2 py-1 text-xs font-medium transition-colors',
                    active
                      ? 'bg-[var(--ws-primary-soft)] text-[var(--ws-primary-hover)]'
                      : 'bg-[var(--ws-surface-subtle)] text-foreground hover:bg-muted',
                  )}
                >
                  {preset.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={handleClear}
              className="cursor-pointer rounded-[var(--ws-radius-sm)] px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {t('date.clear')}
            </button>
          </div>
          <button
            type="button"
            disabled={!pendingRange.startDate}
            onClick={handleApplyRange}
            className="cursor-pointer rounded-[var(--ws-radius-sm)] bg-[var(--ws-primary)] px-3 py-1 text-xs font-medium text-primary-foreground transition-colors hover:bg-[var(--ws-primary-hover)] disabled:pointer-events-none disabled:opacity-50"
          >
            {t('date.apply')}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
