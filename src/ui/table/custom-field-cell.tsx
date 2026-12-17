'use client';

import { ChevronDown } from 'lucide-react';
import { useRef, useState } from 'react';
import type { useLocale } from '../i18n/locale-context';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { Id } from '@/shared/contracts';
import type { TableRow } from '@/server/views/queries';
import { formatCustomFieldDisplay } from '@/shared/view-config';
import type { CustomFieldDef, CustomFieldValue } from '@/shared/work-item-types';
import { CustomFieldDot, CustomFieldTag } from '../workspace/custom-field-tag';
import { commitInlineCustomNumberValue } from '../workspace/required-field-helpers';
import { formatCustomFieldOptionLabel, MultiSelectCell, splitVisibleMultiSelectOptions } from './multi-select-cell';

const LAZY_SINGLE_TRIGGER_BASE =
  'inline-flex h-7 w-full min-w-0 max-w-full cursor-pointer items-center justify-between gap-2 rounded-sm border border-input bg-card px-1.5 text-xs text-foreground transition-colors outline-none select-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:pointer-events-none disabled:opacity-50';

type Props = {
  t?: ReturnType<typeof useLocale>['t'];
  def: CustomFieldDef;
  row: TableRow;
  short: string;
  locked: boolean;
  pending: boolean;
  onCommitPatch: (
    patch: { customFields: Record<Id, CustomFieldValue | null> },
    callbacks?: { reset?: () => void; onSuccess?: () => void; onError?: (message: string) => void },
  ) => void;
  onError: (text: string) => void;
};

function renderMultiSelectChips(def: CustomFieldDef, rawValue: CustomFieldValue | undefined, t: Props['t']) {
  const selectedIds = Array.isArray(rawValue) ? rawValue : [];
  const chips = selectedIds
    .map((id) => def.options.find((opt) => opt.id === id))
    .filter((opt): opt is NonNullable<typeof opt> => Boolean(opt));
  if (chips.length === 0) return <span className="work-cf-readonly">—</span>;
  const { visible, hidden } = splitVisibleMultiSelectOptions(chips);
  const allLabels = chips.map((opt) => formatCustomFieldOptionLabel(opt, t));
  const hiddenLabels = hidden.map((opt) => formatCustomFieldOptionLabel(opt, t));
  return (
    <div className="work-cf-chips" title={allLabels.join('、')}>
      {visible.map((opt) => (
        <CustomFieldTag key={opt.id} label={formatCustomFieldOptionLabel(opt, t)} color={opt.color} />
      ))}
      {hidden.length > 0 && (
        <span
          data-slot="multiselect-overflow"
          className="inline-flex shrink-0 items-center rounded-full border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium leading-[1.35] text-[var(--ws-text-secondary)]"
        >
          +{hidden.length}
        </span>
      )}
      {hiddenLabels.length > 0 && <span className="sr-only">{hiddenLabels.join('、')}</span>}
    </div>
  );
}

function LazyCustomSingleSelect({
  def,
  short,
  currentValue,
  pending,
  t,
  onCommitPatch,
}: {
  def: CustomFieldDef;
  short: string;
  currentValue: string;
  pending: boolean;
  t: Props['t'];
  onCommitPatch: Props['onCommitPatch'];
}) {
  const [activated, setActivated] = useState(false);
  const lazyTriggerRef = useRef<HTMLButtonElement>(null);
  const openedByKeyboardRef = useRef(false);
  const visibleOptions = def.options.filter((opt) => opt.enabled || opt.id === currentValue);
  const currentOption = visibleOptions.find((opt) => opt.id === currentValue);
  const triggerInner = currentOption ? (
    <CustomFieldTag
      label={formatCustomFieldOptionLabel(currentOption, t)}
      color={currentOption.color}
      className="py-0"
    />
  ) : (
    '—'
  );

  if (!activated) {
    return (
      <button
        ref={lazyTriggerRef}
        type="button"
        role="combobox"
        aria-controls=""
        aria-expanded={false}
        aria-haspopup="listbox"
        aria-label={`${def.name} ${short}`}
        disabled={pending}
        data-slot="select-trigger"
        className={cn(LAZY_SINGLE_TRIGGER_BASE)}
        onClick={() => {
          if (!pending) {
            openedByKeyboardRef.current = false;
            setActivated(true);
          }
        }}
        onKeyDown={(e) => {
          if (pending) return;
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
    );
  }

  return (
    <Select
      defaultOpen
      value={currentValue || '__empty__'}
      disabled={pending}
      onOpenChange={(open, details) => {
        if (!open) {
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
        const nextValue = next === '__empty__' ? null : next;
        if ((nextValue ?? '') === currentValue) return;
        if (nextValue === null && def.required) return;
        onCommitPatch({ customFields: { [def.id]: nextValue } });
      }}
    >
      <SelectTrigger aria-label={`${def.name} ${short}`} className="h-7 w-full min-w-0 max-w-full px-1.5 text-xs">
        {triggerInner}
      </SelectTrigger>
      <SelectContent finalFocus={(closeType) => closeType === 'keyboard'}>
        {(!def.required || !currentValue) && <SelectItem value="__empty__">—</SelectItem>}
        {visibleOptions.map((opt) => (
          <SelectItem key={opt.id} value={opt.id} disabled={!opt.enabled}>
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
              <CustomFieldDot color={opt.color} />
              <span className="truncate">{formatCustomFieldOptionLabel(opt, t)}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Renders and validates an inline custom field cell inside WorkTable. */
export function CustomFieldCell({ def, row, short, locked, pending, onCommitPatch, onError, t }: Props) {
  const rawValue = row.customFields?.[def.id];
  if (locked || !def.enabled) {
    if (def.fieldType === 'single_select') {
      const selected = typeof rawValue === 'string' ? def.options.find((opt) => opt.id === rawValue) : undefined;
      return selected ? (
        <CustomFieldTag label={formatCustomFieldOptionLabel(selected, t)} color={selected.color} />
      ) : (
        <span className="work-cf-readonly">—</span>
      );
    }
    if (def.fieldType === 'multi_select') {
      return renderMultiSelectChips(def, rawValue, t);
    }
    const display = formatCustomFieldDisplay(def, rawValue);
    return <span className="work-cf-readonly">{display || '—'}</span>;
  }

  if (def.fieldType === 'single_select') {
    const currentValue = typeof rawValue === 'string' ? rawValue : '';
    return (
      <LazyCustomSingleSelect
        def={def}
        short={short}
        currentValue={currentValue}
        pending={pending}
        t={t}
        onCommitPatch={onCommitPatch}
      />
    );
  }

  if (def.fieldType === 'number') {
    const currentText = typeof rawValue === 'number' ? String(rawValue) : '';
    const commitNumber = (element: HTMLInputElement) =>
      commitInlineCustomNumberValue({
        t,
        rawValue: element.value,
        badInput: element.validity.badInput,
        previousValue: typeof rawValue === 'number' ? rawValue : undefined,
        fieldName: def.name,
        isRequired: def.required,
        resetInput: () => {
          element.value = currentText;
        },
        onError,
        onCommit: (nextValue) =>
          onCommitPatch(
            { customFields: { [def.id]: nextValue } },
            {
              reset: () => {
                element.value = currentText;
              },
            },
          ),
      });
    return (
      <input
        key={row.version}
        type="number"
        step="any"
        className="work-cell-number-input w-full min-w-0"
        aria-label={`${def.name} ${short}`}
        defaultValue={currentText}
        disabled={pending}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.currentTarget.value = currentText;
            event.currentTarget.blur();
          }
        }}
        onBlur={(event) => commitNumber(event.currentTarget)}
      />
    );
  }

  const selectedIds = Array.isArray(rawValue) ? rawValue : [];
  return (
    <MultiSelectCell
      def={def}
      selectedIds={selectedIds}
      ariaLabel={`${def.name} ${short}`}
      disabled={pending}
      onSave={(nextIds) =>
        new Promise((resolve) => {
          onCommitPatch(
            { customFields: { [def.id]: nextIds.length > 0 ? nextIds : null } },
            {
              onSuccess: () => resolve({ ok: true }),
              onError: (error) => resolve({ ok: false, error }),
            },
          );
        })
      }
    />
  );
}
