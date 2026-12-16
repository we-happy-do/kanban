'use client';

import { Calendar as CalendarIcon, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { useLocale } from '@/ui/i18n/locale-context';
import { useCalendarI18n } from './use-calendar-i18n';
import { formatIsoDate, parseIsoDateStrict, quickDatePresets } from './date-utils';
import { SchedulePopoverBody, type ScheduleDates, type ScheduleField } from './schedule-popover-body';

export type DatePickerScheduleConfig = {
  field: ScheduleField;
  startDate: string;
  dueDate: string;
  requireStartDate: boolean;
  requireDueDate: boolean;
  onCommitSchedule: (patch: { startDate?: string | null; dueDate?: string | null }) => void;
};

export type DatePickerProps = {
  id?: string;
  name?: string;
  form?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  onCommit?: (value: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  compact?: boolean;
  className?: string;
  schedule?: DatePickerScheduleConfig;
};

export function DatePicker({
  id,
  name,
  form,
  value,
  defaultValue = '',
  onChange,
  onCommit,
  ariaLabel,
  placeholder = 'YYYY-MM-DD',
  disabled = false,
  required = false,
  compact = false,
  className,
  schedule,
}: DatePickerProps) {
  const { t } = useLocale();
  const calendarI18n = useCalendarI18n();
  const shellRef = useRef<HTMLDivElement>(null);
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(defaultValue);
  const [draftText, setDraftText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [scheduleActive, setScheduleActive] = useState<ScheduleField>(schedule?.field ?? 'startDate');
  const [stagedSchedule, setStagedSchedule] = useState<ScheduleDates | null>(null);
  const [hoverDay, setHoverDay] = useState<Date | null>(null);
  const [wasDisabled, setWasDisabled] = useState(disabled);
  if (wasDisabled !== disabled) {
    setWasDisabled(disabled);
    // 保存中禁用会卸载弹层、外部点击无从关闭；无暂存时直接收起，避免保存完成后弹层自行重现
    if (disabled && open && !stagedSchedule) setOpen(false);
  }

  const committedValue = isControlled ? value : internalValue;
  const scheduleDates: ScheduleDates | null = schedule
    ? (stagedSchedule ?? { startDate: schedule.startDate, dueDate: schedule.dueDate })
    : null;
  const displayedCommitted = schedule && scheduleDates ? scheduleDates[schedule.field] : committedValue;
  const displayValue = draftText !== null ? draftText : displayedCommitted;
  const selectedDate = useMemo(() => parseIsoDateStrict(committedValue) ?? undefined, [committedValue]);
  const [month, setMonth] = useState<Date>(() => selectedDate ?? new Date());

  const presets = useMemo(() => (open && !schedule ? quickDatePresets(undefined, t) : []), [open, schedule, t]);

  function commitScheduleDiff(next: ScheduleDates) {
    if (!schedule) return;
    const patch: { startDate?: string | null; dueDate?: string | null } = {};
    if (next.startDate !== schedule.startDate) patch.startDate = next.startDate || null;
    if (next.dueDate !== schedule.dueDate) patch.dueDate = next.dueDate || null;
    if (Object.keys(patch).length > 0) {
      schedule.onCommitSchedule(patch);
    }
  }

  function openScheduleAt(field: ScheduleField) {
    if (!schedule || disabled) return;
    const current = stagedSchedule ?? { startDate: schedule.startDate, dueDate: schedule.dueDate };
    setScheduleActive(field);
    setHoverDay(null);
    setMonth(
      parseIsoDateStrict(current[field]) ??
        parseIsoDateStrict(current.startDate) ??
        parseIsoDateStrict(current.dueDate) ??
        new Date(),
    );
    setOpen(true);
  }

  function applyValue(next: string, commit: boolean) {
    setDraftText(null);
    if (!isControlled) {
      setInternalValue(next);
    }
    onChange?.(next);
    if (commit) {
      if (schedule && stagedSchedule) {
        const merged: ScheduleDates = { ...stagedSchedule, [schedule.field]: next };
        const otherField: ScheduleField = schedule.field === 'startDate' ? 'dueDate' : 'startDate';
        setStagedSchedule(null);
        setHoverDay(null);
        if ((next !== '' || !required) && merged[otherField] !== schedule[otherField]) {
          commitScheduleDiff(merged);
          return;
        }
      }
      onCommit?.(next);
    }
  }

  function handleInputChange(raw: string) {
    setDraftText(raw);
    const trimmed = raw.trim();
    if (trimmed === '') {
      return;
    }
    const parsed = parseIsoDateStrict(trimmed);
    if (parsed) {
      const normalized = formatIsoDate(parsed);
      if (!isControlled) setInternalValue(normalized);
      if (schedule) {
        setStagedSchedule((prev) => (prev ? { ...prev, [schedule.field]: normalized } : prev));
      }
      onChange?.(normalized);
      setMonth(parsed);
    }
  }

  function commitDraft() {
    if (draftText === null) return;
    const trimmed = draftText.trim();
    if (trimmed === '') {
      applyValue('', true);
      return;
    }
    const parsed = parseIsoDateStrict(trimmed);
    if (parsed) {
      const normalized = formatIsoDate(parsed);
      setMonth(parsed);
      applyValue(normalized, true);
      return;
    }
    // Roll back invalid input to the last valid committed value
    setDraftText(null);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (disabled && nextOpen) return;
    if (nextOpen) {
      if (schedule) {
        openScheduleAt(schedule.field);
        return;
      }
      setMonth(selectedDate ?? new Date());
    } else if (schedule) {
      if (stagedSchedule) {
        commitScheduleDiff(stagedSchedule);
        setStagedSchedule(null);
      }
      setHoverDay(null);
    }
    setOpen(nextOpen);
  }

  const showInlineClear = Boolean(schedule && displayedCommitted && !required && !disabled);

  return (
    <Popover open={open && !disabled} onOpenChange={handleOpenChange}>
      <div
        ref={shellRef}
        className={cn(
          'relative inline-flex items-center rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card transition-colors focus-within:border-[var(--ws-primary)] focus-within:ring-2 focus-within:ring-focus-tint has-[>input:disabled]:cursor-not-allowed has-[>input:disabled]:bg-[var(--ws-surface-subtle)] has-[>input:disabled]:opacity-70',
          compact ? 'h-7 w-full min-w-0 max-w-full' : 'h-9 w-full',
          open && !disabled && 'border-[var(--ws-primary)] ring-2 ring-focus-tint',
          disabled && 'cursor-not-allowed bg-[var(--ws-surface-subtle)] opacity-70',
          className,
        )}
      >
        {name ? <input type="hidden" name={name} form={form} value={committedValue} /> : null}
        <input
          id={id}
          form={form}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          aria-label={ariaLabel}
          placeholder={placeholder}
          disabled={disabled}
          required={required}
          value={displayValue}
          onClick={() => {
            if (schedule && !open) openScheduleAt(schedule.field);
          }}
          onChange={(event) => handleInputChange(event.currentTarget.value)}
          onBlur={commitDraft}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              if (draftText !== null) {
                event.preventDefault();
                commitDraft();
              } else if (open) {
                event.preventDefault();
                handleOpenChange(false);
              }
            } else if (event.key === 'Escape') {
              if (open || draftText !== null || stagedSchedule !== null) {
                event.preventDefault();
                event.stopPropagation();
                event.nativeEvent.stopImmediatePropagation();
                setDraftText(null);
                setStagedSchedule(null);
                setHoverDay(null);
                setOpen(false);
              }
            }
          }}
          className={cn(
            'h-full w-full min-w-0 bg-transparent text-foreground outline-none placeholder:text-muted-foreground focus-visible:shadow-none tabular-nums',
            compact ? (showInlineClear ? 'pl-1.5 pr-11 text-xs' : 'pl-1.5 pr-7 text-xs') : 'pl-2.5 pr-8 text-[13px]',
          )}
        />
        {showInlineClear && schedule && (
          <button
            type="button"
            data-slot="date-clear"
            disabled={disabled}
            aria-label={schedule.field === 'startDate' ? t('date.clearStart') : t('date.clearDue')}
            onClick={() => {
              setDraftText(null);
              if (open && scheduleDates) {
                const next = { ...scheduleDates, [schedule.field]: '' };
                if (!next.startDate && !next.dueDate) {
                  commitScheduleDiff(next);
                  setStagedSchedule(null);
                  setHoverDay(null);
                  setOpen(false);
                } else {
                  setStagedSchedule(next);
                  setScheduleActive(schedule.field);
                }
              } else {
                applyValue('', true);
              }
            }}
            className="absolute right-6 inline-flex size-5 cursor-pointer items-center justify-center rounded-[var(--ws-radius-sm)] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-primary)] focus-visible:shadow-none"
          >
            <X size={12} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
        <PopoverTrigger
          type="button"
          data-slot="date-calendar"
          disabled={disabled}
          aria-label={t('date.openCalendar')}
          className={cn(
            'absolute right-0.5 inline-flex cursor-pointer items-center justify-center rounded-[var(--ws-radius-sm)] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-primary)] focus-visible:shadow-none disabled:pointer-events-none disabled:opacity-40',
            compact ? 'size-6' : 'size-7',
          )}
        >
          <CalendarIcon size={compact ? 13 : 14} strokeWidth={1.75} aria-hidden="true" />
        </PopoverTrigger>
      </div>

      {open && !disabled && (
        <PopoverContent
          anchor={shellRef}
          align="start"
          initialFocus={false}
          finalFocus={(closeType) => closeType === 'keyboard'}
          className="w-auto max-w-[calc(100vw-24px)] p-2.5"
          aria-label={
            schedule
              ? t('date.scheduleCalendar')
              : ariaLabel
                ? t('date.calendarOf', { label: ariaLabel })
                : t('date.pickDate')
          }
        >
          {schedule && scheduleDates ? (
            <SchedulePopoverBody
              dates={scheduleDates}
              active={scheduleActive}
              month={month}
              hover={hoverDay}
              requireStartDate={schedule.requireStartDate}
              requireDueDate={schedule.requireDueDate}
              onActiveChange={openScheduleAt}
              onMonthChange={setMonth}
              onHoverChange={setHoverDay}
              onSelectDay={(isoDate, day) => {
                const next: ScheduleDates = { ...scheduleDates, [scheduleActive]: isoDate };
                setHoverDay(null);
                setMonth(day);
                if (scheduleActive === 'startDate' && !next.dueDate) {
                  setStagedSchedule(next);
                  setScheduleActive('dueDate');
                  return;
                }
                commitScheduleDiff(next);
                setStagedSchedule(null);
                setOpen(false);
              }}
              onClearAll={() => {
                commitScheduleDiff({ startDate: '', dueDate: '' });
                setStagedSchedule(null);
                setHoverDay(null);
                setOpen(false);
              }}
            />
          ) : (
            <>
              <Calendar
                {...calendarI18n}
                mode="single"
                required
                selected={selectedDate}
                month={month}
                onMonthChange={setMonth}
                onSelect={(date) => {
                  if (!date) return;
                  applyValue(formatIsoDate(date), true);
                  setOpen(false);
                }}
              />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--ws-border)] pt-2">
                <div className="flex flex-wrap items-center gap-1">
                  {presets.map((preset) => {
                    const active = committedValue === preset.value;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          const parsed = parseIsoDateStrict(preset.value);
                          if (parsed) setMonth(parsed);
                          applyValue(preset.value, true);
                          setOpen(false);
                        }}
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
                </div>
                {!required && (
                  <button
                    type="button"
                    onClick={() => {
                      applyValue('', true);
                      setOpen(false);
                    }}
                    className="cursor-pointer rounded-[var(--ws-radius-sm)] px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {t('date.clear')}
                  </button>
                )}
              </div>
            </>
          )}
        </PopoverContent>
      )}
    </Popover>
  );
}
