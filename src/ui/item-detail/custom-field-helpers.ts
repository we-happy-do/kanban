import type { Id } from '@/shared/contracts';
import { zhT, type DetailT } from './detail-i18n';
import type { CustomFieldDef, CustomFieldPatch, CustomFieldValue } from '@/shared/work-item-types';

export function formatCustomFieldReadonly(
  field: CustomFieldDef,
  value: CustomFieldValue | undefined,
  t: DetailT = zhT,
): string {
  if (value === undefined) return t('dtl.cf.unset');
  if (field.fieldType === 'number') return String(value);
  if (field.fieldType === 'single_select') {
    const opt = field.options.find((o) => o.id === value);
    return opt ? `${opt.label}${opt.enabled ? '' : t('dtl.cf.disabledSuffix')}` : String(value);
  }
  if (Array.isArray(value) && value.length > 0) {
    return value
      .map((optId) => {
        const opt = field.options.find((o) => o.id === optId);
        return opt ? `${opt.label}${opt.enabled ? '' : t('dtl.cf.disabledSuffix')}` : optId;
      })
      .join(t('dtl.cf.listSeparator'));
  }
  return t('dtl.cf.unset');
}

export function sameCustomFieldValue(a: CustomFieldValue | null, b: CustomFieldValue | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return a === b;
}

export function buildCustomFieldPatch(
  customFields: CustomFieldDef[],
  customDrafts: Record<Id, string | Id[]>,
  savedCustomValues: Record<Id, CustomFieldValue>,
  t: DetailT = zhT,
): { ok: true; patch: CustomFieldPatch } | { ok: false; error: string } {
  const patch: CustomFieldPatch = {};
  for (const field of customFields) {
    if (!field.enabled || !Object.hasOwn(customDrafts, field.id)) continue;
    const draftValue = customDrafts[field.id];
    const beforeValue: CustomFieldValue | null = savedCustomValues[field.id] ?? null;
    let parsedValue: CustomFieldValue | null;

    if (field.fieldType === 'single_select') {
      const str = typeof draftValue === 'string' ? draftValue : '';
      parsedValue = str || null;
    } else if (field.fieldType === 'multi_select') {
      const arr = Array.isArray(draftValue) ? [...new Set(draftValue)] : [];
      parsedValue = arr.length > 0 ? arr : null;
    } else {
      const str = typeof draftValue === 'string' ? draftValue.trim() : '';
      if (str === '') {
        parsedValue = null;
      } else {
        const num = Number(str);
        if (!Number.isFinite(num)) {
          return { ok: false, error: t('dtl.cf.invalidNumber', { name: field.name }) };
        }
        parsedValue = num;
      }
    }

    if (!sameCustomFieldValue(beforeValue, parsedValue)) {
      patch[field.id] = parsedValue;
    }
  }
  return { ok: true, patch };
}
