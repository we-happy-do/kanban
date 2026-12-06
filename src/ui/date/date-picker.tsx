'use client';

import { Calendar as CalendarIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { formatIsoDate, parseIsoDateStrict, quickDatePresets } from './date-utils';

export type DatePickerProps = {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  onCommit?: (value: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
};

export function DatePicker({
  id,
  name,
  value,
  defaultValue = '',
  onChange,
  onCommit,
  ariaLabel,
  placeholder = 'YYYY-MM-DD',
  disabled = false,
  compact = false,
  className,
}: DatePickerProps) {
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(defaultValue);
  const [draftText, setDraftText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const committedValue = isControlled ? value : internalValue;
  const displayValue = draftText !== null ? draftText : committedValue;
  const selectedDate = useMemo(() => parseIsoDateStrict(committedValue) ?? undefined, [committedValue]);
  const [month, setMonth] = useState<Date>(() => selectedDate ?? new Date());

  const presets = useMemo(() => quickDatePresets(), []);

  function applyValue(next: string, commit: boolean) {
    setDraftText(null);
    if (!isControlled) {
      setInternalValue(next);
    }
    onChange?.(next);
    if (commit) {
      onCommit?.(next);
    }
  }

  function handleInputChange(raw: string) {
    setDraftText(raw);
    const trimmed = raw.trim();
    if (trimmed === '') {
      if (!isControlled) setInternalValue('');
      onChange?.('');
      return;
    }
    const parsed = parseIsoDateStrict(trimmed);
    if (parsed) {
      const normalized = formatIsoDate(parsed);
      if (!isControlled) setInternalValue(normalized);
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
      setMonth(selectedDate ?? new Date());
    }
    setOpen(nextOpen);
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <div
        className={cn(
          'relative inline-flex w-full items-center rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card transition-colors focus-within:border-[var(--ws-primary)] focus-within:ring-2 focus-within:ring-[var(--ws-primary)]/15',
          compact ? 'h-7 min-w-[7.75rem]' : 'h-[34px]',
          disabled && 'cursor-not-allowed opacity-60',
          className,
        )}
      >
        {name ? <input type="hidden" name={name} value={committedValue} /> : null}
        <input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          aria-label={ariaLabel}
          placeholder={placeholder}
          disabled={disabled}
          value={displayValue}
          onChange={(event) => handleInputChange(event.currentTarget.value)}
          onBlur={commitDraft}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              if (draftText !== null) {
                event.preventDefault();
                commitDraft();
              }
            } else if (event.key === 'Escape') {
              setDraftText(null);
              setOpen(false);
            }
          }}
          className={cn(
            'h-full w-full min-w-0 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70 tabular-nums',
            compact ? 'pl-2 pr-7 text-xs' : 'pl-2.5 pr-8 text-[13px]',
          )}
        />
        <PopoverTrigger
          type="button"
          disabled={disabled}
          aria-label="打开日历"
          className={cn(
            'absolute right-0.5 inline-flex cursor-pointer items-center justify-center rounded-[var(--ws-radius-sm)] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40',
            compact ? 'size-6' : 'size-7',
          )}
        >
          <CalendarIcon size={compact ? 13 : 14} strokeWidth={1.75} aria-hidden="true" />
        </PopoverTrigger>
      </div>

      <PopoverContent
        align="start"
        className="w-auto max-w-[calc(100vw-24px)] p-2.5"
        aria-label={ariaLabel ? `${ariaLabel}日历` : '日期选择'}
      >
        <Calendar
          mode="single"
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
          <button
            type="button"
            onClick={() => {
              applyValue('', true);
              setOpen(false);
            }}
            className="cursor-pointer rounded-[var(--ws-radius-sm)] px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            清除
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
