import type { CustomFieldDef, CustomFieldValue } from '@/shared/work-item-types';

export function formatCustomFieldReadonly(field: CustomFieldDef, value: CustomFieldValue | undefined): string {
  if (value === undefined) return '未设置';
  if (field.fieldType === 'number') return String(value);
  if (field.fieldType === 'single_select') {
    const opt = field.options.find((o) => o.id === value);
    return opt ? `${opt.label}${opt.enabled ? '' : '（已停用）'}` : String(value);
  }
  if (Array.isArray(value) && value.length > 0) {
    return value
      .map((optId) => {
        const opt = field.options.find((o) => o.id === optId);
        return opt ? `${opt.label}${opt.enabled ? '' : '（已停用）'}` : optId;
      })
      .join('、');
  }
  return '未设置';
}

export function sameCustomFieldValue(a: CustomFieldValue | null, b: CustomFieldValue | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return a === b;
}
