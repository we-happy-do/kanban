import type { Id } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import {
  builtinRequiredFieldLabels,
  getMissingBuiltinRequiredFields,
  isCustomFieldValueEmpty,
  type BuiltinRequiredFieldKey,
  type CustomFieldDef,
  type CustomFieldValue,
} from '@/shared/work-item-types';
import { loadItemFieldValuesRaw } from '@/server/work-items/custom-fields';
import type { CustomFieldPatch } from '@/server/work-items/types';
import type { ImportRowError, PreparedRow } from './import-parse';

function computeEffectiveCustomFields(
  requiredCustomFields: readonly CustomFieldDef[],
  explicit: CustomFieldPatch | undefined,
  parentValues: Record<Id, CustomFieldValue> | undefined,
): Record<Id, CustomFieldValue> {
  const merged: Record<Id, CustomFieldValue> = {};
  if (explicit) {
    for (const [key, value] of Object.entries(explicit)) {
      if (value !== undefined && value !== null) merged[key] = value;
    }
  }
  if (!parentValues) return merged;
  for (const field of requiredCustomFields) {
    if (Object.hasOwn(merged, field.id)) continue;
    const rawValue = parentValues[field.id];
    if (rawValue === undefined || rawValue === null) continue;
    if (field.fieldType === 'number') {
      if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
        merged[field.id] = Object.is(rawValue, -0) ? 0 : rawValue;
      }
      continue;
    }
    const enabledOptionIds = new Set(field.options.filter((opt) => opt.enabled).map((opt) => opt.id));
    if (field.fieldType === 'single_select') {
      if (typeof rawValue === 'string' && enabledOptionIds.has(rawValue)) {
        merged[field.id] = rawValue;
      }
    } else if (Array.isArray(rawValue)) {
      const valid = [...new Set(rawValue.filter((id): id is Id => typeof id === 'string' && enabledOptionIds.has(id)))];
      if (valid.length > 0) merged[field.id] = valid;
    }
  }
  return merged;
}

export async function validateImportRequiredFields(
  projectId: Id,
  ordered: readonly PreparedRow[],
  options: {
    requiredBuiltinFields: readonly BuiltinRequiredFieldKey[];
    requiredCustomFields: readonly CustomFieldDef[];
    itemTemplates: ProjectItemTemplatesMap;
  },
): Promise<{ validOrdered: PreparedRow[]; errors: ImportRowError[] }> {
  const { requiredBuiltinFields, requiredCustomFields, itemTemplates } = options;
  const existingIdsToLoad = [
    ...new Set(
      ordered
        .map((row) => (row.action === 'create' ? row.parentId : row.ref ? row.existing?.id : undefined))
        .filter((id): id is Id => Boolean(id)),
    ),
  ];
  const existingCfValues =
    requiredCustomFields.length > 0 && existingIdsToLoad.length > 0
      ? await loadItemFieldValuesRaw(projectId, existingIdsToLoad)
      : new Map<Id, Record<Id, CustomFieldValue>>();

  const validOrdered: PreparedRow[] = [];
  const errors: ImportRowError[] = [];
  const effectiveValuesByRef = new Map<string, Record<Id, CustomFieldValue>>();
  const failedRefs = new Set<string>();

  for (const row of ordered) {
    if (row.parentRef && failedRefs.has(row.parentRef)) {
      errors.push({
        row: row.rowNumber,
        field: 'parentRef',
        message: `上游父任务 parentRef="${row.parentRef}" 预检未通过`,
      });
      if (row.ref) failedRefs.add(row.ref);
      continue;
    }

    if (row.action === 'update') {
      if (row.ref && requiredCustomFields.length > 0) {
        const merged: Record<Id, CustomFieldValue> = { ...(existingCfValues.get(row.existing!.id) ?? {}) };
        if (row.customFields) {
          for (const [k, v] of Object.entries(row.customFields)) {
            if (v === null) delete merged[k];
            else if (v !== undefined) merged[k] = v;
          }
        }
        effectiveValuesByRef.set(row.ref, merged);
      }
      validOrdered.push(row);
      continue;
    }

    const effectiveType = row.type ?? 'task';
    const effectiveDescription = row.description === undefined ? (itemTemplates[effectiveType] ?? '') : row.description;
    const missingBuiltin = getMissingBuiltinRequiredFields(requiredBuiltinFields, {
      assigneeId: row.assigneeId ?? null,
      startDate: row.startDate ?? null,
      dueDate: row.dueDate ?? null,
      estimateDays: row.estimateDays ?? null,
      description: effectiveDescription,
    }).map((key) => builtinRequiredFieldLabels[key]);

    const parentValues = row.parentRef
      ? effectiveValuesByRef.get(row.parentRef)
      : row.parentId
        ? existingCfValues.get(row.parentId)
        : undefined;
    const effectiveCustom = computeEffectiveCustomFields(requiredCustomFields, row.customFields, parentValues);
    const missingCustom = requiredCustomFields
      .filter((field) => isCustomFieldValueEmpty(field.fieldType, effectiveCustom[field.id]))
      .map((field) => field.name);

    const missing = [...missingBuiltin, ...missingCustom];
    if (missing.length > 0) {
      errors.push({
        row: row.rowNumber,
        field: 'row',
        message: `请填写必填字段：${missing.join('、')}`,
      });
      if (row.ref) failedRefs.add(row.ref);
      continue;
    }

    if (row.ref) effectiveValuesByRef.set(row.ref, effectiveCustom);
    validOrdered.push(row);
  }

  return { validOrdered, errors };
}
