import type { Actor, Id, ItemType, Priority, Scope } from '@/shared/contracts';
import { isCustomFieldValueEmpty } from '@/shared/work-item-types';
import { db } from '@/server/db';
import { getProject } from '@/server/projects/access';
import { listProjectItemTemplates } from '@/server/projects/item-templates';
import { getItem } from '@/server/work-items/commands';
import { assertNoRequiredBuiltinCleared } from '@/server/work-items/custom-field-mutations';
import { listCustomFields } from '@/server/work-items/custom-fields';
import { requireScope } from '@/server/work-items/settings';
import { createItemSchema, editItemPatchSchema, sameScope, type CustomFieldPatch } from '@/server/work-items/types';
import { normalizeCsvRecord, parseCsv } from './csv';
import { validateImportRequiredFields } from './import-preflight';
import {
  parseItemTypeValue,
  parsePriorityValue,
  resolveAssigneeRef,
  resolveCustomFieldPatch,
  resolveItemRef,
  resolveScopeRef,
  resolveStatusRef,
} from './resolve';
import { TbError } from './types';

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
  const effectiveFormat: 'json' | 'csv' =
    format !== 'auto'
      ? format
      : sourcePath.toLowerCase().endsWith('.csv')
        ? 'csv'
        : rawText.trimStart().startsWith('[') || rawText.trimStart().startsWith('{')
          ? 'json'
          : 'csv';

  if (effectiveFormat === 'csv') {
    return { rows: parseCsv(rawText).map(normalizeCsvRecord), effectiveFormat };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new TbError(
      'INVALID_INPUT',
      `JSON 导入文件解析失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (Array.isArray(parsed)) return { rows: parsed as Record<string, unknown>[], effectiveFormat };
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)) {
    return { rows: (parsed as { items: Record<string, unknown>[] }).items, effectiveFormat };
  }
  throw new TbError('INVALID_INPUT', 'JSON 导入内容必须是数组或包含 items 数组的对象');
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
}> {
  const { rows: rawRows, effectiveFormat } = parseRawRows(options.rawText, options.format, options.sourcePath);
  const [projectMeta, defs, itemTemplates] = await Promise.all([
    getProject(actor, project.id),
    listCustomFields(actor, project.id),
    listProjectItemTemplates(actor, project.id),
  ]);
  const requiredBuiltinFields = projectMeta.requiredBuiltinFields;
  const defsById = new Map(defs.map((d) => [d.id, d]));
  const requiredCustomFields = defs.filter((d) => d.enabled && d.required);
  const preflightErrors: ImportRowError[] = [];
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

      let action: 'create' | 'update' = itemKey ? 'update' : 'create';
      if (options.mode === 'create-only') {
        if (itemKey) {
          throw new TbError('INVALID_INPUT', 'create-only 模式下不允许包含已有编号/id');
        }
        action = 'create';
      } else if (options.mode === 'update-only' && !itemKey) {
        throw new TbError('INVALID_INPUT', 'update-only 模式下每行必须提供 id / key / number');
      }

      let existing: PreparedRow['existing'];
      if (action === 'update' && itemKey) {
        const refObj = await resolveItemRef(project.id, project.code, itemKey);
        const item = await getItem(actor, project.id, refObj.id);
        const childRes = await db.query(
          'select 1 from work_items where project_id=$1 and parent_id=$2 and archived_at is null limit 1',
          [project.id, item.id],
        );
        existing = {
          id: item.id,
          number: item.number,
          version: item.version,
          scope: item.scope,
          startDate: item.startDate,
          dueDate: item.dueDate,
          hasActiveChildren: Boolean(childRes.rowCount),
        };
      }

      const title = typeof raw.title === 'string' ? raw.title.trim() : undefined;
      if (action === 'create' && !title) {
        throw new TbError('INVALID_INPUT', '新建工作项缺少标题 title');
      }

      const rawScope =
        typeof raw.scope === 'string' ? raw.scope : typeof raw.iteration === 'string' ? raw.iteration : undefined;
      const scopeExplicit = Boolean(rawScope && rawScope.trim());
      const scope = scopeExplicit
        ? await resolveScopeRef(actor, project.id, rawScope)
        : (existing?.scope ?? options.defaultScope);

      if (action === 'create' || (scopeExplicit && existing && !sameScope(existing.scope, scope))) {
        await requireScope(project.id, scope, { writable: true });
      }

      const type =
        raw.type !== undefined && String(raw.type).trim() !== '' ? parseItemTypeValue(String(raw.type)) : undefined;
      const statusId =
        raw.status !== undefined && String(raw.status).trim() !== ''
          ? (await resolveStatusRef(actor, project.id, String(raw.status), { itemType: type })).id
          : undefined;
      const assigneeId =
        raw.assignee !== undefined
          ? raw.assignee === null
            ? null
            : await resolveAssigneeRef(actor, project.id, String(raw.assignee))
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
        customFields,
      });
    } catch (error) {
      preflightErrors.push({
        row: rowNumber,
        field: 'row',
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
  };
}
