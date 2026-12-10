import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  DomainError,
  idSchema,
  parse,
  statusColorSchema,
  type Actor,
  type Id,
  type StatusColor,
} from '@/shared/contracts';
import {
  builtinRequiredFieldKeys,
  builtinRequiredFieldSchema,
  type BuiltinRequiredFieldKey,
} from '@/shared/work-item-types';
import { db } from '../db';
import { requireProject, withProjectWriteTx } from '../projects/access';
import {
  customFieldPatchSchema,
  customFieldTypeSchema,
  type CustomFieldDef,
  type CustomFieldOption,
  type CustomFieldPatch,
  type CustomFieldType,
  type CustomFieldValue,
} from './types';

export const MAX_ENABLED_CUSTOM_FIELDS = 15;

const customFieldColumns =
  'id,project_id as "projectId",name,field_type as "fieldType",options,position,show_in_table as "showInTable",show_in_board as "showInBoard",enabled,required';

const optionInputSchema = z.object({
  id: idSchema.optional(),
  label: z.string().trim().min(1).max(60),
  color: statusColorSchema.nullable().optional(),
  enabled: z.boolean().optional(),
});

const saveCustomFieldSchema = z.object({
  id: idSchema.optional(),
  name: z.string().trim().min(1).max(60),
  fieldType: customFieldTypeSchema.optional(),
  options: z.array(optionInputSchema).max(100).optional(),
  showInTable: z.boolean().optional(),
  showInBoard: z.boolean().optional(),
  enabled: z.boolean().optional(),
  required: z.boolean().optional(),
});

const directionSchema = z.enum(['up', 'down']);

type CustomFieldRow = Omit<CustomFieldDef, 'options'> & { options: unknown };

function parseStoredOptions(raw: unknown): CustomFieldOption[] {
  if (!Array.isArray(raw)) return [];
  const result: CustomFieldOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string' || typeof record.label !== 'string') continue;
    const color =
      record.color === null || record.color === undefined
        ? null
        : (statusColorSchema.safeParse(record.color).data ?? null);
    result.push({
      id: record.id,
      label: record.label,
      color,
      enabled: typeof record.enabled === 'boolean' ? record.enabled : true,
    });
  }
  return result;
}

function toCustomFieldDef(row: CustomFieldRow): CustomFieldDef {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    fieldType: row.fieldType,
    options: parseStoredOptions(row.options),
    position: row.position,
    showInTable: row.showInTable,
    showInBoard: row.showInBoard,
    enabled: row.enabled,
    required: row.required ?? false,
  };
}

async function assertEnabledFieldQuota(client: PoolClient, projectId: Id) {
  const {
    rows: [row],
  } = await client.query<{ count: number }>(
    'select count(*)::int as count from custom_fields where project_id=$1 and enabled=true',
    [projectId],
  );
  if ((row?.count ?? 0) >= MAX_ENABLED_CUSTOM_FIELDS) {
    throw new DomainError('conflict', `每个项目最多只能启用 ${MAX_ENABLED_CUSTOM_FIELDS} 个自定义字段`);
  }
}

async function listReferencedOptionIds(client: PoolClient, projectId: Id, fieldId: Id): Promise<Set<Id>> {
  const { rows } = await client.query<{ opt_id: Id }>(
    `select distinct opt_id from (
      select value_json #>> '{}' as opt_id
      from work_item_field_values
      where project_id=$1 and field_id=$2 and jsonb_typeof(value_json)='string'
      union all
      select jsonb_array_elements_text(value_json) as opt_id
      from work_item_field_values
      where project_id=$1 and field_id=$2 and jsonb_typeof(value_json)='array'
    ) refs`,
    [projectId, fieldId],
  );
  return new Set(rows.map((r) => r.opt_id));
}

function normalizeCreateOptions(
  fieldType: CustomFieldType,
  rawOptions?: Array<{ id?: Id; label: string; color?: StatusColor | null; enabled?: boolean }>,
): CustomFieldOption[] {
  if (fieldType === 'number') return [];
  const options = rawOptions ?? [];
  const seenIds = new Set<Id>();
  const normalized: CustomFieldOption[] = [];
  for (const opt of options) {
    const id = opt.id ?? randomUUID();
    if (seenIds.has(id)) throw new DomainError('invalid', '选项 ID 不能重复');
    seenIds.add(id);
    normalized.push({
      id,
      label: opt.label,
      color: opt.color ?? null,
      enabled: opt.enabled ?? true,
    });
  }
  return normalized;
}

function assertRequiredSelectOptions(
  enabled: boolean,
  required: boolean,
  fieldType: CustomFieldType,
  options: readonly CustomFieldOption[],
): void {
  if (enabled && required && fieldType !== 'number' && !options.some((opt) => opt.enabled)) {
    throw new DomainError('invalid', '选择类自定义字段开启必填时，至少需要保留 1 个启用选项');
  }
}

export async function listCustomFieldsRaw(projectId: Id): Promise<CustomFieldDef[]> {
  const { rows } = await db.query<CustomFieldRow>(
    `select ${customFieldColumns} from custom_fields where project_id=$1 order by position,id`,
    [projectId],
  );
  return rows.map(toCustomFieldDef);
}

export async function listCustomFields(actor: Actor, projectId: Id): Promise<CustomFieldDef[]> {
  await requireProject(actor, projectId, 'read');
  return listCustomFieldsRaw(projectId);
}

export async function saveRequiredBuiltinFields(
  actor: Actor,
  projectId: Id,
  raw: readonly BuiltinRequiredFieldKey[],
): Promise<BuiltinRequiredFieldKey[]> {
  const keys = parse(z.array(builtinRequiredFieldSchema).max(5), [...raw]);
  const selected = new Set(keys);
  const normalized = builtinRequiredFieldKeys.filter((key) => selected.has(key));
  return withProjectWriteTx(actor, projectId, 'admin', async (client) => {
    await client.query('update projects set required_builtin_fields=$2::text[] where id=$1', [projectId, normalized]);
    return normalized;
  });
}

export async function saveCustomField(
  actor: Actor,
  projectId: Id,
  raw: z.input<typeof saveCustomFieldSchema>,
): Promise<CustomFieldDef> {
  const input = parse(saveCustomFieldSchema, raw);
  return withProjectWriteTx(actor, projectId, 'admin', async (client) => {
    if (!input.id) {
      if (!input.fieldType) throw new DomainError('invalid', '请选择字段类型');
      const enabled = input.enabled ?? true;
      const required = enabled ? (input.required ?? false) : false;
      if (enabled) await assertEnabledFieldQuota(client, projectId);
      const options = normalizeCreateOptions(input.fieldType, input.options);
      assertRequiredSelectOptions(enabled, required, input.fieldType, options);
      const {
        rows: [row],
      } = await client.query<CustomFieldRow>(
        `insert into custom_fields(id,project_id,name,field_type,options,position,show_in_table,show_in_board,enabled,required)
        values ($1,$2,$3,$4,$5::jsonb,(select coalesce(max(position),0)+1 from custom_fields where project_id=$2),$6,$7,$8,$9)
        returning ${customFieldColumns}`,
        [
          randomUUID(),
          projectId,
          input.name,
          input.fieldType,
          JSON.stringify(options),
          input.showInTable ?? false,
          input.showInBoard ?? false,
          enabled,
          required,
        ],
      );
      return toCustomFieldDef(row);
    }

    const {
      rows: [existingRow],
    } = await client.query<CustomFieldRow>(
      `select ${customFieldColumns} from custom_fields where project_id=$1 and id=$2`,
      [projectId, input.id],
    );
    if (!existingRow) throw new DomainError('not_found');
    const existing = toCustomFieldDef(existingRow);

    if (input.fieldType !== undefined && input.fieldType !== existing.fieldType) {
      throw new DomainError('invalid', '字段类型创建后不可修改');
    }

    const nextEnabled = input.enabled ?? existing.enabled;
    const nextRequired = nextEnabled ? (input.required ?? existing.required) : false;
    if (!existing.enabled && nextEnabled) {
      await assertEnabledFieldQuota(client, projectId);
    }

    let nextOptions: CustomFieldOption[];
    if (existing.fieldType === 'number') {
      nextOptions = [];
    } else if (input.options === undefined) {
      nextOptions = existing.options;
    } else {
      const referencedIds = await listReferencedOptionIds(client, projectId, existing.id);
      const existingById = new Map(existing.options.map((opt) => [opt.id, opt]));
      const incomingIds = new Set<Id>();
      nextOptions = [];
      for (const opt of input.options) {
        const id = opt.id ?? randomUUID();
        if (incomingIds.has(id)) throw new DomainError('invalid', '选项 ID 不能重复');
        incomingIds.add(id);
        const prev = opt.id ? existingById.get(opt.id) : undefined;
        nextOptions.push({
          id,
          label: opt.label,
          color: opt.color !== undefined ? opt.color : (prev?.color ?? null),
          enabled: opt.enabled ?? prev?.enabled ?? true,
        });
      }
      for (const prev of existing.options) {
        if (!incomingIds.has(prev.id) && referencedIds.has(prev.id)) {
          nextOptions.push({ ...prev, enabled: false });
        }
      }
    }

    assertRequiredSelectOptions(nextEnabled, nextRequired, existing.fieldType, nextOptions);

    const {
      rows: [updated],
    } = await client.query<CustomFieldRow>(
      `update custom_fields
      set name=$3,options=$4::jsonb,show_in_table=$5,show_in_board=$6,enabled=$7,required=$8
      where project_id=$1 and id=$2
      returning ${customFieldColumns}`,
      [
        projectId,
        existing.id,
        input.name,
        JSON.stringify(nextOptions),
        input.showInTable ?? existing.showInTable,
        input.showInBoard ?? existing.showInBoard,
        nextEnabled,
        nextRequired,
      ],
    );
    return toCustomFieldDef(updated);
  });
}

export async function reorderCustomField(
  actor: Actor,
  projectId: Id,
  fieldId: Id,
  direction: 'up' | 'down',
): Promise<void> {
  const id = parse(idSchema, fieldId);
  const dir = parse(directionSchema, direction);
  return withProjectWriteTx(actor, projectId, 'admin', async (client) => {
    const all = (
      await client.query<{ id: Id; position: number }>(
        'select id,position from custom_fields where project_id=$1 order by position,id',
        [projectId],
      )
    ).rows;
    const index = all.findIndex((row) => row.id === id);
    if (index < 0) throw new DomainError('not_found');
    const other = all[index + (dir === 'up' ? -1 : 1)];
    if (other) {
      await client.query(
        'update custom_fields set position=case when id=$2 then $3::int else $4::int end where project_id=$1 and id in ($2,$5)',
        [projectId, id, other.position, all[index].position, other.id],
      );
    }
  });
}

export async function reorderCustomFields(
  actor: Actor,
  projectId: Id,
  orderedIds: readonly Id[],
): Promise<CustomFieldDef[]> {
  const normalizedIds = parse(z.array(idSchema), [...orderedIds]).map((id) => id.toLowerCase());
  return withProjectWriteTx(actor, projectId, 'admin', async (client) => {
    const { rows: existing } = await client.query<{ id: Id }>(
      'select id from custom_fields where project_id=$1 order by position,id',
      [projectId],
    );
    const existingSet = new Set(existing.map((row) => row.id));
    const uniqueIds = new Set(normalizedIds);
    if (
      normalizedIds.length !== existing.length ||
      uniqueIds.size !== existing.length ||
      normalizedIds.some((id) => !existingSet.has(id))
    ) {
      throw new DomainError('invalid', '自定义字段排序列表必须包含当前项目的全部字段且不能重复');
    }
    if (normalizedIds.length > 0) {
      await client.query(
        `update custom_fields as cf
        set position=ord.pos::int
        from unnest($2::uuid[]) with ordinality as ord(id,pos)
        where cf.project_id=$1 and cf.id=ord.id`,
        [projectId, normalizedIds],
      );
    }
    const { rows } = await client.query<CustomFieldRow>(
      `select ${customFieldColumns} from custom_fields where project_id=$1 order by position,id`,
      [projectId],
    );
    return rows.map(toCustomFieldDef);
  });
}

export async function loadItemFieldValuesRaw(
  projectId: Id,
  itemIds: readonly Id[],
): Promise<Map<Id, Record<Id, CustomFieldValue>>> {
  const map = new Map<Id, Record<Id, CustomFieldValue>>();
  if (itemIds.length === 0) return map;
  const ids = parse(z.array(idSchema), [...itemIds]);
  const { rows } = await db.query<{ itemId: Id; fieldId: Id; value: CustomFieldValue }>(
    `select item_id as "itemId",field_id as "fieldId",value_json as "value"
    from work_item_field_values
    where project_id=$1 and item_id=any($2::uuid[])`,
    [projectId, ids],
  );
  for (const row of rows) {
    let record = map.get(row.itemId);
    if (!record) {
      record = {};
      map.set(row.itemId, record);
    }
    record[row.fieldId] = row.value;
  }
  return map;
}

export async function loadItemFieldValues(
  actor: Actor,
  projectId: Id,
  itemIds: readonly Id[],
): Promise<Map<Id, Record<Id, CustomFieldValue>>> {
  await requireProject(actor, projectId, 'read');
  return loadItemFieldValuesRaw(projectId, itemIds);
}

function sameFieldValue(a: CustomFieldValue | null, b: CustomFieldValue | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => item === b[index]);
  }
  return a === b;
}

export async function applyCustomFieldPatchInTx(
  client: PoolClient,
  projectId: Id,
  itemId: Id,
  rawPatch: CustomFieldPatch,
): Promise<boolean> {
  const patch = parse(customFieldPatchSchema, rawPatch);
  const fieldIds = Object.keys(patch);
  if (fieldIds.length === 0) return false;

  const { rows: fieldRows } = await client.query<CustomFieldRow>(
    `select ${customFieldColumns} from custom_fields where project_id=$1 and id=any($2::uuid[])`,
    [projectId, fieldIds],
  );
  if (fieldRows.length !== fieldIds.length) {
    throw new DomainError('invalid', '自定义字段不存在或不属于当前项目');
  }
  const fieldsById = new Map(fieldRows.map(toCustomFieldDef).map((field) => [field.id, field]));

  const { rows: existingRows } = await client.query<{ fieldId: Id; value: CustomFieldValue }>(
    `select field_id as "fieldId",value_json as "value"
    from work_item_field_values
    where project_id=$1 and item_id=$2 and field_id=any($3::uuid[])`,
    [projectId, itemId, fieldIds],
  );
  const existingById = new Map<Id, CustomFieldValue>(existingRows.map((row) => [row.fieldId, row.value]));

  let changed = false;

  for (const [fieldId, rawValue] of Object.entries(patch)) {
    const field = fieldsById.get(fieldId);
    if (!field) throw new DomainError('invalid', '自定义字段不存在或不属于当前项目');
    if (!field.enabled) {
      throw new DomainError('invalid', `自定义字段「${field.name}」已停用，无法修改`);
    }

    const beforeValue: CustomFieldValue | null = existingById.get(fieldId) ?? null;
    let normalized: CustomFieldValue | null;

    if (rawValue === null) {
      normalized = null;
    } else if (field.fieldType === 'single_select') {
      if (typeof rawValue !== 'string') {
        throw new DomainError('invalid', `字段「${field.name}」仅支持单选选项`);
      }
      const option = field.options.find((opt) => opt.id === rawValue);
      if (!option) {
        throw new DomainError('invalid', `字段「${field.name}」中不存在所选选项`);
      }
      if (!option.enabled && beforeValue !== rawValue) {
        throw new DomainError('invalid', `字段「${field.name}」不能选择已停用的选项`);
      }
      normalized = rawValue;
    } else if (field.fieldType === 'multi_select') {
      if (!Array.isArray(rawValue)) {
        throw new DomainError('invalid', `字段「${field.name}」仅支持多选选项`);
      }
      const deduped = [...new Set(rawValue)];
      const beforeSet = new Set(Array.isArray(beforeValue) ? beforeValue : []);
      const optById = new Map(field.options.map((opt) => [opt.id, opt]));
      for (const optId of deduped) {
        const opt = optById.get(optId);
        if (!opt) {
          throw new DomainError('invalid', `字段「${field.name}」中不存在所选选项`);
        }
        if (!opt.enabled && !beforeSet.has(optId)) {
          throw new DomainError('invalid', `字段「${field.name}」不能新增已停用的选项`);
        }
      }
      normalized = deduped.length === 0 ? null : deduped;
    } else {
      if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
        throw new DomainError('invalid', `字段「${field.name}」仅支持有效数字`);
      }
      normalized = Object.is(rawValue, -0) ? 0 : rawValue;
    }
    if (field.required && normalized === null) {
      throw new DomainError('invalid', `必填字段「${field.name}」不能为空`);
    }

    if (!sameFieldValue(beforeValue, normalized)) {
      changed = true;
      if (normalized === null) {
        await client.query('delete from work_item_field_values where project_id=$1 and item_id=$2 and field_id=$3', [
          projectId,
          itemId,
          fieldId,
        ]);
      } else {
        await client.query(
          `insert into work_item_field_values(project_id,item_id,field_id,value_json)
          values ($1,$2,$3,$4::jsonb)
          on conflict (item_id,field_id) do update set value_json=excluded.value_json`,
          [projectId, itemId, fieldId, JSON.stringify(normalized)],
        );
      }
    }
  }

  return changed;
}
