import { z } from 'zod';
import { idSchema, itemTypeSchema, prioritySchema } from '../../server/contracts';
import { parseCustomFieldKey, type CustomFieldColumnKey } from './custom-field-view';

export const MAX_ENABLED_CUSTOM_FIELDS = 15;

export const columnKeys = [
  'number',
  'title',
  'status',
  'assignee',
  'type',
  'priority',
  'startDate',
  'dueDate',
  'estimateDays',
] as const;
export type BuiltinColumnKey = (typeof columnKeys)[number];
export type ColumnKey = BuiltinColumnKey | CustomFieldColumnKey;
export const groupKeys = ['status', 'assignee', 'type', 'priority'] as const;
export type BuiltinGroupKey = (typeof groupKeys)[number];
export type GroupKey = BuiltinGroupKey | CustomFieldColumnKey;

const customFieldKeySchema: z.ZodType<CustomFieldColumnKey> = z.string().transform((value, ctx) => {
  const id = parseCustomFieldKey(value);
  if (!id) {
    ctx.addIssue({ code: 'custom', message: 'Invalid custom field key' });
    return z.NEVER;
  }
  return `cf:${id}` as CustomFieldColumnKey;
});
const columnKeySchema: z.ZodType<ColumnKey> = z.union([z.enum(columnKeys), customFieldKeySchema]);
const groupKeySchema: z.ZodType<GroupKey> = z.union([z.enum(groupKeys), customFieldKeySchema]);

export const filtersSchema = z.object({
  statusIds: z.array(idSchema).max(200).optional(),
  assignees: z
    .array(z.union([idSchema, z.literal('unassigned')]))
    .max(200)
    .optional(),
  types: z.array(itemTypeSchema).max(3).optional(),
  priorities: z.array(prioritySchema).max(4).optional(),
  customFields: z.record(idSchema, z.array(idSchema).max(200)).optional(),
});

const unique = (values: string[]) => new Set(values).size === values.length;

export const viewConfigSchema = z.object({
  filters: filtersSchema,
  columns: z
    .array(columnKeySchema)
    .min(1)
    .max(columnKeys.length + MAX_ENABLED_CUSTOM_FIELDS)
    .refine(unique)
    .refine((c) => c.includes('title')),
  groupBy: z.array(groupKeySchema).max(3).refine(unique),
  sort: z
    .array(z.object({ key: z.enum(columnKeys), direction: z.enum(['asc', 'desc']) }))
    .max(columnKeys.length)
    .refine((xs) => unique(xs.map((x) => x.key))),
  titlePinned: z.boolean(),
});

export type Filters = z.infer<typeof filtersSchema>;
export type ViewConfig = z.infer<typeof viewConfigSchema>;
export type SortKey = ViewConfig['sort'][number];

export const defaultView: ViewConfig = {
  filters: {},
  columns: [...columnKeys],
  groupBy: [],
  sort: [{ key: 'number', direction: 'asc' }],
  titlePinned: false,
};

export function configFromQuery(raw?: string): ViewConfig | null {
  if (typeof raw !== 'string' || !raw || raw.length > 16_384) return null;
  try {
    return viewConfigSchema.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}
