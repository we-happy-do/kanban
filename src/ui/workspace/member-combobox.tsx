'use client';

import { ChevronDown, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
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
}: {
  members: readonly ProjectMember[];
  value: Id | null;
  currentFormer?: { id: Id; displayName: string } | null;
  includeUnassigned?: boolean;
  query?: string;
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
      displayName: '未分配',
      label: '未分配',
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
      label: readonlyEntry.isFormer ? `${readonlyEntry.displayName}（已退出）` : readonlyEntry.displayName,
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
  includeUnassigned?: boolean;
  className?: string;
};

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
  includeUnassigned = true,
  className,
}: MemberComboboxProps) {
  const [query, setQuery] = useState('');

  const allOptions = useMemo(
    () => buildMemberComboboxOptions({ members, value, currentFormer, includeUnassigned }),
    [members, value, currentFormer, includeUnassigned],
  );

  const filteredOptions = useMemo(
    () => buildMemberComboboxOptions({ members, value, currentFormer, includeUnassigned, query }),
    [members, value, currentFormer, includeUnassigned, query],
  );

  const selected = useMemo(() => {
    if (value) return allOptions.find((o) => o.id === value) ?? null;
    if (!placeholder && includeUnassigned) return allOptions.find((o) => o.isUnassigned) ?? null;
    return null;
  }, [allOptions, value, placeholder, includeUnassigned]);

  const internalValue = value ? value : !placeholder && includeUnassigned ? UNASSIGNED_MEMBER_VALUE : null;

  return (
    <>
      {name && <input type="hidden" name={name} value={value ?? ''} />}
      <Combobox
        value={internalValue}
        inputValue={query}
        filter={null}
        disabled={disabled}
        onInputValueChange={(nextQuery) => setQuery(nextQuery)}
        onOpenChange={(open) => {
          if (!open) setQuery('');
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
          className={cn(
            compact ? 'h-7 min-w-[6rem] px-2 text-xs' : 'h-9 w-full text-[13px]',
            selected?.isFormer && 'text-muted-foreground',
            className,
          )}
        >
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
              {selected ? selected.label : (placeholder ?? '未分配')}
            </span>
          </span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        </ComboboxTrigger>
        <ComboboxContent className="min-w-[13rem] p-1.5">
          <div className="relative mb-1.5">
            <Search
              className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <ComboboxInput aria-label="搜索项目成员" placeholder="搜索项目成员..." className="h-7 pl-7 pr-2 text-xs" />
          </div>
          {filteredOptions.length === 0 ? (
            <div className="px-2.5 py-4 text-center text-xs text-muted-foreground">未找到匹配的成员</div>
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
