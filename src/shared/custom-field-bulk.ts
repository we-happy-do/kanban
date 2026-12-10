import { z } from 'zod';
import { idSchema, type Id } from './contracts';
import { customFieldValueSchema, type CustomFieldDef, type CustomFieldValue } from './work-item-types';

export const bulkCustomFieldOperationSchema = z.object({
  kind: z.literal('custom_field'),
  fieldId: idSchema,
  mode: z.enum(['set', 'clear', 'add']),
  value: customFieldValueSchema.optional(),
});
export type BulkCustomFieldOperation = z.infer<typeof bulkCustomFieldOperationSchema>;

export type ComputeNextCustomFieldResult =
  { ok: true; next: CustomFieldValue | null; changed: boolean } | { ok: false; error: string };

function sameIdArray(a: readonly Id[], b: readonly Id[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function validateSelectOptionIds(field: CustomFieldDef, optionIds: readonly Id[]): string | null {
  const optionById = new Map(field.options.map((opt) => [opt.id, opt]));
  for (const optionId of optionIds) {
    const option = optionById.get(optionId);
    if (!option) return `字段「${field.name}」中不存在所选选项`;
    if (!option.enabled) return `字段「${field.name}」不能选择已停用的选项`;
  }
  return null;
}

/** Computes the next custom-field value and change status for a bulk custom-field update. */
export function computeNextCustomFieldValue(
  field: CustomFieldDef,
  current: CustomFieldValue | null,
  operation: BulkCustomFieldOperation,
): ComputeNextCustomFieldResult {
  if (!field.enabled) {
    return { ok: false, error: `自定义字段「${field.name}」已停用，无法修改` };
  }
  if (field.fieldType === 'number') {
    return { ok: false, error: '暂不支持批量修改数值类型自定义字段' };
  }

  if (operation.mode === 'clear') {
    if (field.required) {
      return { ok: false, error: `必填字段「${field.name}」不可清空` };
    }
    const hasValue =
      field.fieldType === 'single_select'
        ? typeof current === 'string' && current.length > 0
        : Array.isArray(current) && current.length > 0;
    return { ok: true, next: null, changed: hasValue };
  }

  if (field.fieldType === 'single_select') {
    if (operation.mode !== 'set') {
      return { ok: false, error: `字段「${field.name}」为单选类型，不支持追加操作` };
    }
    if (typeof operation.value !== 'string' || operation.value.length === 0) {
      return { ok: false, error: `字段「${field.name}」仅支持单选选项` };
    }
    const optionError = validateSelectOptionIds(field, [operation.value]);
    if (optionError) return { ok: false, error: optionError };
    return { ok: true, next: operation.value, changed: current !== operation.value };
  }

  if (!Array.isArray(operation.value)) {
    return { ok: false, error: `字段「${field.name}」仅支持多选选项` };
  }
  const incoming = [...new Set(operation.value)];
  if (incoming.length === 0) {
    return { ok: false, error: `字段「${field.name}」请至少选择一个选项` };
  }
  const optionError = validateSelectOptionIds(field, incoming);
  if (optionError) return { ok: false, error: optionError };

  const prevIds = Array.isArray(current) ? current.filter((id): id is Id => typeof id === 'string') : [];
  if (operation.mode === 'set') {
    const changed = !Array.isArray(current) || !sameIdArray(prevIds, incoming);
    return { ok: true, next: incoming, changed };
  }

  const seen = new Set<Id>();
  const merged: Id[] = [];
  for (const id of prevIds) {
    if (!seen.has(id)) {
      seen.add(id);
      merged.push(id);
    }
  }
  for (const id of incoming) {
    if (!seen.has(id)) {
      seen.add(id);
      merged.push(id);
    }
  }
  const changed = !Array.isArray(current) || !sameIdArray(prevIds, merged);
  return { ok: true, next: merged, changed };
}
