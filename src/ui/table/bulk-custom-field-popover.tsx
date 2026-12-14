'use client';

import { Tag } from 'lucide-react';
import { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import type { Id } from '@/shared/contracts';
import type { BulkCustomFieldOperation } from '@/shared/custom-field-bulk';
import { translate, type MessageKey } from '@/shared/i18n';
import type { CustomFieldDef } from '@/shared/work-item-types';
import { useLocale } from '@/ui/i18n/locale-context';
import { CustomFieldDot } from '../workspace/custom-field-tag';

export type BulkCustomFieldMode = BulkCustomFieldOperation['mode'];

export type BulkCustomFieldPopoverProps = {
  /** Trigger button classes; defaults to the small floating-bar size. */
  triggerClassName?: string;
  customFields: readonly CustomFieldDef[];
  selectedCount: number;
  disabled?: boolean;
  onApply: (operation: BulkCustomFieldOperation) => void;
};

export type BulkModeOption = {
  mode: BulkCustomFieldMode;
  label: string;
  disabled: boolean;
};

/** Returns enabled single_select and multi_select custom fields eligible for bulk tag updates. */
export function getBulkSelectableCustomFields(customFields: readonly CustomFieldDef[]): CustomFieldDef[] {
  return customFields.filter(
    (field) => field.enabled && (field.fieldType === 'single_select' || field.fieldType === 'multi_select'),
  );
}

/** Returns the default bulk operation mode for the selected custom field type. */
export function getDefaultBulkMode(field: Pick<CustomFieldDef, 'fieldType'> | undefined): BulkCustomFieldMode {
  return field?.fieldType === 'multi_select' ? 'add' : 'set';
}

/** Returns segmented mode choices for single_select/multi_select, disabling `清空` on required fields. */
export function getBulkModeOptions(
  field: Pick<CustomFieldDef, 'fieldType' | 'required'>,
  t: (key: MessageKey) => string = (key) => translate('zh-CN', key),
): BulkModeOption[] {
  if (field.fieldType === 'single_select') {
    return [
      { mode: 'set', label: t('tbl.bulk.modeSet'), disabled: false },
      { mode: 'clear', label: t('tbl.bulk.modeClear'), disabled: field.required },
    ];
  }
  return [
    { mode: 'add', label: t('tbl.bulk.modeAdd'), disabled: false },
    { mode: 'set', label: t('tbl.bulk.modeOverwrite'), disabled: false },
    { mode: 'clear', label: t('tbl.bulk.modeClear'), disabled: field.required },
  ];
}

/** Builds a validated BulkCustomFieldOperation from popover draft state, or null when incomplete/invalid. */
export function buildBulkCustomFieldOperation({
  field,
  mode,
  singleOptionId,
  multiOptionIds,
}: {
  field: CustomFieldDef | undefined;
  mode: BulkCustomFieldMode;
  singleOptionId: Id | '';
  multiOptionIds: readonly Id[];
}): BulkCustomFieldOperation | null {
  if (!field || !field.enabled || field.fieldType === 'number') return null;

  if (mode === 'clear') {
    if (field.required) return null;
    return { kind: 'custom_field', fieldId: field.id, mode: 'clear' };
  }

  const enabledOptionIds = new Set(field.options.filter((opt) => opt.enabled).map((opt) => opt.id));

  if (field.fieldType === 'single_select') {
    if (mode !== 'set') return null;
    if (!singleOptionId || !enabledOptionIds.has(singleOptionId)) return null;
    return { kind: 'custom_field', fieldId: field.id, mode: 'set', value: singleOptionId };
  }

  if (mode !== 'add' && mode !== 'set') return null;
  const validIds = [...new Set(multiOptionIds.filter((id) => enabledOptionIds.has(id)))];
  if (validIds.length === 0) return null;
  return { kind: 'custom_field', fieldId: field.id, mode, value: validIds };
}

/** Compact `批量改标签` popover for TableBulkBar supporting single/multi select custom fields. */
export function BulkCustomFieldPopover({
  customFields,
  selectedCount,
  disabled = false,
  onApply,
  triggerClassName = 'ws-btn ws-btn-sm',
}: BulkCustomFieldPopoverProps) {
  const { t } = useLocale();
  const selectableFields = getBulkSelectableCustomFields(customFields);

  const [open, setOpen] = useState(false);
  const [selectedFieldId, setSelectedFieldId] = useState<Id>(() => selectableFields[0]?.id ?? '');
  const [mode, setMode] = useState<BulkCustomFieldMode>(() => getDefaultBulkMode(selectableFields[0]));
  const [singleOptionId, setSingleOptionId] = useState<Id | ''>('');
  const [multiOptionIds, setMultiOptionIds] = useState<Id[]>([]);

  if (selectableFields.length === 0) {
    return null;
  }

  const activeField = selectableFields.find((field) => field.id === selectedFieldId) ?? selectableFields[0];
  const modeOptions = getBulkModeOptions(activeField, t);
  const enabledModeSet = new Set(modeOptions.filter((opt) => !opt.disabled).map((opt) => opt.mode));
  const effectiveMode = enabledModeSet.has(mode) ? mode : getDefaultBulkMode(activeField);
  const enabledOptions = activeField.options.filter((opt) => opt.enabled);
  const operation = buildBulkCustomFieldOperation({
    field: activeField,
    mode: effectiveMode,
    singleOptionId,
    multiOptionIds,
  });

  function resetDraftForField(field: CustomFieldDef) {
    setSelectedFieldId(field.id);
    setMode(getDefaultBulkMode(field));
    setSingleOptionId('');
    setMultiOptionIds([]);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      if (disabled || selectedCount === 0) return;
      resetDraftForField(selectableFields[0]);
    }
    setOpen(nextOpen);
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger type="button" className={triggerClassName} disabled={disabled || selectedCount === 0}>
        <Tag size={13} strokeWidth={1.75} aria-hidden="true" />
        <span>{t('tbl.bulk.tagTitle')}</span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={t('tbl.bulk.tagTitle')}
        className="w-[min(21rem,calc(100vw-24px))] max-w-[calc(100vw-24px)] p-3"
      >
        <div className="flex flex-col gap-3">
          <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
            <legend className="mb-1 text-xs font-semibold text-[var(--ws-text-secondary)]">
              {t('tbl.bulk.step1')}
            </legend>
            <div className="flex max-h-32 flex-col gap-1 overflow-y-auto pr-0.5">
              {selectableFields.map((field) => {
                const selected = field.id === activeField.id;
                return (
                  <label
                    key={field.id}
                    className={cn(
                      'flex min-w-0 cursor-pointer items-center justify-between gap-2 rounded-sm border px-2 py-1.5 text-xs transition-colors',
                      selected
                        ? 'border-[var(--ws-primary)] bg-[var(--ws-primary-soft)] text-[var(--ws-primary-hover)]'
                        : 'border-border bg-card text-foreground hover:bg-muted',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <input
                        type="radio"
                        name="bulk-custom-field"
                        value={field.id}
                        checked={selected}
                        disabled={disabled}
                        onChange={() => resetDraftForField(field)}
                        className="size-3.5 shrink-0 accent-[var(--ws-primary)]"
                      />
                      <span className="min-w-0 truncate font-medium">{field.name}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                      <span>{field.fieldType === 'single_select' ? t('tbl.bulk.single') : t('tbl.bulk.multi')}</span>
                      {field.required && (
                        <span className="font-medium text-destructive">{t('tbl.bulk.requiredMark')}</span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-[var(--ws-text-secondary)]">{t('tbl.bulk.step2')}</span>
            <div
              role="group"
              aria-label={t('tbl.bulk.modeGroup')}
              className="grid auto-cols-fr grid-flow-col gap-1 rounded-sm bg-secondary p-0.5"
            >
              {modeOptions.map((opt) => {
                const active = effectiveMode === opt.mode;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    aria-pressed={active}
                    disabled={disabled || opt.disabled}
                    title={opt.disabled ? t('tbl.bulk.requiredNoClear') : undefined}
                    onClick={() => {
                      if (opt.disabled) return;
                      setMode(opt.mode);
                    }}
                    className={cn(
                      'cursor-pointer rounded-[4px] px-2 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                      active
                        ? 'bg-card text-foreground shadow-[var(--ws-shadow-sm)]'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {effectiveMode !== 'clear' ? (
            <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
              <legend className="mb-1 text-xs font-semibold text-[var(--ws-text-secondary)]">
                {t('tbl.bulk.step3')}
              </legend>
              {enabledOptions.length === 0 ? (
                <p className="m-0 py-2 text-center text-xs text-muted-foreground">{t('tbl.bulk.noOptions')}</p>
              ) : (
                <div className="flex max-h-40 flex-col gap-1 overflow-y-auto pr-0.5" tabIndex={0}>
                  {enabledOptions.map((opt) => {
                    const isSingle = activeField.fieldType === 'single_select';
                    const checked = isSingle ? singleOptionId === opt.id : multiOptionIds.includes(opt.id);
                    return (
                      <label
                        key={opt.id}
                        className={cn(
                          'flex min-w-0 cursor-pointer items-center gap-1.5 rounded-sm px-1.5 py-1 text-[13px] transition-colors',
                          checked
                            ? 'bg-[var(--ws-primary-soft)] text-[var(--ws-primary-hover)]'
                            : 'text-foreground hover:bg-muted',
                        )}
                      >
                        <input
                          type={isSingle ? 'radio' : 'checkbox'}
                          name={isSingle ? 'bulk-cf-single-option' : undefined}
                          checked={checked}
                          disabled={disabled}
                          onChange={(event) => {
                            if (isSingle) {
                              setSingleOptionId(opt.id);
                            } else {
                              const nextChecked = event.currentTarget.checked;
                              setMultiOptionIds((prev) =>
                                nextChecked ? [...new Set([...prev, opt.id])] : prev.filter((id) => id !== opt.id),
                              );
                            }
                          }}
                          className="size-3.5 shrink-0 accent-[var(--ws-primary)]"
                        />
                        <CustomFieldDot color={opt.color} />
                        <span className="min-w-0 truncate">{opt.label}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </fieldset>
          ) : (
            <p className="m-0 rounded-sm border border-[var(--ws-warn-border)] bg-[var(--ws-warn-bg)] px-2 py-1.5 text-xs text-[var(--ws-warn-fg)]">
              {t('tbl.bulk.clearWarn', { n: selectedCount, name: activeField.name })}
            </p>
          )}

          <div className="flex items-center justify-end gap-1.5 border-t border-border pt-2">
            <button type="button" className="ws-btn h-[26px] px-2 text-xs" onClick={() => setOpen(false)}>
              {t('tbl.bulk.cancel')}
            </button>
            <button
              type="button"
              className="ws-btn ws-btn-primary h-[26px] px-2.5 text-xs"
              disabled={disabled || selectedCount === 0 || !operation}
              onClick={() => {
                if (!operation) return;
                onApply(operation);
                setOpen(false);
              }}
            >
              {t('tbl.bulk.applySelected', { n: selectedCount })}
            </button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
