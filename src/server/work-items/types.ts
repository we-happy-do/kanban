import { idSchema, scopeSchema, type Id, type Scope } from '@/shared/contracts';
import {
  customFieldPatchSchema,
  customFieldTypeSchema,
  customFieldValueSchema,
  fieldsSchema,
  sameScope,
  versionSchema,
  type CustomFieldDef,
  type CustomFieldOption,
  type CustomFieldPatch,
  type CustomFieldType,
  type CustomFieldValue,
  type ItemProgress,
  type Iteration,
  type Status,
  type WorkItem,
  type WorkItemEditPatch,
  type WorkItemFields,
} from '@/shared/work-item-types';

export {
  customFieldPatchSchema,
  customFieldTypeSchema,
  customFieldValueSchema,
  fieldsSchema,
  sameScope,
  versionSchema,
  type CustomFieldDef,
  type CustomFieldOption,
  type CustomFieldPatch,
  type CustomFieldType,
  type CustomFieldValue,
  type ItemProgress,
  type Iteration,
  type Status,
  type WorkItem,
  type WorkItemEditPatch,
  type WorkItemFields,
};

export const createItemSchema = fieldsSchema
  .partial()
  .required({ title: true })
  .extend({ scope: scopeSchema, parentId: idSchema.nullable().optional() });
export const editItemPatchSchema = fieldsSchema.partial().extend({
  parentId: idSchema.nullable().optional(),
  customFields: customFieldPatchSchema.optional(),
});

export const workItemSelect = `w.id,w.project_id as "projectId",w.number,w.title,w.description,w.type,w.status_id as "statusId",
 s.category as "statusCategory",w.assignee_id as "assigneeId",w.priority,w.start_date::text as "startDate",w.due_date::text as "dueDate",
 w.estimate_days as "estimateDays",w.iteration_id as "iterationId",
 w.parent_id as "parentId",w.version,w.archived_at as "archivedAt",w.created_at as "createdAt"`;
export const workItemFrom = 'work_items w join statuses s on s.project_id=w.project_id and s.id=w.status_id';
export type WorkItemRow = Omit<WorkItem, 'scope' | 'archivedAt' | 'createdAt' | 'estimateDays'> & {
  estimateDays: string | number | null;
  iterationId: Id | null;
  archivedAt: Date | null;
  createdAt: Date;
};
export const scopeId = (scope: Scope) => (scope.kind === 'iteration' ? scope.iterationId : null);
export function toWorkItem({ iterationId, archivedAt, createdAt, estimateDays, ...row }: WorkItemRow): WorkItem {
  return {
    ...row,
    estimateDays: estimateDays === null ? null : Number(estimateDays),
    scope: iterationId ? { kind: 'iteration', iterationId } : { kind: 'backlog' },
    archivedAt: archivedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
  };
}
