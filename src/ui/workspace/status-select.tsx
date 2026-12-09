'use client';

import { useMemo } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { Id, StatusCategory, StatusColor } from '@/shared/contracts';
import type { Status } from '@/shared/work-item-types';
import { resolveStatusColor } from './status-colors';

const EMPTY_VALUE = '__empty__';

export type StatusSelectOption = {
  value: string;
  label: string;
  category?: StatusCategory;
  color?: StatusColor;
  disabled: boolean;
  isDisabledCurrent: boolean;
};

export function buildStatusSelectOptions(
  statuses: readonly Status[],
  value: Id | '',
  allowEmpty?: { label: string },
): StatusSelectOption[] {
  const options: StatusSelectOption[] = [];
  if (allowEmpty) {
    options.push({
      value: '',
      label: allowEmpty.label,
      disabled: false,
      isDisabledCurrent: false,
    });
  }

  for (const status of statuses) {
    if (status.enabled) {
      options.push({
        value: status.id,
        label: status.name,
        category: status.category,
        color: resolveStatusColor(status.color, status.category),
        disabled: false,
        isDisabledCurrent: false,
      });
    } else if (value && status.id === value) {
      options.push({
        value: status.id,
        label: `${status.name}（已停用）`,
        category: status.category,
        color: resolveStatusColor(status.color, status.category),
        disabled: true,
        isDisabledCurrent: true,
      });
    }
  }

  return options;
}

export type StatusSelectProps = {
  statuses: readonly Status[];
  value: Id | '';
  onValueChange: (value: Id) => void;
  ariaLabel: string;
  id?: string;
  name?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  compact?: boolean;
  allowEmpty?: { label: string };
  className?: string;
};

export function StatusSelect({
  statuses,
  value,
  onValueChange,
  ariaLabel,
  id,
  name,
  placeholder,
  disabled = false,
  required = false,
  compact = false,
  allowEmpty,
  className,
}: StatusSelectProps) {
  const options = useMemo(() => buildStatusSelectOptions(statuses, value, allowEmpty), [statuses, value, allowEmpty]);
  const selected = useMemo(() => options.find((o) => o.value === value), [options, value]);

  const internalValue = value ? value : allowEmpty ? EMPTY_VALUE : null;

  return (
    <>
      {name && <input type="hidden" name={name} value={value} />}
      <Select
        value={internalValue}
        disabled={disabled}
        required={required}
        onValueChange={(next) => {
          if (next === null) return;
          const resolved = next === EMPTY_VALUE ? '' : next;
          onValueChange(resolved);
        }}
      >
        <SelectTrigger
          id={id}
          aria-label={ariaLabel}
          data-status-category={selected?.category}
          data-status-color={selected?.color}
          className={cn(
            compact ? 'h-7 w-auto min-w-[5.5rem] px-2 text-xs' : 'h-9 w-full text-[13px]',
            selected?.isDisabledCurrent && 'text-muted-foreground',
            className,
          )}
        >
          {selected ? (
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
              {selected.color && (
                <span className="ws-status-dot shrink-0" data-status-color={selected.color} aria-hidden="true" />
              )}
              <span className="truncate">{selected.label}</span>
            </span>
          ) : (
            <span className="truncate text-muted-foreground">{placeholder ?? '请选择状态'}</span>
          )}
        </SelectTrigger>
        <SelectContent>
          {options.map((opt) => (
            <SelectItem key={opt.value || EMPTY_VALUE} value={opt.value || EMPTY_VALUE} disabled={opt.disabled}>
              <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                {opt.color && (
                  <span className="ws-status-dot shrink-0" data-status-color={opt.color} aria-hidden="true" />
                )}
                <span className="truncate">{opt.label}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
