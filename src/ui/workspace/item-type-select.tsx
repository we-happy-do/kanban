'use client';

import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { ItemType } from '@/shared/contracts';
import { typeLabels } from '@/ui/table/config';

const itemTypeOrder: readonly ItemType[] = ['task', 'requirement', 'defect'];

const itemTypeDotClass: Record<ItemType, string> = {
  task: 'bg-blue-500',
  requirement: 'bg-violet-500',
  defect: 'bg-rose-500',
};

export type ItemTypeSelectProps = {
  value: ItemType | '';
  onValueChange: (value: ItemType) => void;
  ariaLabel: string;
  id?: string;
  name?: string;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
};

export function ItemTypeSelect({
  value,
  onValueChange,
  ariaLabel,
  id,
  name,
  placeholder,
  disabled = false,
  compact = false,
  className,
}: ItemTypeSelectProps) {
  return (
    <>
      {name && <input type="hidden" name={name} value={value} />}
      <Select
        value={value || null}
        disabled={disabled}
        onValueChange={(next) => {
          if (!next) return;
          onValueChange(next as ItemType);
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
                className={cn('size-2 shrink-0 rounded-[2px]', itemTypeDotClass[value])}
                data-item-type={value}
                aria-hidden="true"
              />
              <span className="truncate">{typeLabels[value]}</span>
            </span>
          ) : (
            <span className="truncate text-muted-foreground">{placeholder ?? '请选择类型'}</span>
          )}
        </SelectTrigger>
        <SelectContent>
          {itemTypeOrder.map((t) => (
            <SelectItem key={t} value={t}>
              <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                <span
                  className={cn('size-2 shrink-0 rounded-[2px]', itemTypeDotClass[t])}
                  data-item-type={t}
                  aria-hidden="true"
                />
                <span className="truncate">{typeLabels[t]}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
