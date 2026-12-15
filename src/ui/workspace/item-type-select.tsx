'use client';

import { itemTypeDotClass } from './status-colors';
import { ChevronDown } from 'lucide-react';
import { useRef, useState } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useLocale } from '@/ui/i18n/locale-context';
import type { ItemType } from '@/shared/contracts';
import { getTypeLabelsT } from '@/ui/table/config';

const itemTypeOrder: readonly ItemType[] = ['task', 'requirement', 'defect'];

export type ItemTypeSelectProps = {
  value: ItemType | '';
  onValueChange: (value: ItemType) => void;
  ariaLabel: string;
  id?: string;
  name?: string;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  lazy?: boolean;
  className?: string;
};

const LAZY_TRIGGER_BASE =
  'inline-flex h-8 w-full min-w-[7rem] cursor-pointer items-center justify-between gap-2 rounded-sm border border-input bg-card px-2.5 text-[13px] text-foreground transition-colors outline-none select-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:pointer-events-none disabled:opacity-50';

export function ItemTypeSelect({
  value,
  onValueChange,
  ariaLabel,
  id,
  name,
  placeholder,
  disabled = false,
  compact = false,
  lazy = false,
  className,
}: ItemTypeSelectProps) {
  const { t } = useLocale();
  const [activated, setActivated] = useState(false);
  const lazyTriggerRef = useRef<HTMLButtonElement>(null);
  const openedByKeyboardRef = useRef(false);
  const triggerClassName = cn(
    compact ? 'h-7 w-auto min-w-[4.5rem] max-w-full px-2 text-xs' : 'h-9 w-full text-[13px]',
    className,
  );
  const triggerInner = value ? (
    <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
      <span
        className={cn('size-2 shrink-0 rounded-[2px]', itemTypeDotClass[value])}
        data-item-type={value}
        aria-hidden="true"
      />
      <span className="truncate">{getTypeLabelsT(t)[value]}</span>
    </span>
  ) : (
    <span className="truncate text-muted-foreground">{placeholder ?? t('shl.wk.selectType')}</span>
  );

  if (lazy && !activated) {
    return (
      <>
        {name && <input type="hidden" name={name} value={value} />}
        <button
          ref={lazyTriggerRef}
          type="button"
          id={id}
          role="combobox"
          aria-controls=""
          aria-expanded={false}
          aria-haspopup="listbox"
          aria-label={ariaLabel}
          disabled={disabled}
          data-slot="select-trigger"
          className={cn(LAZY_TRIGGER_BASE, triggerClassName)}
          onClick={() => {
            if (!disabled) {
              openedByKeyboardRef.current = false;
              setActivated(true);
            }
          }}
          onKeyDown={(e) => {
            if (disabled) return;
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              openedByKeyboardRef.current = true;
              setActivated(true);
            }
          }}
        >
          <span className="truncate">{triggerInner}</span>
          <span className="flex shrink-0 items-center text-muted-foreground">
            <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </span>
        </button>
      </>
    );
  }

  return (
    <>
      {name && <input type="hidden" name={name} value={value} />}
      <Select
        defaultOpen={lazy}
        value={value || null}
        disabled={disabled}
        onOpenChange={(open, details) => {
          if (lazy && !open) {
            const shouldRestoreFocus =
              openedByKeyboardRef.current && details.reason !== 'outside-press' && details.reason !== 'focus-out';
            openedByKeyboardRef.current = false;
            setActivated(false);
            if (shouldRestoreFocus) {
              requestAnimationFrame(() => {
                const active = document.activeElement;
                if (!active || active === document.body || active === document.documentElement) {
                  lazyTriggerRef.current?.focus();
                }
              });
            }
          }
        }}
        onValueChange={(next) => {
          if (!next) return;
          onValueChange(next as ItemType);
        }}
      >
        <SelectTrigger id={id} aria-label={ariaLabel} className={triggerClassName}>
          {triggerInner}
        </SelectTrigger>
        <SelectContent>
          {itemTypeOrder.map((itemType) => (
            <SelectItem key={itemType} value={itemType}>
              <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                <span
                  className={cn('size-2 shrink-0 rounded-[2px]', itemTypeDotClass[itemType])}
                  data-item-type={itemType}
                  aria-hidden="true"
                />
                <span className="truncate">{getTypeLabelsT(t)[itemType]}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
