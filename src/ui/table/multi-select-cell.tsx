'use client';

import { Search, X } from 'lucide-react';
import { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { translate, type MessageKey } from '@/shared/i18n';
import { useLocale } from '../i18n/locale-context';
import type { Id } from '@/shared/contracts';
import type { CustomFieldDef, CustomFieldOption } from '@/shared/work-item-types';
import { CustomFieldDot, CustomFieldTag } from '../workspace/custom-field-tag';

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;
const defaultT: Translate = (key, params) => translate('zh-CN', key, params);

export type MultiSelectSaveResult = void | boolean | { ok: boolean; error?: string };

export type MultiSelectCellProps = {
  def: CustomFieldDef;
  selectedIds: readonly Id[];
  ariaLabel: string;
  disabled?: boolean;
  onSave: (nextIds: Id[]) => MultiSelectSaveResult | Promise<MultiSelectSaveResult>;
};

export type MultiSelectCellOption = CustomFieldOption & {
  displayLabel: string;
  checked: boolean;
  disabled: boolean;
};

/** Formats an option label with the consistent `（已停用）` suffix when soft-disabled. */
export function formatCustomFieldOptionLabel(
  opt: Pick<CustomFieldOption, 'label' | 'enabled'>,
  t: Translate = defaultT,
): string {
  return `${opt.label}${opt.enabled ? '' : t('tbl.row.disabledSuffix')}`;
}

/** Normalizes selected IDs against defined field options while preserving order and uniqueness. */
export function normalizeMultiSelectIds(def: Pick<CustomFieldDef, 'options'>, rawIds: readonly Id[]): Id[] {
  const validIds = new Set(def.options.map((opt) => opt.id));
  const seen = new Set<Id>();
  const normalized: Id[] = [];
  for (const id of rawIds) {
    if (!validIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    normalized.push(id);
  }
  return normalized;
}

/** Returns true when the draft selection set differs from the saved selection set. */
export function hasMultiSelectSelectionChanged(savedIds: readonly Id[], draftIds: readonly Id[]): boolean {
  if (savedIds.length !== draftIds.length) return true;
  const savedSet = new Set(savedIds);
  return draftIds.some((id) => !savedSet.has(id));
}

/** Toggles a draft option while preventing soft-disabled options from being re-checked once unchecked. */
export function toggleMultiSelectDraftOption(
  draftIds: readonly Id[],
  option: Pick<CustomFieldOption, 'id' | 'enabled'>,
  checked: boolean,
): Id[] {
  if (checked) {
    if (!option.enabled) return [...draftIds];
    if (draftIds.includes(option.id)) return [...draftIds];
    return [...draftIds, option.id];
  }
  return draftIds.filter((id) => id !== option.id);
}

/** Returns the required-field validation hint when a required multi-select draft is empty. */
export function validateMultiSelectDraft(
  def: Pick<CustomFieldDef, 'required'>,
  draftIds: readonly Id[],
  t: Translate = defaultT,
): string | null {
  if (def.required && draftIds.length === 0) {
    return t('tbl.row.multiRequired');
  }
  return null;
}

/** Builds visible popover options: enabled options plus saved soft-disabled options (uncheckable, not re-checkable). */
export function buildMultiSelectCellOptions({
  def,
  savedIds,
  draftIds,
  query = '',
  t = defaultT,
}: {
  t?: Translate;
  def: Pick<CustomFieldDef, 'options'>;
  savedIds: readonly Id[];
  draftIds: readonly Id[];
  query?: string;
}): { visibleCount: number; options: MultiSelectCellOption[] } {
  const savedSet = new Set(savedIds);
  const draftSet = new Set(draftIds);
  const visible = def.options.filter((opt) => opt.enabled || savedSet.has(opt.id));
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = normalizedQuery
    ? visible.filter((opt) => opt.label.toLowerCase().includes(normalizedQuery))
    : visible;
  return {
    visibleCount: visible.length,
    options: filtered.map((opt) => {
      const checked = draftSet.has(opt.id);
      return {
        ...opt,
        displayLabel: formatCustomFieldOptionLabel(opt, t),
        checked,
        disabled: !opt.enabled && !checked,
      };
    }),
  };
}

/** Splits selected multi-select options into inline-visible chips and overflow items for single-line table cells. */
export function splitVisibleMultiSelectOptions<T>(options: readonly T[]): {
  visible: T[];
  hidden: T[];
} {
  if (options.length <= 2) {
    return { visible: [...options], hidden: [] };
  }
  return { visible: options.slice(0, 1), hidden: options.slice(1) };
}

/** Inline Base UI Popover editor for multi_select custom-field table cells. */
export function MultiSelectCell({ def, selectedIds, ariaLabel, disabled = false, onSave }: MultiSelectCellProps) {
  const { t } = useLocale();
  const savedIds = normalizeMultiSelectIds(def, selectedIds);
  const optionById = new Map(def.options.map((opt) => [opt.id, opt]));
  const selectedOptions = savedIds
    .map((id) => optionById.get(id))
    .filter((opt): opt is CustomFieldOption => Boolean(opt));
  const { visible: visibleSelectedOptions, hidden: hiddenSelectedOptions } =
    splitVisibleMultiSelectOptions(selectedOptions);
  const allSelectedLabels = selectedOptions.map((opt) => formatCustomFieldOptionLabel(opt, t));
  const hiddenSelectedLabels = hiddenSelectedOptions.map((opt) => formatCustomFieldOptionLabel(opt, t));

  const [open, setOpen] = useState(false);
  const [draftIds, setDraftIds] = useState<Id[]>(() => savedIds);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const isBusy = disabled || saving;
  const { visibleCount, options: filteredOptions } = buildMultiSelectCellOptions({
    def,
    savedIds,
    draftIds,
    query,
    t,
  });
  const showSearch = visibleCount > 8;
  const requiredAlert = validateMultiSelectDraft(def, draftIds, t);
  const hasChanged = hasMultiSelectSelectionChanged(savedIds, draftIds);

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && saving) return;
    if (nextOpen) {
      if (disabled) return;
      setDraftIds(savedIds);
      setQuery('');
      setSubmitError(null);
    }
    setOpen(nextOpen);
  }

  function applySaveResult(result: MultiSelectSaveResult) {
    if (result === false) {
      setSubmitError(t('tbl.row.saveFailedRetry'));
      return;
    }
    if (result && typeof result === 'object' && !result.ok) {
      setSubmitError(result.error ?? t('tbl.row.saveFailedRetry'));
      return;
    }
    setOpen(false);
  }

  async function handleSave() {
    if (isBusy || requiredAlert) return;
    if (!hasChanged) {
      setOpen(false);
      return;
    }
    setSubmitError(null);
    try {
      const result = onSave(draftIds);
      if (result && typeof (result as PromiseLike<MultiSelectSaveResult>).then === 'function') {
        setSaving(true);
        const resolved = await result;
        applySaveResult(resolved);
      } else {
        applySaveResult(result as MultiSelectSaveResult);
      }
    } catch (error) {
      setSubmitError(error instanceof Error && error.message ? error.message : t('tbl.row.saveFailedRetry'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        type="button"
        data-slot="multiselect-trigger"
        aria-label={ariaLabel}
        title={allSelectedLabels.length > 0 ? allSelectedLabels.join('、') : undefined}
        disabled={disabled}
        className={cn(
          'relative inline-flex h-7 w-auto max-w-full cursor-pointer flex-nowrap items-center gap-1 overflow-hidden rounded-[var(--ws-radius-sm)] border border-transparent px-1.5 py-0.5 text-left text-[13px] transition-colors hover:border-[var(--ws-border-strong)] hover:bg-card focus-visible:border-[var(--ws-primary)] data-[popup-open]:border-[var(--ws-primary)] data-[popup-open]:bg-card disabled:pointer-events-none disabled:opacity-50',
          selectedOptions.length === 0 && 'min-w-[3.5rem] text-[var(--ws-text-secondary)]',
        )}
      >
        {selectedOptions.length > 0 ? (
          <>
            {visibleSelectedOptions.map((opt) => (
              <CustomFieldTag key={opt.id} label={formatCustomFieldOptionLabel(opt, t)} color={opt.color} />
            ))}
            {hiddenSelectedOptions.length > 0 && (
              <span
                data-slot="multiselect-overflow"
                className="inline-flex shrink-0 items-center rounded-full border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium leading-[1.35] text-[var(--ws-text-secondary)]"
              >
                +{hiddenSelectedOptions.length}
              </span>
            )}
            {hiddenSelectedLabels.length > 0 && <span className="sr-only">{hiddenSelectedLabels.join('、')}</span>}
          </>
        ) : (
          <span>—</span>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        finalFocus={(closeType) => closeType === 'keyboard'}
        aria-label={t('tbl.row.multiEditAria', { label: ariaLabel })}
        className="w-[min(17rem,calc(100vw-24px))] max-w-[calc(100vw-24px)] p-2.5"
      >
        <div className="flex flex-col gap-2">
          {showSearch && (
            <div className="relative">
              <Search
                size={13}
                strokeWidth={1.75}
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted-foreground"
              />
              <input
                type="text"
                value={query}
                disabled={isBusy}
                aria-label={t('tbl.row.searchOptions')}
                placeholder={t('tbl.row.searchOptionsPlaceholder')}
                onChange={(event) => setQuery(event.currentTarget.value)}
                className="h-7 w-full rounded-sm border border-input bg-card pr-6 pl-7 text-xs text-foreground placeholder:text-muted-foreground"
              />
              {query.length > 0 && (
                <button
                  type="button"
                  aria-label={t('tbl.row.clearSearch')}
                  disabled={isBusy}
                  onClick={() => setQuery('')}
                  className="absolute top-1/2 right-1 inline-flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X size={12} strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          <div
            role="group"
            aria-label={def.name}
            className="flex max-h-52 flex-col gap-1 overflow-y-auto pr-0.5"
            tabIndex={0}
          >
            {visibleCount === 0 ? (
              <p className="m-0 py-2 text-center text-xs text-muted-foreground">{t('tbl.row.noOptions')}</p>
            ) : filteredOptions.length === 0 ? (
              <p className="m-0 py-2 text-center text-xs text-muted-foreground">{t('tbl.row.noMatchingOptions')}</p>
            ) : (
              filteredOptions.map((opt) => (
                <label
                  key={opt.id}
                  className={cn(
                    'flex min-w-0 items-center gap-1.5 rounded-sm px-1.5 py-1 text-[13px] text-foreground transition-colors',
                    opt.disabled
                      ? 'cursor-not-allowed text-muted-foreground opacity-60'
                      : 'cursor-pointer hover:bg-muted',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={opt.checked}
                    disabled={isBusy || opt.disabled}
                    className="size-3.5 shrink-0 accent-[var(--ws-primary)]"
                    onChange={(event) => {
                      const nextChecked = event.currentTarget.checked;
                      setSubmitError(null);
                      setDraftIds((prev) => toggleMultiSelectDraftOption(prev, opt, nextChecked));
                    }}
                  />
                  <CustomFieldDot color={opt.color} />
                  <span className="min-w-0 truncate">{opt.displayLabel}</span>
                </label>
              ))
            )}
          </div>

          {requiredAlert && (
            <p
              role="alert"
              className="m-0 rounded-sm border border-[var(--ws-danger-border)] bg-[var(--ws-danger-bg)] px-2 py-1 text-xs font-medium text-[var(--ws-danger-fg)]"
            >
              {requiredAlert}
            </p>
          )}

          {submitError && (
            <p
              role="alert"
              className="m-0 rounded-sm border border-[var(--ws-danger-border)] bg-[var(--ws-danger-bg)] px-2 py-1 text-xs font-medium text-[var(--ws-danger-fg)]"
            >
              {submitError}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
            <button
              type="button"
              className="ws-btn h-[26px] px-2 text-xs"
              disabled={isBusy || def.required}
              title={def.required ? t('tbl.row.requiredNoClear') : undefined}
              onClick={() => {
                if (def.required || isBusy) return;
                setSubmitError(null);
                setDraftIds([]);
              }}
            >
              {t('tbl.row.clear')}
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className="ws-btn h-[26px] px-2 text-xs"
                disabled={isBusy}
                onClick={() => setOpen(false)}
              >
                {t('tbl.row.cancel')}
              </button>
              <button
                type="button"
                className="ws-btn ws-btn-primary h-[26px] px-2 text-xs"
                disabled={isBusy || Boolean(requiredAlert)}
                onClick={() => {
                  void handleSave();
                }}
              >
                {t('tbl.row.save')}
              </button>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
