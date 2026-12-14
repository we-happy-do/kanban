'use client';

import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import type { Id } from '@/shared/contracts';
import type { CustomFieldDef } from '@/shared/work-item-types';
import { useLocale } from '@/ui/i18n/locale-context';
import { RequiredMark } from './required-field-helpers';

type Props = {
  baseId: string;
  fields: CustomFieldDef[];
  values: Record<Id, string | Id[]>;
  disabled?: boolean;
  onChange: (fieldId: Id, value: string | Id[]) => void;
};

const fieldClass = 'flex min-w-0 flex-col gap-1.5 text-[13px] font-medium text-foreground';
const controlClass =
  'h-9 w-full rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card px-2.5 text-sm text-foreground disabled:opacity-60';

/** Renders all enabled custom field inputs inside CreateItemDialog. */
export function CreateItemCustomFields({ baseId, fields, values, disabled = false, onChange }: Props) {
  const { t } = useLocale();
  const enabledFields = fields.filter((field) => field.enabled);
  if (enabledFields.length === 0) return null;

  return (
    <div className="flex flex-col gap-2.5 border-t border-[var(--ws-border)] pt-3">
      <span className="text-xs font-semibold text-[var(--ws-text-secondary)]">{t('shl.wk.customFields')}</span>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
        {enabledFields.map((field) => {
          const controlId = `${baseId}-cf-${field.id}`;
          const enabledOptions = field.options.filter((opt) => opt.enabled);

          if (field.fieldType === 'single_select') {
            const currentVal = typeof values[field.id] === 'string' ? (values[field.id] as string) : '';
            const selectedOpt = enabledOptions.find((opt) => opt.id === currentVal);
            return (
              <div key={field.id} className={fieldClass}>
                <label htmlFor={controlId}>
                  {field.name}
                  {field.required && <RequiredMark />}
                </label>
                <Select
                  value={currentVal ? currentVal : field.required ? null : '__empty__'}
                  disabled={disabled}
                  required={field.required}
                  onValueChange={(next) => {
                    if (next === null) return;
                    onChange(field.id, next === '__empty__' ? '' : next);
                  }}
                >
                  <SelectTrigger
                    id={controlId}
                    aria-label={field.name}
                    aria-required={field.required || undefined}
                    className="h-9 w-full text-[13px]"
                  >
                    {selectedOpt ? (
                      <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                        <span
                          className="ws-status-dot shrink-0"
                          data-status-color={selectedOpt.color ?? 'slate'}
                          aria-hidden="true"
                        />
                        <span className="truncate">{selectedOpt.label}</span>
                      </span>
                    ) : (
                      <span className="truncate text-muted-foreground">
                        {field.required ? t('shl.wk.pleaseSelect') : t('shl.wk.notSet')}
                      </span>
                    )}
                  </SelectTrigger>
                  <SelectContent>
                    {!field.required && <SelectItem value="__empty__">{t('shl.wk.notSet')}</SelectItem>}
                    {enabledOptions.map((opt) => (
                      <SelectItem key={opt.id} value={opt.id}>
                        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                          <span
                            className="ws-status-dot shrink-0"
                            data-status-color={opt.color ?? 'slate'}
                            aria-hidden="true"
                          />
                          <span className="truncate">{opt.label}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          }

          if (field.fieldType === 'multi_select') {
            const currentArr = Array.isArray(values[field.id]) ? (values[field.id] as Id[]) : [];
            return (
              <div key={field.id} className={enabledOptions.length > 3 ? `${fieldClass} col-span-full` : fieldClass}>
                <span id={`${controlId}-label`}>
                  {field.name}
                  {field.required && <RequiredMark />}
                </span>
                {field.required && (
                  <span className="sr-only" id={`${controlId}-required`}>
                    {t('shl.wk.requiredPickOne')}
                  </span>
                )}
                <div
                  className="flex min-h-9 flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-card px-2 py-1.5"
                  role="group"
                  aria-labelledby={`${controlId}-label`}
                  aria-describedby={field.required ? `${controlId}-required` : undefined}
                >
                  {enabledOptions.length === 0 ? (
                    <span className="text-xs text-muted-foreground">{t('shl.wk.noOptions')}</span>
                  ) : (
                    enabledOptions.map((opt) => {
                      const checked = currentArr.includes(opt.id);
                      return (
                        <label
                          key={opt.id}
                          className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 py-1 text-[13px] wrap-anywhere has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
                        >
                          <input
                            type="checkbox"
                            className="size-3.5 accent-[var(--ws-primary)]"
                            checked={checked}
                            disabled={disabled}
                            onChange={(event) => {
                              const isChecked = event.currentTarget.checked;
                              const next = isChecked
                                ? [...new Set([...currentArr, opt.id])]
                                : currentArr.filter((id) => id !== opt.id);
                              onChange(field.id, next);
                            }}
                          />
                          {opt.color && (
                            <span className="ws-status-dot shrink-0" data-status-color={opt.color} aria-hidden="true" />
                          )}
                          <span>{opt.label}</span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            );
          }

          const currentStr = typeof values[field.id] === 'string' ? (values[field.id] as string) : '';
          return (
            <div key={field.id} className={fieldClass}>
              <label htmlFor={controlId}>
                {field.name}
                {field.required && <RequiredMark />}
              </label>
              <input
                id={controlId}
                data-cf-number-id={field.id}
                data-cf-number-name={field.name}
                type="number"
                step="any"
                aria-required={field.required || undefined}
                value={currentStr}
                disabled={disabled}
                placeholder={t('shl.wk.enterNumber')}
                className={controlClass}
                onChange={(event) => onChange(field.id, event.currentTarget.value)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SelectedParentBanner({
  projectCode,
  parent,
  pending,
  onClear,
}: {
  projectCode: string;
  parent: { id: Id; number: number; title: string };
  pending: boolean;
  onClear: () => void;
}) {
  const { t } = useLocale();
  return (
    <div className="flex items-center justify-between gap-2 rounded-[var(--ws-radius-sm)] border border-[var(--ws-status-started-border)] bg-[var(--ws-status-started-bg)] px-3 py-2 text-xs text-foreground">
      <span className="min-w-0 truncate">
        {t('shl.wk.parentItem')}
        <strong className="font-mono">
          {projectCode}-{parent.number}
        </strong>{' '}
        · {parent.title}
      </span>
      <button type="button" className="ws-btn h-6 shrink-0 px-2 text-xs" disabled={pending} onClick={onClear}>
        {t('shl.wk.convertToNormal')}
      </button>
    </div>
  );
}
