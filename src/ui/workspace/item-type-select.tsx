'use client';

import { ItemTypeIcon } from './item-icons';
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
  iconOnly?: boolean;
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
  iconOnly = false,
  className,
}: ItemTypeSelectProps) {
  const { t } = useLocale();
  const [activated, setActivated] = useState(false);
  const lazyTriggerRef = useRef<HTMLButtonElement>(null);
  const openedByKeyboardRef = useRef(false);
  const currentLabel = value ? getTypeLabelsT(t)[value] : (placeholder ?? t('shl.wk.selectType'));
  const triggerClassName = cn(
    iconOnly
      ? 'h-7 w-7 min-w-0 justify-center gap-0 px-0 text-xs'
      : compact
        ? 'h-7 w-full min-w-0 max-w-full px-1.5 text-xs'
        : 'h-9 w-full text-[13px]',
    className,
  );
  function renderMarker(item: ItemType) {
    return iconOnly ? (
      <ItemTypeIcon type={item} />
    ) : (
      <span
        className={cn('size-2 shrink-0 rounded-[2px]', itemTypeDotClass[item])}
        data-item-type={item}
        aria-hidden="true"
      />
    );
  }

  const triggerInner = value ? (
    iconOnly ? (
      <span className="inline-flex items-center justify-center">
        {renderMarker(value)}
        <span className="sr-only">{currentLabel}</span>
      </span>
    ) : (
      <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
        {renderMarker(value)}
        <span className="truncate">{currentLabel}</span>
      </span>
    )
  ) : iconOnly ? (
    <span className="inline-flex items-center justify-center text-muted-foreground">
      <span aria-hidden="true">—</span>
      <span className="sr-only">{currentLabel}</span>
    </span>
  ) : (
    <span className="truncate text-muted-foreground">{currentLabel}</span>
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
          title={iconOnly ? currentLabel : undefined}
          disabled={disabled}
          data-slot="select-trigger"
          data-icon-only={iconOnly ? 'true' : undefined}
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
          <span className={iconOnly ? 'inline-flex items-center justify-center' : 'truncate'}>{triggerInner}</span>
          {!iconOnly && (
            <span data-slot="select-caret" className="flex shrink-0 items-center text-muted-foreground">
              <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </span>
          )}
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
        <SelectTrigger
          id={id}
          aria-label={ariaLabel}
          title={iconOnly ? currentLabel : undefined}
          data-icon-only={iconOnly ? 'true' : undefined}
          hideCaret={iconOnly}
          className={triggerClassName}
        >
          {triggerInner}
        </SelectTrigger>
        <SelectContent className={iconOnly ? 'min-w-[7.5rem]' : undefined}>
          {itemTypeOrder.map((itemType) => (
            <SelectItem key={itemType} value={itemType}>
              <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                {renderMarker(itemType)}
                <span className="truncate">{getTypeLabelsT(t)[itemType]}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
