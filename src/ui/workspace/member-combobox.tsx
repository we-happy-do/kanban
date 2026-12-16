'use client';

import { ChevronDown, Search } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from '@/components/ui/combobox';
import { cn } from '@/lib/utils';
import type { Id } from '@/shared/contracts';
import { translate, type MessageKey } from '@/shared/i18n';
import { useLocale } from '@/ui/i18n/locale-context';
import type { ProjectMember } from '@/server/projects/access';

export const UNASSIGNED_MEMBER_VALUE = '__unassigned__';

export type MemberOption = {
  value: string;
  id: Id | null;
  displayName: string;
  label: string;
  initial: string | null;
  isUnassigned: boolean;
  isFormer: boolean;
  disabled: boolean;
};

export function getMemberInitial(displayName: string): string {
  const trimmed = displayName.trim();
  if (!trimmed) return '?';
  const [first] = Array.from(trimmed);
  return first ? first.toUpperCase() : '?';
}

export function buildMemberComboboxOptions({
  members,
  value,
  currentFormer,
  includeUnassigned = true,
  query = '',
  t = (key) => translate('zh-CN', key),
}: {
  members: readonly ProjectMember[];
  value: Id | null;
  currentFormer?: { id: Id; displayName: string } | null;
  includeUnassigned?: boolean;
  query?: string;
  t?: (key: MessageKey) => string;
}): MemberOption[] {
  const activeMembers = members.filter((m) => m.active && m.assignable);
  const activeIds = new Set(activeMembers.map((m) => m.id));

  let readonlyEntry: { id: Id; displayName: string; isFormer: boolean } | null = null;
  if (currentFormer && !activeIds.has(currentFormer.id) && (!value || value === currentFormer.id)) {
    readonlyEntry = { ...currentFormer, isFormer: true };
  } else if (value && !activeIds.has(value)) {
    const fallback = members.find((m) => m.id === value);
    if (fallback) {
      readonlyEntry = { id: fallback.id, displayName: fallback.displayName, isFormer: !fallback.active };
    }
  }

  const options: MemberOption[] = [];
  if (includeUnassigned) {
    options.push({
      value: UNASSIGNED_MEMBER_VALUE,
      id: null,
      displayName: t('shl.wk.unassigned'),
      label: t('shl.wk.unassigned'),
      initial: null,
      isUnassigned: true,
      isFormer: false,
      disabled: false,
    });
  }

  if (readonlyEntry) {
    options.push({
      value: readonlyEntry.id,
      id: readonlyEntry.id,
      displayName: readonlyEntry.displayName,
      label: readonlyEntry.isFormer
        ? `${readonlyEntry.displayName}${t('shl.wk.formerSuffix')}`
        : readonlyEntry.displayName,
      initial: getMemberInitial(readonlyEntry.displayName),
      isUnassigned: false,
      isFormer: readonlyEntry.isFormer,
      disabled: true,
    });
  }

  for (const member of activeMembers) {
    options.push({
      value: member.id,
      id: member.id,
      displayName: member.displayName,
      label: member.displayName,
      initial: getMemberInitial(member.displayName),
      isUnassigned: false,
      isFormer: false,
      disabled: false,
    });
  }

  const normalized = query.trim().toLowerCase();
  if (!normalized) return options;

  return options.filter(
    (opt) => opt.label.toLowerCase().includes(normalized) || opt.displayName.toLowerCase().includes(normalized),
  );
}

export type MemberComboboxProps = {
  members: readonly ProjectMember[];
  value: Id | null;
  currentFormer?: { id: Id; displayName: string } | null;
  onValueChange: (value: Id | null) => void;
  ariaLabel: string;
  id?: string;
  name?: string;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  lazy?: boolean;
  includeUnassigned?: boolean;
  className?: string;
};

const LAZY_COMBOBOX_TRIGGER_BASE =
  'inline-flex h-8 w-full min-w-[7rem] cursor-pointer items-center justify-between gap-2 rounded-sm border border-input bg-card px-2.5 text-[13px] text-foreground transition-colors outline-none select-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:pointer-events-none disabled:opacity-50';

export function MemberCombobox({
  members,
  value,
  currentFormer,
  onValueChange,
  ariaLabel,
  id,
  name,
  placeholder,
  disabled = false,
  compact = false,
  lazy = false,
  includeUnassigned = true,
  className,
}: MemberComboboxProps) {
  const { t } = useLocale();
  const [activated, setActivated] = useState(false);
  const [query, setQuery] = useState('');
  const lazyTriggerRef = useRef<HTMLButtonElement>(null);
  const openedByKeyboardRef = useRef(false);
  const useLazyButton = lazy && !activated;

  const allOptions = useMemo(
    () => (useLazyButton ? [] : buildMemberComboboxOptions({ members, value, currentFormer, includeUnassigned, t })),
    [useLazyButton, members, value, currentFormer, includeUnassigned, t],
  );

  const filteredOptions = useMemo(
    () =>
      useLazyButton ? [] : buildMemberComboboxOptions({ members, value, currentFormer, includeUnassigned, query, t }),
    [useLazyButton, members, value, currentFormer, includeUnassigned, query, t],
  );

  const selected = useMemo(() => {
    if (!useLazyButton) {
      if (value) return allOptions.find((o) => o.id === value) ?? null;
      if (!placeholder && includeUnassigned) return allOptions.find((o) => o.isUnassigned) ?? null;
      return null;
    }
    if (value) {
      if (currentFormer && currentFormer.id === value) {
        return {
          value,
          id: value,
          displayName: currentFormer.displayName,
          label: `${currentFormer.displayName}${t('shl.wk.formerSuffix')}`,
          initial: getMemberInitial(currentFormer.displayName),
          isUnassigned: false,
          isFormer: true,
          disabled: true,
        };
      }
      const m = members.find((item) => item.id === value);
      if (m) {
        return {
          value: m.id,
          id: m.id,
          displayName: m.displayName,
          label: m.active ? m.displayName : `${m.displayName}${t('shl.wk.formerSuffix')}`,
          initial: getMemberInitial(m.displayName),
          isUnassigned: false,
          isFormer: !m.active,
          disabled: !m.active || !m.assignable,
        };
      }
      return null;
    }
    if (!placeholder && includeUnassigned) {
      return {
        value: UNASSIGNED_MEMBER_VALUE,
        id: null,
        displayName: t('shl.wk.unassigned'),
        label: t('shl.wk.unassigned'),
        initial: null,
        isUnassigned: true,
        isFormer: false,
        disabled: false,
      };
    }
    return null;
  }, [useLazyButton, allOptions, members, currentFormer, value, placeholder, includeUnassigned, t]);

  const triggerClassName = cn(
    compact ? 'h-7 w-full min-w-0 max-w-full px-1.5 text-xs' : 'h-9 w-full text-[13px]',
    selected?.isFormer && 'text-muted-foreground',
    className,
  );

  const compactUnassigned = compact && Boolean(selected?.isUnassigned);
  const triggerTitle = compact ? (selected ? selected.label : (placeholder ?? t('shl.wk.unassigned'))) : undefined;

  const triggerInner =
    compactUnassigned && selected ? (
      <span className="inline-flex min-w-0 items-center truncate">
        <span aria-hidden="true" className="text-muted-foreground">
          —
        </span>
        <span className="sr-only">{selected.label}</span>
      </span>
    ) : (
      <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
        {selected?.initial && (
          <span
            className={cn(
              'inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold',
              selected.isFormer ? 'bg-muted text-muted-foreground' : 'bg-secondary text-foreground',
            )}
            aria-hidden="true"
          >
            {selected.initial}
          </span>
        )}
        <span className={cn('truncate', !selected && 'text-muted-foreground')}>
          {selected ? selected.label : (placeholder ?? t('shl.wk.unassigned'))}
        </span>
      </span>
    );

  if (useLazyButton) {
    return (
      <>
        {name && <input type="hidden" name={name} value={value ?? ''} />}
        <button
          ref={lazyTriggerRef}
          type="button"
          id={id}
          role="combobox"
          aria-controls=""
          aria-expanded={false}
          aria-haspopup="listbox"
          aria-label={ariaLabel}
          title={triggerTitle}
          disabled={disabled}
          data-slot="combobox-trigger"
          className={cn(LAZY_COMBOBOX_TRIGGER_BASE, triggerClassName)}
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
          {triggerInner}
          <span data-slot="select-caret" className="flex shrink-0 items-center text-muted-foreground">
            <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </span>
        </button>
      </>
    );
  }

  const internalValue = value ? value : !placeholder && includeUnassigned ? UNASSIGNED_MEMBER_VALUE : null;

  return (
    <>
      {name && <input type="hidden" name={name} value={value ?? ''} />}
      <Combobox
        defaultOpen={lazy}
        value={internalValue}
        inputValue={query}
        filter={null}
        disabled={disabled}
        onInputValueChange={(nextQuery) => setQuery(nextQuery)}
        onOpenChange={(open, details) => {
          if (!open) {
            setQuery('');
            if (lazy) {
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
          }
        }}
        onValueChange={(next) => {
          if (next === null) return;
          if (next === UNASSIGNED_MEMBER_VALUE) {
            onValueChange(null);
            return;
          }
          const matched = allOptions.find((o) => o.value === next);
          if (matched?.disabled) return;
          onValueChange(next);
        }}
      >
        <ComboboxTrigger
          id={id}
          role="combobox"
          aria-label={ariaLabel}
          title={triggerTitle}
          className={triggerClassName}
        >
          {triggerInner}
          <span data-slot="select-caret" className="flex shrink-0 items-center text-muted-foreground">
            <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </span>
        </ComboboxTrigger>
        <ComboboxContent className="min-w-[13rem] p-1.5">
          <div className="relative mb-1.5">
            <Search
              className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <ComboboxInput
              aria-label={t('shl.wk.searchMembers')}
              placeholder={t('shl.wk.searchMembersPlaceholder')}
              className="h-7 pl-7 pr-2 text-xs"
            />
          </div>
          {filteredOptions.length === 0 ? (
            <div className="px-2.5 py-4 text-center text-xs text-muted-foreground">{t('shl.wk.noMemberMatch')}</div>
          ) : (
            <ComboboxList>
              {filteredOptions.map((opt) => (
                <ComboboxItem key={opt.value} value={opt.value} disabled={opt.disabled}>
                  <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                    {opt.initial && (
                      <span
                        className={cn(
                          'inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold',
                          opt.isFormer ? 'bg-muted text-muted-foreground' : 'bg-secondary text-foreground',
                        )}
                        aria-hidden="true"
                      >
                        {opt.initial}
                      </span>
                    )}
                    <span className="truncate">{opt.label}</span>
                  </span>
                </ComboboxItem>
              ))}
            </ComboboxList>
          )}
        </ComboboxContent>
      </Combobox>
    </>
  );
}
