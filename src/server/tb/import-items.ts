import type { PoolClient } from 'pg';
import type { Actor, Id, Scope } from '@/shared/contracts';
import { withProjectWriteTx } from '@/server/projects/access';
import { createItem, createItemInTx, editItemInTx, moveItemsInTx } from '@/server/work-items/commands';
import { requireScope } from '@/server/work-items/settings';
import { sameScope, type WorkItem, type WorkItemEditPatch } from '@/server/work-items/types';
import {
  prepareImportRows,
  type ImportFormat,
  type ImportMode,
  type ImportRowError,
  type PreparedRow,
} from './import-parse';
import { TbError } from './types';

export {
  planImportOrder,
  type ImportFormat,
  type ImportMode,
  type ImportOrderInput,
  type ImportRowError,
} from './import-parse';

function buildEditPatch(row: PreparedRow, resolvedParentId: Id | null | undefined): WorkItemEditPatch {
  return {
    ...(row.title !== undefined ? { title: row.title } : {}),
    ...(row.description !== undefined ? { description: row.description } : {}),
    ...(row.type !== undefined ? { type: row.type } : {}),
    ...(row.statusId !== undefined ? { statusId: row.statusId } : {}),
    ...(row.assigneeId !== undefined ? { assigneeId: row.assigneeId } : {}),
    ...(row.priority !== undefined ? { priority: row.priority } : {}),
    ...(row.startDate !== undefined ? { startDate: row.startDate } : {}),
    ...(row.dueDate !== undefined ? { dueDate: row.dueDate } : {}),
    ...(row.estimateDays !== undefined ? { estimateDays: row.estimateDays } : {}),
    ...(resolvedParentId !== undefined ? { parentId: resolvedParentId } : {}),
    ...(row.externalKey !== undefined ? { externalKey: row.externalKey } : {}),
    ...(row.externalUrl !== undefined ? { externalUrl: row.externalUrl } : {}),
    ...(row.customFields !== undefined ? { customFields: row.customFields } : {}),
  };
}

function buildCreateInput(row: PreparedRow, resolvedParentId: Id | null | undefined) {
  return {
    scope: row.scope,
    title: row.title!,
    ...(row.description !== undefined ? { description: row.description } : {}),
    ...(row.type !== undefined ? { type: row.type } : {}),
    ...(row.statusId !== undefined ? { statusId: row.statusId } : {}),
    ...(row.assigneeId !== undefined ? { assigneeId: row.assigneeId } : {}),
    ...(row.priority !== undefined ? { priority: row.priority } : {}),
    ...(row.startDate !== undefined ? { startDate: row.startDate } : {}),
    ...(row.dueDate !== undefined ? { dueDate: row.dueDate } : {}),
    ...(row.estimateDays !== undefined ? { estimateDays: row.estimateDays } : {}),
    ...(resolvedParentId !== undefined ? { parentId: resolvedParentId } : {}),
    ...(row.externalKey !== undefined ? { externalKey: row.externalKey } : {}),
    ...(row.externalUrl !== undefined ? { externalUrl: row.externalUrl } : {}),
    ...(row.customFields !== undefined ? { customFields: row.customFields } : {}),
  };
}

type ImportCommitResult = {
  row: number;
  ref?: string;
  action: 'create' | 'update';
  key: string;
  externalKey: string | null;
  item: WorkItem;
};

function toCommitResult(
  row: PreparedRow,
  projectCode: string,
  action: 'create' | 'update',
  item: WorkItem,
): ImportCommitResult {
  return {
    row: row.rowNumber,
    ref: row.ref,
    action,
    key: `${projectCode}-${item.number}`,
    externalKey: item.externalKey,
    item,
  };
}

async function applyImportUpdateRowInTx(
  client: PoolClient,
  actor: Actor,
  projectId: Id,
  row: PreparedRow,
  resolvedParentId: Id | null | undefined,
): Promise<WorkItem> {
  let item = await editItemInTx(
    client,
    actor,
    projectId,
    row.existing!.id,
    row.existing!.version,
    buildEditPatch(row, resolvedParentId),
  );
  if (row.scopeExplicit && !sameScope(item.scope, row.scope)) {
    await requireScope(projectId, row.scope, { sql: client, writable: true });
    const movedRes = await moveItemsInTx(client, actor, projectId, {
      ids: [item.id],
      source: item.scope,
      target: row.scope,
    });
    item = { ...item, scope: row.scope, version: item.version + (movedRes.moved > 0 ? 1 : 0) };
  }
  return item;
}

export async function runItemsImport(
  actor: Actor,
  project: { id: Id; code: string },
  options: {
    rawText: string;
    sourcePath: string;
    format: ImportFormat;
    mode: ImportMode;
    defaultScope: Scope;
    dryRun: boolean;
    continueOnError: boolean;
  },
) {
  const {
    total,
    prepared,
    ordered: executeOrder,
    errors: allErrors,
    allConflict,
  } = await prepareImportRows(actor, project, options);
  const toCreate = prepared.filter((r) => r.action === 'create').length;
  const toUpdate = prepared.filter((r) => r.action === 'update').length;

  if (options.dryRun) {
    if (allErrors.length > 0) {
      const code = allConflict ? 'CONFLICT' : 'INVALID_INPUT';
      const suffix = allErrors.length === 1 ? `：${allErrors[0]!.message}` : '';
      throw new TbError(code, `导入预检发现 ${allErrors.length} 处错误${suffix}`, {
        total,
        toCreate,
        toUpdate,
        errors: allErrors,
      });
    }
    return {
      dryRun: true,
      total,
      toCreate,
      toUpdate,
      errors: [] as ImportRowError[],
    };
  }

  if (allErrors.length > 0 && !options.continueOnError) {
    const code = allConflict ? 'CONFLICT' : 'INVALID_INPUT';
    const suffix = allErrors.length === 1 ? `：${allErrors[0]!.message}` : '';
    throw new TbError(code, `导入预检失败（${allErrors.length} 处错误），未写入任何数据${suffix}`, {
      total,
      toCreate,
      toUpdate,
      errors: allErrors,
    });
  }

  const createdByRef = new Map<string, Id>();

  if (!options.continueOnError) {
    const results = await withProjectWriteTx(actor, project.id, 'write', async (client) => {
      const committed: ImportCommitResult[] = [];
      for (const row of executeOrder) {
        const resolvedParentId = row.parentRef ? (createdByRef.get(row.parentRef) ?? null) : row.parentId;
        if (row.action === 'create') {
          const item = await createItemInTx(client, actor, project.id, buildCreateInput(row, resolvedParentId));
          if (row.ref) createdByRef.set(row.ref, item.id);
          committed.push(toCommitResult(row, project.code, 'create', item));
        } else {
          const item = await applyImportUpdateRowInTx(client, actor, project.id, row, resolvedParentId);
          if (row.ref) createdByRef.set(row.ref, item.id);
          committed.push(toCommitResult(row, project.code, 'update', item));
        }
      }
      return committed;
    });

    return {
      dryRun: false,
      total,
      created: results.filter((r) => r.action === 'create').length,
      updated: results.filter((r) => r.action === 'update').length,
      failed: [] as ImportRowError[],
      results,
    };
  }

  const succeeded: ImportCommitResult[] = [];
  const failed: ImportRowError[] = [...allErrors];
  for (const row of executeOrder) {
    try {
      let resolvedParentId: Id | null | undefined = row.parentId;
      if (row.parentRef) {
        const parentIdFromRef = createdByRef.get(row.parentRef);
        if (!parentIdFromRef) {
          throw new TbError('CONFLICT', `父任务 ref="${row.parentRef}" 未能成功创建，已跳过当前子任务`);
        }
        resolvedParentId = parentIdFromRef;
      }
      if (row.action === 'create') {
        const item = await createItem(actor, project.id, buildCreateInput(row, resolvedParentId));
        if (row.ref) createdByRef.set(row.ref, item.id);
        succeeded.push(toCommitResult(row, project.code, 'create', item));
      } else {
        const item = await withProjectWriteTx(actor, project.id, 'write', (client) =>
          applyImportUpdateRowInTx(client, actor, project.id, row, resolvedParentId),
        );
        if (row.ref) createdByRef.set(row.ref, item.id);
        succeeded.push(toCommitResult(row, project.code, 'update', item));
      }
    } catch (error) {
      failed.push({
        row: row.rowNumber,
        field: 'row',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    dryRun: false,
    total,
    created: succeeded.filter((r) => r.action === 'create').length,
    updated: succeeded.filter((r) => r.action === 'update').length,
    failed,
    results: succeeded,
  };
}
