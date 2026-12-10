'use server';

import { z } from 'zod';
import { idSchema, parse, scopeSchema, type Id, type Scope } from '@/shared/contracts';
import {
  archiveItem,
  bulkReparentItems,
  bulkUpdateItems,
  bulkUpdateOperationSchema,
  bulkUpdateVersionsSchema,
  editItem,
  moveItems,
  restoreItem,
  type BulkUpdateOperation,
} from '@/server/work-items/commands';
import { customFieldPatchSchema, fieldsSchema, versionSchema, type CustomFieldPatch } from '@/shared/work-item-types';
import { withProtectedAction } from './session';

const errorText = {
  invalid: '输入无效，请选择可用的状态、范围或成员。',
  not_found: '项目或工作项不可见。',
  conflict: '工作项或迭代已变化，请刷新后重试。',
  forbidden: '无权操作。',
  unauthenticated: '请先登录。',
};
export type MutationResult = { ok: true; moved?: number; updated?: number } | { ok: false; error: string };

const editPatchSchema = fieldsSchema.partial().extend({
  customFields: customFieldPatchSchema.optional(),
});

export async function tableMutation(projectId: Id, raw: unknown): Promise<MutationResult> {
  return withProtectedAction(
    async (actor) => {
      const input = parse(
        z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('edit'), id: idSchema, version: versionSchema, patch: editPatchSchema }),
          z.object({ kind: z.literal('archive'), id: idSchema, version: versionSchema }),
          z.object({ kind: z.literal('restore'), id: idSchema, version: versionSchema, statusId: idSchema.optional() }),
          z.object({
            kind: z.literal('move'),
            ids: z.array(idSchema).max(1000),
            source: scopeSchema,
            target: scopeSchema,
          }),
          z.object({
            kind: z.literal('bulk-update'),
            ids: z.array(idSchema).min(1).max(1000),
            versions: bulkUpdateVersionsSchema.optional(),
            operation: bulkUpdateOperationSchema,
          }),
          z.object({
            kind: z.literal('bulk-reparent'),
            ids: z.array(idSchema).min(1).max(1000),
            versions: bulkUpdateVersionsSchema.optional(),
            parentId: idSchema.nullable(),
            syncScopeWithParent: z.boolean().optional(),
          }),
        ]),
        raw,
      );
      switch (input.kind) {
        case 'edit':
          await editItem(actor, projectId, input.id, input.version, input.patch);
          break;
        case 'archive':
          await archiveItem(actor, projectId, input.id, input.version);
          break;
        case 'restore':
          await restoreItem(actor, projectId, input.id, input.version, input.statusId);
          break;
        case 'move':
          return { ok: true, ...(await moveItems(actor, projectId, input)) };
        case 'bulk-update':
          return { ok: true, ...(await bulkUpdateItems(actor, projectId, input)) };
        case 'bulk-reparent':
          return { ok: true, ...(await bulkReparentItems(actor, projectId, input)) };
      }
      return { ok: true };
    },
    (error) => ({
      ok: false,
      error:
        (error.code === 'invalid' || error.code === 'conflict') && error.message !== error.code
          ? error.message
          : errorText[error.code],
    }),
  );
}

export type TableMutation = (
  operation:
    | {
        kind: 'edit';
        id: Id;
        version: number;
        patch: (z.input<typeof fieldsSchema> | Partial<z.input<typeof fieldsSchema>>) & {
          customFields?: CustomFieldPatch;
        };
      }
    | { kind: 'archive' | 'restore'; id: Id; version: number; statusId?: Id }
    | { kind: 'move'; ids: Id[]; source: Scope; target: Scope }
    | { kind: 'bulk-update'; ids: Id[]; versions?: Record<Id, number>; operation: BulkUpdateOperation }
    | {
        kind: 'bulk-reparent';
        ids: Id[];
        versions?: Record<Id, number>;
        parentId: Id | null;
        syncScopeWithParent?: boolean;
      },
) => Promise<MutationResult>;
