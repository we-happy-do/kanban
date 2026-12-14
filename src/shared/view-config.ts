import { z } from 'zod';
import { idSchema, itemTypeSchema, prioritySchema, type Id, type StatusColor } from './contracts';
import type { CustomFieldDef, CustomFieldValue, ItemProgress, WorkItem } from './work-item-types';

export type CustomFieldColumnKey = `cf:${Id}`;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function customFieldColumnKey(fieldId: Id): CustomFieldColumnKey {
  return `cf:${fieldId}`;
}

export function parseCustomFieldKey(key: string): Id | null {
  if (!key.startsWith('cf:')) return null;
  const id = key.slice(3);
  return UUID_PATTERN.test(id) ? id.toLowerCase() : null;
}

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

export const CUSTOM_FIELD_EMPTY_FILTER = '__empty__' as const;
export type CustomFieldFilterValue = Id | typeof CUSTOM_FIELD_EMPTY_FILTER;

export const filtersSchema = z.object({
  statusIds: z.array(idSchema).max(200).optional(),
  assignees: z
    .array(z.union([idSchema, z.literal('unassigned')]))
    .max(200)
    .optional(),
  types: z.array(itemTypeSchema).max(3).optional(),
  priorities: z.array(prioritySchema).max(4).optional(),
  customFields: z
    .record(idSchema, z.array(z.union([idSchema, z.literal(CUSTOM_FIELD_EMPTY_FILTER)])).max(201))
    .optional(),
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

export type TableRow = WorkItem & {
  statusName: string;
  statusColor: StatusColor | null;
  statusPosition: number;
  assigneeName: string | null;
  assigneeActive: boolean | null;
  parentNumber: number | null;
  parentArchived: boolean;
  childProgress: ItemProgress | null;
  blockedByCount: number;
  estimateRolledUp: boolean;
  customFields: Record<Id, CustomFieldValue>;
  depth: 0 | 1;
};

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

export function resolveEffectiveViewConfig(
  config: ViewConfig,
  defs: readonly CustomFieldDef[],
  isDefaultView: boolean,
): ViewConfig {
  const enabledById = new Map<Id, CustomFieldDef>();
  for (const def of defs) {
    if (def.enabled) {
      enabledById.set(def.id.toLowerCase(), def);
    }
  }

  const columns: ColumnKey[] = [];
  const seenColumns = new Set<string>();
  for (const col of config.columns) {
    const fieldId = parseCustomFieldKey(col);
    if (fieldId !== null) {
      const def = enabledById.get(fieldId);
      if (!def) continue;
      const canonical = customFieldColumnKey(def.id);
      if (seenColumns.has(canonical)) continue;
      seenColumns.add(canonical);
      columns.push(canonical);
    } else {
      if (seenColumns.has(col)) continue;
      seenColumns.add(col);
      columns.push(col);
    }
  }

  if (isDefaultView) {
    const tableFields = defs
      .filter((def) => def.enabled && def.showInTable)
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
    for (const def of tableFields) {
      const key = customFieldColumnKey(def.id);
      if (!seenColumns.has(key)) {
        seenColumns.add(key);
        columns.push(key);
      }
    }
  }

  if (!seenColumns.has('title')) {
    columns.unshift('title');
  }

  const groupBy: GroupKey[] = [];
  const seenGroups = new Set<string>();
  for (const key of config.groupBy) {
    const fieldId = parseCustomFieldKey(key);
    if (fieldId !== null) {
      const def = enabledById.get(fieldId);
      if (!def || def.fieldType !== 'single_select') continue;
      const canonical = customFieldColumnKey(def.id);
      if (seenGroups.has(canonical)) continue;
      seenGroups.add(canonical);
      groupBy.push(canonical);
    } else {
      if (seenGroups.has(key)) continue;
      seenGroups.add(key);
      groupBy.push(key);
    }
  }

  const filters: Filters = {};
  if (config.filters.statusIds !== undefined) filters.statusIds = config.filters.statusIds;
  if (config.filters.assignees !== undefined) filters.assignees = config.filters.assignees;
  if (config.filters.types !== undefined) filters.types = config.filters.types;
  if (config.filters.priorities !== undefined) filters.priorities = config.filters.priorities;

  if (config.filters.customFields) {
    const cleanedCustom: Record<Id, CustomFieldFilterValue[]> = {};
    for (const [rawFieldId, optionIds] of Object.entries(config.filters.customFields)) {
      const def = enabledById.get(rawFieldId.toLowerCase());
      if (!def || (def.fieldType !== 'single_select' && def.fieldType !== 'multi_select')) continue;
      const uniqueIds = [...new Set(optionIds)];
      if (uniqueIds.length > 0) {
        cleanedCustom[def.id] = uniqueIds;
      }
    }
    if (Object.keys(cleanedCustom).length > 0) {
      filters.customFields = cleanedCustom;
    }
  }

  return {
    ...config,
    filters,
    columns,
    groupBy,
  };
}

export function formatCustomFieldDisplay(
  def: CustomFieldDef,
  value: CustomFieldValue | undefined,
  separator = '、',
): string {
  if (value === undefined || value === null) return '';
  if (def.fieldType === 'number') {
    return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
  }
  if (def.fieldType === 'single_select') {
    if (typeof value !== 'string') return '';
    return def.options.find((opt) => opt.id === value)?.label ?? '';
  }
  if (!Array.isArray(value)) return '';
  const labels = value
    .map((optId) => def.options.find((opt) => opt.id === optId)?.label)
    .filter((label): label is string => Boolean(label));
  return labels.join(separator);
}

export function serializeFiltersKey(filters: Filters): string {
  const customEntries = filters.customFields
    ? Object.entries(filters.customFields)
        .filter(([, values]) => values.length > 0)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([fieldId, values]) => [fieldId, [...values]] as const)
    : [];
  return JSON.stringify({
    statusIds: filters.statusIds ?? [],
    assignees: filters.assignees ?? [],
    types: filters.types ?? [],
    priorities: filters.priorities ?? [],
    customFields: customEntries,
  });
}

export function serializeViewConfigKey(config: ViewConfig): string {
  return JSON.stringify({
    filters: serializeFiltersKey(config.filters),
    groupBy: config.groupBy,
    sort: config.sort,
    columns: config.columns,
    titlePinned: config.titlePinned,
  });
}
