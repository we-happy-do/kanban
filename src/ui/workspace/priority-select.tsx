'use client';

import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { Priority } from '@/shared/contracts';
import { priorityLabels } from '@/ui/table/config';

const priorityOrder: readonly Priority[] = ['low', 'normal', 'high', 'urgent'];

const priorityDotClass: Record<Priority, string> = {
  low: 'bg-slate-400',
  normal: 'bg-sky-500',
  high: 'bg-orange-500',
  urgent: 'bg-rose-600',
};

export type PrioritySelectProps = {
  value: Priority | '';
  onValueChange: (value: Priority) => void;
  ariaLabel: string;
  id?: string;
  name?: string;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
};

export function PrioritySelect({
  value,
  onValueChange,
  ariaLabel,
  id,
  name,
  placeholder,
  disabled = false,
  compact = false,
  className,
}: PrioritySelectProps) {
  return (
    <>
      {name && <input type="hidden" name={name} value={value} />}
      <Select
        value={value || null}
        disabled={disabled}
        onValueChange={(next) => {
          if (!next) return;
          onValueChange(next as Priority);
        }}
      >
        <SelectTrigger
          id={id}
          aria-label={ariaLabel}
          className={cn(compact ? 'h-7 w-auto min-w-[4.5rem] px-2 text-xs' : 'h-9 w-full text-[13px]', className)}
        >
          {value ? (
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
              <span
                className={cn('size-2 shrink-0 rounded-full', priorityDotClass[value])}
                data-priority={value}
                aria-hidden="true"
              />
              <span className="truncate">{priorityLabels[value]}</span>
            </span>
          ) : (
            <span className="truncate text-muted-foreground">{placeholder ?? '请选择优先级'}</span>
          )}
        </SelectTrigger>
        <SelectContent>
          {priorityOrder.map((p) => (
            <SelectItem key={p} value={p}>
              <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                <span
                  className={cn('size-2 shrink-0 rounded-full', priorityDotClass[p])}
                  data-priority={p}
                  aria-hidden="true"
                />
                <span className="truncate">{priorityLabels[p]}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
