'use client';

import { ChevronDown } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { Id, StatusCategory, StatusColor } from '@/shared/contracts';
import { translate, type MessageKey } from '@/shared/i18n';
import type { Status } from '@/shared/work-item-types';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';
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
  t: (key: MessageKey) => string = (key) => translate('zh-CN', key),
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
        label: statusLabel(status.name, t),
        category: status.category,
        color: resolveStatusColor(status.color, status.category),
        disabled: false,
        isDisabledCurrent: false,
      });
    } else if (value && status.id === value) {
      options.push({
        value: status.id,
        label: `${statusLabel(status.name, t)}${t('shl.wk.disabledSuffix')}`,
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
  lazy?: boolean;
  allowEmpty?: { label: string };
  className?: string;
};

const LAZY_TRIGGER_BASE =
  'inline-flex h-8 w-full min-w-[7rem] cursor-pointer items-center justify-between gap-2 rounded-sm border border-input bg-card px-2.5 text-[13px] text-foreground transition-colors outline-none select-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:pointer-events-none disabled:opacity-50';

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
  lazy = false,
  allowEmpty,
  className,
}: StatusSelectProps) {
  const { t } = useLocale();
  const [activated, setActivated] = useState(false);
  const lazyTriggerRef = useRef<HTMLButtonElement>(null);
  const openedByKeyboardRef = useRef(false);
  const useLazyButton = lazy && !activated;

  const options = useMemo(
    () => (useLazyButton ? [] : buildStatusSelectOptions(statuses, value, allowEmpty, t)),
    [useLazyButton, statuses, value, allowEmpty, t],
  );
  const selected = useMemo(() => {
    if (!useLazyButton) return options.find((o) => o.value === value);
    if (!value) {
      return allowEmpty ? { value: '', label: allowEmpty.label, disabled: false, isDisabledCurrent: false } : undefined;
    }
    const status = statuses.find((s) => s.id === value);
    if (!status) return undefined;
    return {
      value: status.id,
      label: status.enabled
        ? statusLabel(status.name, t)
        : `${statusLabel(status.name, t)}${t('shl.wk.disabledSuffix')}`,
      category: status.category,
      color: resolveStatusColor(status.color, status.category),
      disabled: !status.enabled,
      isDisabledCurrent: !status.enabled,
    };
  }, [useLazyButton, options, statuses, value, allowEmpty, t]);

  const triggerClassName = cn(
    compact ? 'h-7 w-full min-w-0 max-w-full px-1.5 text-xs' : 'h-9 w-full text-[13px]',
    selected?.isDisabledCurrent && 'text-muted-foreground',
    className,
  );

  const triggerInner = selected ? (
    <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
      {selected.color && (
        <span className="ws-status-dot shrink-0" data-status-color={selected.color} aria-hidden="true" />
      )}
      <span className="truncate">{selected.label}</span>
    </span>
  ) : (
    <span className="truncate text-muted-foreground">{placeholder ?? t('shl.wk.selectStatus')}</span>
  );

  if (useLazyButton) {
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
          data-status-category={selected?.category}
          data-status-color={selected?.color}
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
          <span data-slot="select-caret" className="flex shrink-0 items-center text-muted-foreground">
            <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </span>
        </button>
      </>
    );
  }

  const internalValue = value ? value : allowEmpty ? EMPTY_VALUE : null;

  return (
    <>
      {name && <input type="hidden" name={name} value={value} />}
      <Select
        defaultOpen={lazy}
        value={internalValue}
        disabled={disabled}
        required={required}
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
          className={triggerClassName}
        >
          {triggerInner}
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
