import { z } from 'zod';
import {
  idSchema,
  itemTypeSchema,
  prioritySchema,
  scopeSchema,
  type Id,
  type ItemType,
  type Priority,
  type Scope,
  type StatusCategory,
  type StatusColor,
} from '../contracts';

export type CustomFieldType = 'single_select' | 'multi_select' | 'number';
export type CustomFieldOption = { id: Id; label: string; color?: StatusColor | null; enabled: boolean };
export type CustomFieldDef = {
  id: Id;
  projectId: Id;
  name: string;
  fieldType: CustomFieldType;
  options: CustomFieldOption[];
  position: number;
  showInTable: boolean;
  showInBoard: boolean;
  enabled: boolean;
};
export type CustomFieldValue = Id | Id[] | number;
export type CustomFieldPatch = Record<Id, CustomFieldValue | null>;

export const customFieldTypeSchema = z.enum(['single_select', 'multi_select', 'number']);
export const customFieldValueSchema = z.union([
  idSchema,
  z
    .array(idSchema)
    .max(100)
    .transform((ids) => [...new Set(ids)]),
  z.number().refine((value) => Number.isFinite(value)),
]);
export const customFieldPatchSchema = z.record(idSchema, customFieldValueSchema.nullable());

export type WorkItemFields = {
  title: string;
  description: string;
  type: ItemType;
  statusId: Id;
  assigneeId: Id | null;
  priority: Priority;
  startDate: string | null;
  dueDate: string | null;
  estimateDays: number | null;
};
export type WorkItemEditPatch = Partial<WorkItemFields> & {
  parentId?: Id | null;
  customFields?: CustomFieldPatch;
};
export type WorkItem = WorkItemFields & {
  id: Id;
  projectId: Id;
  number: number;
  statusCategory: StatusCategory;
  scope: Scope;
  parentId: Id | null;
  version: number;
  archivedAt: string | null;
  createdAt: string;
};
export type Status = {
  id: Id;
  name: string;
  category: StatusCategory;
  color: StatusColor | null;
  position: number;
  enabled: boolean;
  isDefault: boolean;
  applicableTypes: ItemType[];
};
export type Iteration = { id: Id; name: string; startsOn: string; endsOn: string; archivedAt: string | null };

export const fieldsSchema = z.strictObject({
  title: z.string().trim().min(1).max(240),
  description: z.string().max(50_000),
  type: itemTypeSchema,
  statusId: idSchema,
  assigneeId: idSchema.nullable(),
  priority: prioritySchema,
  startDate: z.iso.date().nullable(),
  dueDate: z.iso.date().nullable(),
  estimateDays: z
    .number()
    .finite()
    .min(0)
    .max(999)
    .refine((n) => Math.round(n * 100) / 100 === n)
    .nullable(),
});
export const createItemSchema = fieldsSchema
  .partial()
  .required({ title: true })
  .extend({ scope: scopeSchema, parentId: idSchema.nullable().optional() });
export const editItemPatchSchema = fieldsSchema.partial().extend({
  parentId: idSchema.nullable().optional(),
  customFields: customFieldPatchSchema.optional(),
});
export const versionSchema = z.number().int().min(1).max(2_147_483_647);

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
export const sameScope = (a: Scope, b: Scope) => scopeId(a) === scopeId(b);
export function toWorkItem({ iterationId, archivedAt, createdAt, estimateDays, ...row }: WorkItemRow): WorkItem {
  return {
    ...row,
    estimateDays: estimateDays === null ? null : Number(estimateDays),
    scope: iterationId ? { kind: 'iteration', iterationId } : { kind: 'backlog' },
    archivedAt: archivedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
  };
}
