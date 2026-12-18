import { z } from 'zod';
import {
  idSchema,
  itemTypeSchema,
  postgresText,
  prioritySchema,
  type Id,
  type ItemType,
  type Priority,
  type Scope,
  type StatusCategory,
  type StatusColor,
} from './contracts';

export const builtinRequiredFieldKeys = ['assignee', 'startDate', 'dueDate', 'estimateDays', 'description'] as const;
export type BuiltinRequiredFieldKey = (typeof builtinRequiredFieldKeys)[number];
export const builtinRequiredFieldSchema = z.enum(builtinRequiredFieldKeys);
export const BUILTIN_SCHEDULE_LABELS = {
  startDate: '开始日期',
  dueDate: '截止日期',
} as const;

export const builtinRequiredFieldLabels: Record<BuiltinRequiredFieldKey, string> = {
  assignee: '负责人',
  startDate: '计划开始',
  dueDate: '截止日期',
  estimateDays: '预估人天',
  description: '描述',
};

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
  required: boolean;
};
export type CustomFieldValue = Id | Id[] | number;
export type CustomFieldPatch = Record<Id, CustomFieldValue | null>;

export function isCustomFieldValueEmpty(
  fieldType: CustomFieldType,
  value: CustomFieldValue | null | undefined,
): boolean {
  if (value === null || value === undefined) return true;
  if (fieldType === 'number') return typeof value !== 'number' || !Number.isFinite(value);
  if (fieldType === 'single_select') return typeof value !== 'string' || value.length === 0;
  return !Array.isArray(value) || value.length === 0;
}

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
  externalKey: string | null;
  externalUrl: string | null;
};

type BuiltinRequiredFieldsInput = Pick<
  WorkItemFields,
  'assigneeId' | 'startDate' | 'dueDate' | 'estimateDays' | 'description'
>;

function isBuiltinRequiredFieldMissing(key: BuiltinRequiredFieldKey, fields: BuiltinRequiredFieldsInput): boolean {
  switch (key) {
    case 'assignee':
      return fields.assigneeId === null || fields.assigneeId === '';
    case 'startDate':
      return fields.startDate === null || fields.startDate === '';
    case 'dueDate':
      return fields.dueDate === null || fields.dueDate === '';
    case 'estimateDays':
      return fields.estimateDays === null || !Number.isFinite(fields.estimateDays);
    case 'description':
      return fields.description.trim().length === 0;
  }
}

export function getMissingBuiltinRequiredFields(
  required: readonly BuiltinRequiredFieldKey[],
  fields: BuiltinRequiredFieldsInput,
): BuiltinRequiredFieldKey[] {
  const seen = new Set<BuiltinRequiredFieldKey>();
  const missing: BuiltinRequiredFieldKey[] = [];
  for (const key of required) {
    if (seen.has(key)) continue;
    seen.add(key);
    if (isBuiltinRequiredFieldMissing(key, fields)) {
      missing.push(key);
    }
  }
  return missing;
}
export type WorkItemEditPatch = Partial<WorkItemFields> & {
  parentId?: Id | null;
  customFields?: CustomFieldPatch;
};

/** Returns true iff raw is a non-null, non-array object whose only defined key is `parentId`. */
export function isParentOnlyEditPatch(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const definedKeys = Object.entries(raw)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);
  return definedKeys.length > 0 && definedKeys.every((key) => key === 'parentId');
}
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
export type ItemProgress = { completed: number; total: number };

/** Returns the trimmed `http(s)` URL with lowercase scheme if valid and free of whitespace/backslashes, otherwise `null`. */
export function toSafeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^https?:\/\/[^/\\\s]/i.test(trimmed) || /[\s\\]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.hostname.length === 0) return null;
    return trimmed.replace(/^https?:\/\//i, (scheme) => scheme.toLowerCase());
  } catch {
    return null;
  }
}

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
  externalKey: postgresText.trim().min(1).max(128).nullable(),
  externalUrl: postgresText
    .trim()
    .min(1)
    .max(1000)
    .refine((v) => toSafeHttpUrl(v) !== null)
    .transform((v) => toSafeHttpUrl(v)!)
    .nullable(),
});
export const versionSchema = z.number().int().min(1).max(2_147_483_647);

export const sameScope = (a: Scope, b: Scope) =>
  (a.kind === 'iteration' ? a.iterationId : null) === (b.kind === 'iteration' ? b.iterationId : null);
