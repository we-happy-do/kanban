import type { PoolClient } from 'pg';
import { DomainError, type Id } from '@/shared/contracts';
import { computeNextCustomFieldValue, type BulkCustomFieldOperation } from '@/shared/custom-field-bulk';
import {
  builtinRequiredFieldLabels,
  getMissingBuiltinRequiredFields,
  isCustomFieldValueEmpty,
  type BuiltinRequiredFieldKey,
  type CustomFieldDef,
  type CustomFieldOption,
} from '@/shared/work-item-types';
import type { CustomFieldPatch, CustomFieldType, CustomFieldValue, WorkItemEditPatch, WorkItemFields } from './types';

function parseStoredOptions(raw: unknown): CustomFieldOption[] {
  if (!Array.isArray(raw)) return [];
  const options: CustomFieldOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string') continue;
    options.push({
      id: record.id,
      label: typeof record.label === 'string' ? record.label : '',
      color: null,
      enabled: record.enabled !== false,
    });
  }
  return options;
}

function extractEnabledOptionIds(raw: unknown): Set<Id> {
  return new Set(
    parseStoredOptions(raw)
      .filter((opt) => opt.enabled)
      .map((opt) => opt.id),
  );
}

export async function readRequiredBuiltinFieldsInTx(
  client: PoolClient,
  projectId: Id,
): Promise<BuiltinRequiredFieldKey[]> {
  const {
    rows: [row],
  } = await client.query<{ requiredBuiltinFields: BuiltinRequiredFieldKey[] }>(
    'select required_builtin_fields as "requiredBuiltinFields" from projects where id=$1',
    [projectId],
  );
  return row?.requiredBuiltinFields ?? [];
}

export async function inheritParentRequiredCustomFieldsInTx(
  client: PoolClient,
  projectId: Id,
  parentId: Id,
  explicitPatch?: CustomFieldPatch,
): Promise<CustomFieldPatch> {
  const merged: CustomFieldPatch = {};
  if (explicitPatch) {
    for (const [key, value] of Object.entries(explicitPatch)) {
      if (value !== undefined) merged[key] = value;
    }
  }

  const { rows: requiredFields } = await client.query<{
    id: Id;
    fieldType: CustomFieldType;
    options: unknown;
  }>(
    `select id, field_type as "fieldType", options
    from custom_fields
    where project_id=$1 and enabled=true and required=true
    order by position, id`,
    [projectId],
  );

  const fieldsToInherit = requiredFields.filter((field) => !Object.hasOwn(merged, field.id));
  if (fieldsToInherit.length === 0) return merged;

  const { rows: parentRows } = await client.query<{ fieldId: Id; value: CustomFieldValue }>(
    `select field_id as "fieldId", value_json as "value"
    from work_item_field_values
    where project_id=$1 and item_id=$2 and field_id=any($3::uuid[])`,
    [projectId, parentId, fieldsToInherit.map((f) => f.id)],
  );
  const parentValues = new Map(parentRows.map((row) => [row.fieldId, row.value]));

  for (const field of fieldsToInherit) {
    const rawValue = parentValues.get(field.id);
    if (rawValue === undefined || rawValue === null) continue;
    if (field.fieldType === 'number') {
      if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
        merged[field.id] = Object.is(rawValue, -0) ? 0 : rawValue;
      }
      continue;
    }
    const enabledOptionIds = extractEnabledOptionIds(field.options);
    if (field.fieldType === 'single_select') {
      if (typeof rawValue === 'string' && enabledOptionIds.has(rawValue)) {
        merged[field.id] = rawValue;
      }
    } else if (Array.isArray(rawValue)) {
      const valid = [...new Set(rawValue.filter((id): id is Id => typeof id === 'string' && enabledOptionIds.has(id)))];
      if (valid.length > 0) {
        merged[field.id] = valid;
      }
    }
  }

  return merged;
}

const builtinPatchEmptyCheck: Record<BuiltinRequiredFieldKey, (patch: WorkItemEditPatch) => boolean> = {
  assignee: (p) => p.assigneeId !== undefined && (p.assigneeId === null || p.assigneeId === ''),
  startDate: (p) => p.startDate !== undefined && (p.startDate === null || p.startDate === ''),
  dueDate: (p) => p.dueDate !== undefined && (p.dueDate === null || p.dueDate === ''),
  estimateDays: (p) => p.estimateDays !== undefined && (p.estimateDays === null || !Number.isFinite(p.estimateDays)),
  description: (p) => p.description !== undefined && p.description.trim().length === 0,
};

export function assertNoRequiredBuiltinCleared(
  required: readonly BuiltinRequiredFieldKey[],
  patch: WorkItemEditPatch,
): void {
  for (const key of required) {
    if (builtinPatchEmptyCheck[key](patch)) {
      throw new DomainError('invalid', `必填字段「${builtinRequiredFieldLabels[key]}」不能为空`);
    }
  }
}

export async function assertAllRequiredFieldsPresentInTx(
  client: PoolClient,
  projectId: Id,
  itemId: Id,
  builtinFields: Pick<WorkItemFields, 'assigneeId' | 'startDate' | 'dueDate' | 'estimateDays' | 'description'>,
): Promise<void> {
  const requiredBuiltin = await readRequiredBuiltinFieldsInTx(client, projectId);
  const missingBuiltin = getMissingBuiltinRequiredFields(requiredBuiltin, builtinFields).map(
    (key) => builtinRequiredFieldLabels[key],
  );

  const { rows: requiredCustom } = await client.query<{
    id: Id;
    name: string;
    fieldType: CustomFieldType;
  }>(
    `select id, name, field_type as "fieldType"
    from custom_fields
    where project_id=$1 and enabled=true and required=true
    order by position, id`,
    [projectId],
  );

  const missingCustom: string[] = [];
  if (requiredCustom.length > 0) {
    const { rows: valueRows } = await client.query<{ fieldId: Id; value: CustomFieldValue }>(
      `select field_id as "fieldId", value_json as "value"
      from work_item_field_values
      where project_id=$1 and item_id=$2 and field_id=any($3::uuid[])`,
      [projectId, itemId, requiredCustom.map((f) => f.id)],
    );
    const valuesByField = new Map(valueRows.map((row) => [row.fieldId, row.value]));
    for (const field of requiredCustom) {
      if (isCustomFieldValueEmpty(field.fieldType, valuesByField.get(field.id))) {
        missingCustom.push(field.name);
      }
    }
  }

  const missing = [...missingBuiltin, ...missingCustom];
  if (missing.length > 0) {
    throw new DomainError('invalid', `请填写必填字段：${missing.join('、')}`);
  }
}

export async function applyBulkCustomFieldInTx(
  client: PoolClient,
  projectId: Id,
  itemIds: readonly Id[],
  operation: BulkCustomFieldOperation,
): Promise<Id[]> {
  const uniqueItemIds = [...new Set(itemIds)];
  if (uniqueItemIds.length === 0) return [];

  const {
    rows: [fieldRow],
  } = await client.query<Omit<CustomFieldDef, 'options'> & { options: unknown }>(
    `select id, project_id as "projectId", name, field_type as "fieldType", options, position,
      show_in_table as "showInTable", show_in_board as "showInBoard", enabled, required
    from custom_fields
    where project_id=$1 and id=$2`,
    [projectId, operation.fieldId],
  );
  if (!fieldRow) {
    throw new DomainError('invalid', '自定义字段不存在或不属于当前项目');
  }
  const field: CustomFieldDef = {
    ...fieldRow,
    options: parseStoredOptions(fieldRow.options),
  };

  const probe = computeNextCustomFieldValue(field, null, operation);
  if (!probe.ok) {
    throw new DomainError('invalid', probe.error);
  }

  const { rows: valueRows } = await client.query<{ itemId: Id; value: CustomFieldValue }>(
    `select item_id as "itemId", value_json as "value"
    from work_item_field_values
    where project_id=$1 and field_id=$2 and item_id=any($3::uuid[])`,
    [projectId, field.id, uniqueItemIds],
  );
  const existingByItem = new Map<Id, CustomFieldValue>(valueRows.map((row) => [row.itemId, row.value]));

  const changedIds: Id[] = [];
  const upsertItemIds: Id[] = [];
  const upsertValuesJson: string[] = [];
  const deleteItemIds: Id[] = [];

  for (const itemId of uniqueItemIds) {
    const result = computeNextCustomFieldValue(field, existingByItem.get(itemId) ?? null, operation);
    if (!result.ok) {
      throw new DomainError('invalid', result.error);
    }
    if (!result.changed) continue;
    changedIds.push(itemId);
    if (result.next === null) {
      deleteItemIds.push(itemId);
    } else {
      upsertItemIds.push(itemId);
      upsertValuesJson.push(JSON.stringify(result.next));
    }
  }

  if (upsertItemIds.length > 0) {
    await client.query(
      `insert into work_item_field_values(project_id, item_id, field_id, value_json)
      select $1::uuid, u.item_id, $2::uuid, u.value_json
      from unnest($3::uuid[], $4::jsonb[]) as u(item_id, value_json)
      on conflict (item_id, field_id) do update set value_json = excluded.value_json`,
      [projectId, field.id, upsertItemIds, upsertValuesJson],
    );
  }

  if (deleteItemIds.length > 0) {
    await client.query(
      `delete from work_item_field_values
      where project_id=$1 and field_id=$2 and item_id=any($3::uuid[])`,
      [projectId, field.id, deleteItemIds],
    );
  }

  return changedIds;
}
