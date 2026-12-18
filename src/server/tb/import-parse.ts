import type { Actor, Id, ItemType, Priority, Scope } from '@/shared/contracts';
import { isCustomFieldValueEmpty } from '@/shared/work-item-types';
import { getProject } from '@/server/projects/access';
import { listProjectItemTemplates } from '@/server/projects/item-templates';
import { assertNoRequiredBuiltinCleared } from '@/server/work-items/custom-field-mutations';
import { listCustomFields } from '@/server/work-items/custom-fields';
import { createItemSchema, editItemPatchSchema, sameScope, type CustomFieldPatch } from '@/server/work-items/types';
import { normalizeCsvRecord, parseCsv } from './csv';
import {
  assertScopeWritableFromCache,
  loadImportPreflightCache,
  parseImportExternalField,
  resolveAssigneeFromCache,
  resolveImportRowTarget,
  resolveScopeFromCache,
  validateImportRequiredFields,
} from './import-preflight';
import {
  parseItemTypeValue,
  parsePriorityValue,
  resolveCustomFieldPatch,
  resolveItemRef,
  resolveStatusRefFromList,
} from './resolve';
import { TbError, type TbErrorCode } from './types';

export const MAX_IMPORT_ROWS = 1000;

export type ImportMode = 'upsert' | 'create-only' | 'update-only';
export type ImportFormat = 'auto' | 'json' | 'csv';

export type ImportRowError = {
  row: number;
  field: string;
  message: string;
};

export type ImportOrderInput = {
  rowNumber: number;
  ref?: string;
  parentRef?: string;
};

export type PreparedRow = {
  rowNumber: number;
  ref?: string;
  parentRef?: string;
  action: 'create' | 'update';
  existing?: {
    id: Id;
    number: number;
    version: number;
    scope: Scope;
    startDate: string | null;
    dueDate: string | null;
    hasActiveChildren: boolean;
  };
  scope: Scope;
  scopeExplicit: boolean;
  title?: string;
  description?: string;
  type?: ItemType;
  statusId?: Id;
  assigneeId?: Id | null;
  priority?: Priority;
  startDate?: string | null;
  dueDate?: string | null;
  estimateDays?: number | null;
  parentId?: Id | null;
  externalKey?: string | null;
  externalUrl?: string | null;
  customFields?: CustomFieldPatch;
};

export function planImportOrder<T extends ImportOrderInput>(
  rows: readonly T[],
): { ordered: T[]; errors: ImportRowError[] } {
  const errors: ImportRowError[] = [];
  const invalidRows = new Set<number>();
  const byRef = new Map<string, T>();
  for (const row of rows) {
    if (!row.ref) continue;
    if (byRef.has(row.ref)) {
      errors.push({ row: row.rowNumber, field: 'ref', message: `重复的 ref：${row.ref}` });
      invalidRows.add(row.rowNumber);
    } else {
      byRef.set(row.ref, row);
    }
  }

  for (const row of rows) {
    if (row.parentRef && !byRef.has(row.parentRef)) {
      errors.push({ row: row.rowNumber, field: 'parentRef', message: `找不到引用的 parentRef：${row.parentRef}` });
      invalidRows.add(row.rowNumber);
    }
  }

  const state = new Map<number, 'visiting' | 'visited' | 'failed'>();
  const ordered: T[] = [];

  const visit = (row: T): boolean => {
    if (invalidRows.has(row.rowNumber)) {
      state.set(row.rowNumber, 'failed');
      return false;
    }
    const current = state.get(row.rowNumber);
    if (current === 'visited') return true;
    if (current === 'failed') return false;
    if (current === 'visiting') {
      errors.push({
        row: row.rowNumber,
        field: 'parentRef',
        message: `检测到 parentRef 循环依赖（ref=${row.ref ?? row.rowNumber}）`,
      });
      state.set(row.rowNumber, 'failed');
      return false;
    }
    state.set(row.rowNumber, 'visiting');
    if (row.parentRef) {
      const parent = byRef.get(row.parentRef);
      if (!parent || !visit(parent)) {
        errors.push({
          row: row.rowNumber,
          field: 'parentRef',
          message: `上游父任务 parentRef="${row.parentRef}" 存在拓扑错误`,
        });
        state.set(row.rowNumber, 'failed');
        return false;
      }
    }
    state.set(row.rowNumber, 'visited');
    ordered.push(row);
    return true;
  };

  for (const row of rows) visit(row);
  return { ordered, errors };
}

function parseRawRows(
  rawText: string,
  format: ImportFormat,
  sourcePath: string,
): { rows: Record<string, unknown>[]; effectiveFormat: 'json' | 'csv' } {
  const cleanText = rawText.replace(/^\uFEFF/, '');
  const trimmedStart = cleanText.trimStart();
  const effectiveFormat: 'json' | 'csv' =
    format !== 'auto'
      ? format
      : sourcePath.toLowerCase().endsWith('.csv')
        ? 'csv'
        : trimmedStart.startsWith('[') || trimmedStart.startsWith('{')
          ? 'json'
          : 'csv';

  if (effectiveFormat === 'csv') {
    const rows = parseCsv(cleanText).map(normalizeCsvRecord);
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new TbError('INVALID_INPUT', `单次导入最多支持 ${MAX_IMPORT_ROWS} 行，当前为 ${rows.length} 行`);
    }
    return { rows, effectiveFormat };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleanText);
  } catch (error) {
    throw new TbError(
      'INVALID_INPUT',
      `JSON 导入文件解析失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const rawList: unknown[] | null = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
      ? (parsed as { items: unknown[] }).items
      : null;
  if (!rawList) {
    throw new TbError('INVALID_INPUT', 'JSON 导入内容必须是数组或包含 items 数组的对象');
  }
  if (rawList.length > MAX_IMPORT_ROWS) {
    throw new TbError('INVALID_INPUT', `单次导入最多支持 ${MAX_IMPORT_ROWS} 行，当前为 ${rawList.length} 行`);
  }
  for (let idx = 0; idx < rawList.length; idx += 1) {
    const item = rawList[idx];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new TbError('INVALID_INPUT', `第 ${idx + 1} 行导入记录必须是 JSON 对象`);
    }
  }
  return { rows: rawList as Record<string, unknown>[], effectiveFormat };
}

function parseOptionalNumber(raw: unknown): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n) || n < 0) throw new TbError('INVALID_INPUT', `预估人天必须是非负数字：${String(raw)}`);
  return n;
}

export async function prepareImportRows(
  actor: Actor,
  project: { id: Id; code: string },
  options: {
    rawText: string;
    sourcePath: string;
    format: ImportFormat;
    mode: ImportMode;
    defaultScope: Scope;
  },
): Promise<{
  total: number;
  effectiveFormat: 'json' | 'csv';
  prepared: PreparedRow[];
  ordered: PreparedRow[];
  errors: ImportRowError[];
  allConflict: boolean;
}> {
  const { rows: rawRows, effectiveFormat } = parseRawRows(options.rawText, options.format, options.sourcePath);
  const candidateExternalKeys: string[] = [];
  for (const raw of rawRows) {
    const rawKey = Object.hasOwn(raw, 'externalKey') ? raw.externalKey : raw.external_key;
    if (typeof rawKey === 'string') {
      const trimmed = rawKey.trim();
      if (trimmed) candidateExternalKeys.push(trimmed);
    }
  }
  const [projectMeta, defs, itemTemplates, preflightCache] = await Promise.all([
    getProject(actor, project.id),
    listCustomFields(actor, project.id),
    listProjectItemTemplates(actor, project.id),
    loadImportPreflightCache(actor, project.id, candidateExternalKeys),
  ]);
  const requiredBuiltinFields = projectMeta.requiredBuiltinFields;
  const defsById = new Map(defs.map((d) => [d.id, d]));
  const requiredCustomFields = defs.filter((d) => d.enabled && d.required);
  const preflightErrors: ImportRowError[] = [];
  const preflightCodes: TbErrorCode[] = [];
  const seenExternalKeys = new Map<string, number>();
  const seenExistingItemIds = new Map<Id, number>();
  const prepared: PreparedRow[] = [];

  for (let i = 0; i < rawRows.length; i += 1) {
    const rowNumber = i + 1;
    const raw = rawRows[i]!;
    try {
      const ref = typeof raw.ref === 'string' && raw.ref.trim() ? raw.ref.trim() : undefined;
      const parentRef = typeof raw.parentRef === 'string' && raw.parentRef.trim() ? raw.parentRef.trim() : undefined;
      const itemKey =
        typeof raw.id === 'string' && raw.id.trim()
          ? raw.id.trim()
          : typeof raw.key === 'string' && raw.key.trim()
            ? raw.key.trim()
            : raw.number !== undefined && raw.number !== null && String(raw.number).trim() !== ''
              ? String(raw.number).trim()
              : undefined;

      const externalKey = parseImportExternalField(raw, 'externalKey', 'external_key', 'externalKey');
      const externalUrl = parseImportExternalField(raw, 'externalUrl', 'external_url', 'externalUrl');
      const nonEmptyExternalKey = typeof externalKey === 'string' ? externalKey : undefined;
      if (nonEmptyExternalKey) {
        const prevRow = seenExternalKeys.get(nonEmptyExternalKey);
        if (prevRow !== undefined) {
          throw new TbError(
            'INVALID_INPUT',
            `批次内存在重复的外部编号 "${nonEmptyExternalKey}"（首次出现在第 ${prevRow} 行）`,
          );
        }
        seenExternalKeys.set(nonEmptyExternalKey, rowNumber);
      }

      const { action, existing } = await resolveImportRowTarget(
        actor,
        project,
        options.mode,
        itemKey,
        nonEmptyExternalKey,
        preflightCache,
      );
      if (existing) {
        const prevRow = seenExistingItemIds.get(existing.id);
        if (prevRow !== undefined) {
          throw new TbError(
            'CONFLICT',
            `批次内重复更新同一工作项 ${project.code}-${existing.number}（首次出现在第 ${prevRow} 行）`,
          );
        }
        seenExistingItemIds.set(existing.id, rowNumber);
      }

      const title = typeof raw.title === 'string' ? raw.title.trim() : undefined;
      if (action === 'create' && !title) {
        throw new TbError('INVALID_INPUT', '新建工作项缺少标题 title');
      }

      const rawScope =
        typeof raw.scope === 'string' ? raw.scope : typeof raw.iteration === 'string' ? raw.iteration : undefined;
      const scopeExplicit = Boolean(rawScope && rawScope.trim());
      const scope = scopeExplicit
        ? resolveScopeFromCache(preflightCache, rawScope)
        : (existing?.scope ?? options.defaultScope);

      if (action === 'create' || (scopeExplicit && existing && !sameScope(existing.scope, scope))) {
        assertScopeWritableFromCache(preflightCache, scope);
      }

      const type =
        raw.type !== undefined && String(raw.type).trim() !== '' ? parseItemTypeValue(String(raw.type)) : undefined;
      const statusId =
        raw.status !== undefined && String(raw.status).trim() !== ''
          ? resolveStatusRefFromList(preflightCache.statuses, String(raw.status), { itemType: type }).id
          : undefined;
      const assigneeId =
        raw.assignee !== undefined
          ? raw.assignee === null
            ? null
            : resolveAssigneeFromCache(preflightCache, String(raw.assignee))
          : undefined;
      const priority =
        raw.priority !== undefined && String(raw.priority).trim() !== ''
          ? parsePriorityValue(String(raw.priority))
          : undefined;
      const startDate =
        raw.startDate !== undefined
          ? raw.startDate === null || String(raw.startDate).trim() === ''
            ? null
            : String(raw.startDate).trim()
          : undefined;
      const dueDate =
        raw.dueDate !== undefined
          ? raw.dueDate === null || String(raw.dueDate).trim() === ''
            ? null
            : String(raw.dueDate).trim()
          : undefined;
      const parsedEstimateDays = parseOptionalNumber(raw.estimateDays);
      const skipRolledUpEstimate = Boolean(
        existing?.hasActiveChildren && (effectiveFormat === 'csv' || raw.estimateRolledUp === true),
      );
      const estimateDays = skipRolledUpEstimate ? undefined : parsedEstimateDays;
      const description = raw.description !== undefined ? String(raw.description ?? '') : undefined;

      let parentId: Id | null | undefined;
      if (!parentRef && raw.parent !== undefined) {
        const pStr = raw.parent === null ? '' : String(raw.parent).trim();
        parentId =
          !pStr || pStr.toLowerCase() === 'none' ? null : (await resolveItemRef(project.id, project.code, pStr)).id;
      }

      const rawFields =
        (raw.customFields as Record<string, unknown> | undefined) ??
        (raw.fields as Record<string, unknown> | undefined);
      const customFields = rawFields
        ? await resolveCustomFieldPatch(actor, project.id, rawFields, { defs })
        : undefined;

      const schemaPayload = {
        ...(title !== undefined ? { title } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(type !== undefined ? { type } : {}),
        ...(statusId !== undefined ? { statusId } : {}),
        ...(assigneeId !== undefined ? { assigneeId } : {}),
        ...(priority !== undefined ? { priority } : {}),
        ...(startDate !== undefined ? { startDate } : {}),
        ...(dueDate !== undefined ? { dueDate } : {}),
        ...(estimateDays !== undefined ? { estimateDays } : {}),
        ...(parentId !== undefined ? { parentId } : {}),
        ...(externalKey !== undefined ? { externalKey } : {}),
        ...(externalUrl !== undefined ? { externalUrl } : {}),
        ...(customFields !== undefined ? { customFields } : {}),
      };
      const checked =
        action === 'create'
          ? createItemSchema.safeParse({ scope, ...schemaPayload })
          : editItemPatchSchema.safeParse(schemaPayload);
      if (!checked.success) {
        throw new TbError(
          'INVALID_INPUT',
          checked.error.issues.map((issue) => `${issue.path.join('.') || 'row'}: ${issue.message}`).join('; '),
        );
      }

      const effectiveStartDate = startDate === undefined ? (existing?.startDate ?? null) : startDate;
      const effectiveDueDate = dueDate === undefined ? (existing?.dueDate ?? null) : dueDate;
      if (effectiveStartDate && effectiveDueDate && effectiveStartDate > effectiveDueDate) {
        throw new TbError('INVALID_INPUT', '开始日期不能晚于截止日期');
      }

      if (customFields) {
        for (const [fieldId, val] of Object.entries(customFields)) {
          const def = defsById.get(fieldId);
          if (!def || !def.enabled) {
            throw new TbError('INVALID_INPUT', `自定义字段「${def?.name ?? fieldId}」已停用，无法修改`);
          }
          if (def.required && isCustomFieldValueEmpty(def.fieldType, val)) {
            throw new TbError('INVALID_INPUT', `必填字段「${def.name}」不能为空`);
          }
        }
      }

      if (action === 'update') {
        assertNoRequiredBuiltinCleared(requiredBuiltinFields, {
          ...(assigneeId !== undefined ? { assigneeId } : {}),
          ...(startDate !== undefined ? { startDate } : {}),
          ...(dueDate !== undefined ? { dueDate } : {}),
          ...(estimateDays !== undefined ? { estimateDays } : {}),
          ...(description !== undefined ? { description } : {}),
        });
      }

      prepared.push({
        rowNumber,
        ref,
        parentRef,
        action,
        existing,
        scope,
        scopeExplicit,
        title,
        description,
        type,
        statusId,
        assigneeId,
        priority,
        startDate,
        dueDate,
        estimateDays,
        parentId,
        externalKey,
        externalUrl,
        customFields,
      });
    } catch (error) {
      preflightCodes.push(error instanceof TbError ? error.code : 'INVALID_INPUT');
      preflightErrors.push({
        row: rowNumber,
        field: error instanceof TbError && error.code === 'CONFLICT' ? 'externalKey' : 'row',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const topo = planImportOrder(prepared);
  const requiredCheck = await validateImportRequiredFields(project.id, topo.ordered, {
    requiredBuiltinFields,
    requiredCustomFields,
    itemTemplates,
  });

  return {
    total: rawRows.length,
    effectiveFormat,
    prepared: requiredCheck.validOrdered,
    ordered: requiredCheck.validOrdered,
    errors: [...preflightErrors, ...topo.errors, ...requiredCheck.errors],
    allConflict:
      preflightErrors.length > 0 &&
      topo.errors.length === 0 &&
      requiredCheck.errors.length === 0 &&
      preflightCodes.every((code) => code === 'CONFLICT'),
  };
}
