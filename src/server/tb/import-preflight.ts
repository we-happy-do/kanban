import { DomainError, type Actor, type Id, type Scope } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import {
  builtinRequiredFieldLabels,
  getMissingBuiltinRequiredFields,
  isCustomFieldValueEmpty,
  type BuiltinRequiredFieldKey,
  type CustomFieldDef,
  type CustomFieldValue,
} from '@/shared/work-item-types';
import { db } from '@/server/db';
import { getItem } from '@/server/work-items/commands';
import { loadItemFieldValuesRaw } from '@/server/work-items/custom-fields';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import type { CustomFieldPatch, Iteration, Status } from '@/server/work-items/types';
import type { ImportMode, ImportRowError, PreparedRow } from './import-parse';
import { buildAssignableMemberCandidates, resolveFromCandidates, resolveItemRef, type Candidate } from './resolve';
import { TbError } from './types';

type CachedExternalItem = {
  id: Id;
  number: number;
  version: number;
  iterationId: Id | null;
  startDate: string | null;
  dueDate: string | null;
  archivedAt: Date | null;
  hasActiveChildren: boolean;
  externalKey: string;
};

export type ImportPreflightCache = {
  iterations: Iteration[];
  iterationById: Map<Id, Iteration>;
  iterationCandidates: Candidate<Iteration>[];
  statuses: Status[];
  assigneeCandidates: Candidate<Id>[];
  existingByExternalKey: Map<string, CachedExternalItem>;
};

export async function loadImportPreflightCache(
  actor: Actor,
  projectId: Id,
  externalKeys: readonly string[],
): Promise<ImportPreflightCache> {
  const uniqueExternalKeys = [...new Set(externalKeys.filter((k) => k.length > 0 && !k.includes('\u0000')))];
  const [iterations, statuses, assigneeCandidates, extRows] = await Promise.all([
    listIterations(actor, projectId),
    listStatuses(actor, projectId),
    buildAssignableMemberCandidates(actor, projectId),
    uniqueExternalKeys.length > 0
      ? db.query<CachedExternalItem>(
          `select w.id,
                  w.number,
                  w.version,
                  w.iteration_id as "iterationId",
                  to_char(w.start_date, 'YYYY-MM-DD') as "startDate",
                  to_char(w.due_date, 'YYYY-MM-DD') as "dueDate",
                  w.archived_at as "archivedAt",
                  w.external_key as "externalKey",
                  exists(
                    select 1 from work_items c
                    where c.project_id = w.project_id and c.parent_id = w.id and c.archived_at is null
                  ) as "hasActiveChildren"
           from work_items w
           where w.project_id = $1 and w.external_key = any($2::text[])`,
          [projectId, uniqueExternalKeys],
        )
      : Promise.resolve({ rows: [] as CachedExternalItem[] }),
  ]);

  return {
    iterations,
    iterationById: new Map(iterations.map((iter) => [iter.id, iter])),
    iterationCandidates: iterations.map((iter) => ({
      id: iter.id,
      label: iter.name,
      aliases: [iter.name],
      value: iter,
    })),
    statuses,
    assigneeCandidates,
    existingByExternalKey: new Map(extRows.rows.map((row) => [row.externalKey, row])),
  };
}

export function resolveScopeFromCache(cache: ImportPreflightCache, ref?: string): Scope {
  if (!ref || !ref.trim() || ref.trim().toLowerCase() === 'backlog' || ref.trim() === '需求池') {
    return { kind: 'backlog' };
  }
  const iter = resolveFromCandidates('迭代', ref, cache.iterationCandidates).value!;
  return { kind: 'iteration', iterationId: iter.id };
}

export function assertScopeWritableFromCache(cache: ImportPreflightCache, scope: Scope): void {
  if (scope.kind === 'backlog') return;
  const iter = cache.iterationById.get(scope.iterationId);
  if (!iter) throw new DomainError('not_found');
  if (iter.archivedAt) throw new DomainError('conflict');
}

export function resolveAssigneeFromCache(cache: ImportPreflightCache, ref: string): Id | null {
  const trimmed = ref.trim();
  const lowered = trimmed.toLowerCase();
  if (!trimmed || lowered === 'none' || lowered === 'unassigned' || lowered === 'null' || trimmed === '未分配') {
    return null;
  }
  return resolveFromCandidates('负责人', trimmed, cache.assigneeCandidates, { caseInsensitive: true }).value!;
}

export function parseImportExternalField(
  raw: Record<string, unknown>,
  camelKey: string,
  snakeKey: string,
  label: string,
): string | null | undefined {
  const hasCamel = Object.hasOwn(raw, camelKey);
  const hasSnake = Object.hasOwn(raw, snakeKey);
  if (!hasCamel && !hasSnake) return undefined;
  const val = hasCamel ? raw[camelKey] : raw[snakeKey];
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (typeof val !== 'string') {
    throw new TbError('INVALID_INPUT', `${label}必须是字符串或 null`);
  }
  const trimmed = val.trim();
  if (trimmed.includes('\u0000')) {
    throw new TbError('INVALID_INPUT', `${label}包含非法空字节`);
  }
  return trimmed === '' ? null : trimmed;
}

async function loadExistingRowMeta(
  actor: Actor,
  project: { id: Id; code: string },
  itemId: Id,
): Promise<NonNullable<PreparedRow['existing']>> {
  const item = await getItem(actor, project.id, itemId);
  if (item.archivedAt) {
    throw new TbError('CONFLICT', `工作项 ${project.code}-${item.number} 已归档，请先恢复后再更新`);
  }
  const childRes = await db.query(
    'select 1 from work_items where project_id=$1 and parent_id=$2 and archived_at is null limit 1',
    [project.id, item.id],
  );
  return {
    id: item.id,
    number: item.number,
    version: item.version,
    scope: item.scope,
    startDate: item.startDate,
    dueDate: item.dueDate,
    hasActiveChildren: Boolean(childRes.rowCount),
  };
}

function toExistingRowMetaFromCached(row: CachedExternalItem): NonNullable<PreparedRow['existing']> {
  return {
    id: row.id,
    number: row.number,
    version: row.version,
    scope: row.iterationId ? { kind: 'iteration', iterationId: row.iterationId } : { kind: 'backlog' },
    startDate: row.startDate,
    dueDate: row.dueDate,
    hasActiveChildren: Boolean(row.hasActiveChildren),
  };
}

export async function resolveImportRowTarget(
  actor: Actor,
  project: { id: Id; code: string },
  mode: ImportMode,
  itemKey: string | undefined,
  nonEmptyExternalKey: string | undefined,
  cache?: ImportPreflightCache,
): Promise<{ action: 'create' | 'update'; existing?: PreparedRow['existing'] }> {
  if (itemKey) {
    if (mode === 'create-only') {
      throw new TbError('INVALID_INPUT', 'create-only 模式下不允许包含已有编号/id');
    }
    const refObj = await resolveItemRef(project.id, project.code, itemKey);
    const existing = await loadExistingRowMeta(actor, project, refObj.id);
    if (nonEmptyExternalKey) {
      const holder = cache
        ? cache.existingByExternalKey.get(nonEmptyExternalKey)
        : (
            await db.query<{ id: Id; number: number; archivedAt: Date | null }>(
              'select id, number, archived_at as "archivedAt" from work_items where project_id=$1 and external_key=$2',
              [project.id, nonEmptyExternalKey],
            )
          ).rows[0];
      if (holder && holder.id !== existing.id) {
        const archivedSuffix = holder.archivedAt ? '（已归档）' : '';
        throw new TbError(
          'CONFLICT',
          `外部编号 "${nonEmptyExternalKey}" 已被工作项 ${project.code}-${holder.number}${archivedSuffix} 占用`,
        );
      }
    }
    return { action: 'update', existing };
  }
  if (nonEmptyExternalKey) {
    const cachedMatch = cache?.existingByExternalKey.get(nonEmptyExternalKey);
    const extMatch =
      cachedMatch ??
      (cache
        ? undefined
        : (
            await db.query<{ id: Id; archivedAt: Date | null; number: number }>(
              'select id, archived_at as "archivedAt", number from work_items where project_id=$1 and external_key=$2',
              [project.id, nonEmptyExternalKey],
            )
          ).rows[0]);
    if (extMatch?.archivedAt) {
      throw new TbError(
        'CONFLICT',
        `外部编号 "${nonEmptyExternalKey}" 对应的工作项 ${project.code}-${extMatch.number} 已归档，请先恢复或更换编号`,
      );
    }
    if (extMatch) {
      if (mode === 'create-only') {
        throw new TbError('INVALID_INPUT', `create-only 模式下不允许更新已存在的外部编号 "${nonEmptyExternalKey}"`);
      }
      const existing = cachedMatch
        ? toExistingRowMetaFromCached(cachedMatch)
        : await loadExistingRowMeta(actor, project, extMatch.id);
      return { action: 'update', existing };
    }
    if (mode === 'update-only') {
      throw new TbError('NOT_FOUND', `update-only 模式下找不到外部编号 "${nonEmptyExternalKey}" 对应的工作项`);
    }
    return { action: 'create' };
  }
  if (mode === 'update-only') {
    throw new TbError('INVALID_INPUT', 'update-only 模式下每行必须提供 id / key / number 或 externalKey');
  }
  return { action: 'create' };
}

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
