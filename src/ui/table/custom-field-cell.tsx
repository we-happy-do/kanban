'use client';

import type { useLocale } from '../i18n/locale-context';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import type { Id } from '@/shared/contracts';
import type { TableRow } from '@/server/views/queries';
import { formatCustomFieldDisplay } from '@/shared/view-config';
import type { CustomFieldDef, CustomFieldValue } from '@/shared/work-item-types';
import { CustomFieldDot, CustomFieldTag } from '../workspace/custom-field-tag';
import { commitInlineCustomNumberValue } from '../workspace/required-field-helpers';
import { formatCustomFieldOptionLabel, MultiSelectCell } from './multi-select-cell';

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
  return (
    <div className="work-cf-chips">
      {chips.map((opt) => (
        <CustomFieldTag key={opt.id} label={formatCustomFieldOptionLabel(opt, t)} color={opt.color} />
      ))}
    </div>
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
    const visibleOptions = def.options.filter((opt) => opt.enabled || opt.id === currentValue);
    const currentOption = visibleOptions.find((opt) => opt.id === currentValue);
    return (
      <Select
        value={currentValue || '__empty__'}
        disabled={pending}
        onValueChange={(next) => {
          if (next === null) return;
          const nextValue = next === '__empty__' ? null : next;
          if ((nextValue ?? '') === currentValue) return;
          if (nextValue === null && def.required) return;
          onCommitPatch({ customFields: { [def.id]: nextValue } });
        }}
      >
        <SelectTrigger aria-label={`${def.name} ${short}`} className="h-7 min-w-[5.5rem] px-2 text-xs">
          {currentOption ? (
            <CustomFieldTag
              label={formatCustomFieldOptionLabel(currentOption, t)}
              color={currentOption.color}
              className="py-0"
            />
          ) : (
            '—'
          )}
        </SelectTrigger>
        <SelectContent>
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
        className="work-cell-number-input"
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
