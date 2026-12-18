import { z } from 'zod';
import {
  idSchema,
  itemTypeSchema,
  prioritySchema,
  projectColorSchema,
  scopeSchema,
  statusCategorySchema,
  statusColorSchema,
} from '@/shared/contracts';
import type { TableRow } from '@/shared/view-config';
import {
  builtinRequiredFieldSchema,
  customFieldTypeSchema,
  customFieldValueSchema,
  versionSchema,
  type CustomFieldDef,
  type CustomFieldOption,
  type ItemProgress,
  type Iteration,
  type Status,
  type WorkItem,
} from '@/shared/work-item-types';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { ProjectCardSummary } from '@/server/projects/favorites';

const isoDateTimeSchema = z.iso.datetime({ offset: true });

export const projectRefSchema = z.strictObject({
  id: idSchema,
  code: z.string().regex(/^[A-Z0-9]{1,12}$/),
  name: z.string().min(1),
  description: z.string(),
  color: projectColorSchema.nullable(),
  archivedAt: isoDateTimeSchema.nullable(),
  requiredBuiltinFields: z.array(builtinRequiredFieldSchema),
}) satisfies z.ZodType<ProjectRef>;

export const projectCardSummarySchema = z.strictObject({
  ...projectRefSchema.shape,
  isFavorite: z.boolean(),
  openItemCount: z.number().int().min(0),
  totalItemCount: z.number().int().min(0),
  completedItemCount: z.number().int().min(0),
  activeIterationName: z.string().min(1).nullable(),
  memberCount: z.number().int().min(0),
  canAdmin: z.boolean(),
}) satisfies z.ZodType<ProjectCardSummary>;

export const projectMemberSchema = z.strictObject({
  id: idSchema,
  displayName: z.string().min(1),
  role: z.enum(['admin', 'member']),
  active: z.boolean(),
  assignable: z.boolean(),
}) satisfies z.ZodType<ProjectMember>;

export const statusSchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1),
  category: statusCategorySchema,
  color: statusColorSchema.nullable(),
  position: z.number().int().min(0),
  enabled: z.boolean(),
  isDefault: z.boolean(),
  applicableTypes: z.array(itemTypeSchema),
}) satisfies z.ZodType<Status>;

export const iterationSchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1),
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
  archivedAt: isoDateTimeSchema.nullable(),
}) satisfies z.ZodType<Iteration>;

const customFieldOptionSchema = z.strictObject({
  id: idSchema,
  label: z.string().min(1),
  color: statusColorSchema.nullable().optional(),
  enabled: z.boolean(),
}) satisfies z.ZodType<CustomFieldOption>;

export const customFieldDefSchema = z.strictObject({
  id: idSchema,
  projectId: idSchema,
  name: z.string().min(1),
  fieldType: customFieldTypeSchema,
  options: z.array(customFieldOptionSchema),
  position: z.number().int().min(0),
  showInTable: z.boolean(),
  showInBoard: z.boolean(),
  enabled: z.boolean(),
  required: z.boolean(),
}) satisfies z.ZodType<CustomFieldDef>;

export const workItemSchema = z.strictObject({
  id: idSchema,
  projectId: idSchema,
  number: z.number().int().positive(),
  title: z.string().min(1),
  description: z.string(),
  type: itemTypeSchema,
  statusId: idSchema,
  statusCategory: statusCategorySchema,
  assigneeId: idSchema.nullable(),
  priority: prioritySchema,
  startDate: z.iso.date().nullable(),
  dueDate: z.iso.date().nullable(),
  estimateDays: z.number().finite().min(0).max(999).nullable(),
  scope: scopeSchema,
  parentId: idSchema.nullable(),
  externalKey: z.string().min(1).max(128).nullable(),
  externalUrl: z
    .string()
    .min(1)
    .max(1000)
    .refine((v) => /^https?:\/\//.test(v))
    .nullable(),
  version: versionSchema,
  archivedAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
}) satisfies z.ZodType<WorkItem>;

const itemProgressSchema = z.strictObject({
  completed: z.number().int().min(0),
  total: z.number().int().positive(),
}) satisfies z.ZodType<ItemProgress>;

export const tableRowSchema = z.strictObject({
  ...workItemSchema.shape,
  statusName: z.string().min(1),
  statusColor: statusColorSchema.nullable(),
  statusPosition: z.number().int().min(0),
  assigneeName: z.string().min(1).nullable(),
  assigneeActive: z.boolean().nullable(),
  parentNumber: z.number().int().positive().nullable(),
  parentArchived: z.boolean(),
  childProgress: itemProgressSchema.nullable(),
  blockedByCount: z.number().int().min(0),
  estimateRolledUp: z.boolean(),
  customFields: z.record(idSchema, customFieldValueSchema),
  depth: z.union([z.literal(0), z.literal(1)]),
}) satisfies z.ZodType<TableRow>;
