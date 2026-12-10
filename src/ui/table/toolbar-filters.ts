import type { Id } from '@/shared/contracts';
import type { CustomFieldFilterValue, Filters } from '@/shared/view-config';

export type FilterDraft = {
  statusIds: string[];
  assignees: string[];
  types: NonNullable<Filters['types']>;
  priorities: NonNullable<Filters['priorities']>;
  customFields: Record<Id, CustomFieldFilterValue[]>;
};

export function cloneCustomFieldFilters(
  customFields?: Record<Id, CustomFieldFilterValue[]>,
): Record<Id, CustomFieldFilterValue[]> {
  const cloned: Record<Id, CustomFieldFilterValue[]> = {};
  if (customFields) {
    for (const [fieldId, optionIds] of Object.entries(customFields)) {
      if (optionIds.length > 0) cloned[fieldId] = [...optionIds];
    }
  }
  return cloned;
}

export function packCustomFieldFilters(
  draftCustomFields: Record<Id, CustomFieldFilterValue[]>,
): Record<Id, CustomFieldFilterValue[]> | undefined {
  const packed: Record<Id, CustomFieldFilterValue[]> = {};
  for (const [fieldId, optionIds] of Object.entries(draftCustomFields)) {
    if (optionIds.length > 0) packed[fieldId] = optionIds;
  }
  return Object.keys(packed).length > 0 ? packed : undefined;
}

export function cloneFilters(filters: Filters): FilterDraft {
  return {
    statusIds: [...(filters.statusIds ?? [])],
    assignees: [...(filters.assignees ?? [])],
    types: [...(filters.types ?? [])],
    priorities: [...(filters.priorities ?? [])],
    customFields: cloneCustomFieldFilters(filters.customFields),
  };
}

export function packFilters(draft: FilterDraft): Filters {
  const next: Filters = {};
  if (draft.statusIds.length > 0) next.statusIds = draft.statusIds;
  if (draft.assignees.length > 0) next.assignees = draft.assignees;
  if (draft.types.length > 0) next.types = draft.types;
  if (draft.priorities.length > 0) next.priorities = draft.priorities;
  const customFields = packCustomFieldFilters(draft.customFields);
  if (customFields) next.customFields = customFields;
  return next;
}

export function toggleValue<T extends string>(list: T[], value: T, checked: boolean): T[] {
  if (checked) return list.includes(value) ? list : [...list, value];
  return list.filter((item) => item !== value);
}

export function toggleCustomFieldDraft(
  customFields: Record<Id, CustomFieldFilterValue[]>,
  fieldId: Id,
  value: CustomFieldFilterValue,
  checked: boolean,
): Record<Id, CustomFieldFilterValue[]> {
  const current = customFields[fieldId] ?? [];
  const updated = toggleValue(current, value, checked);
  const next = { ...customFields };
  if (updated.length > 0) next[fieldId] = updated;
  else delete next[fieldId];
  return next;
}

export function toggleCustomFieldFilterValue(filters: Filters, fieldId: Id, optionId: CustomFieldFilterValue): Filters {
  const currentMap = cloneCustomFieldFilters(filters.customFields);
  const matchedKey = Object.keys(currentMap).find((k) => k.toLowerCase() === fieldId.toLowerCase()) ?? fieldId;
  const currentList = currentMap[matchedKey] ?? [];
  const nextMap = toggleCustomFieldDraft(currentMap, matchedKey, optionId, !currentList.includes(optionId));
  const nextCustom = packCustomFieldFilters(nextMap);
  const nextFilters: Filters = { ...filters };
  if (nextCustom) nextFilters.customFields = nextCustom;
  else delete nextFilters.customFields;
  return nextFilters;
}

export function withQueryParams(href: string, changes: Record<string, string | null>): string {
  const [path, query] = href.split('?');
  const next = new URLSearchParams(query);
  for (const [name, value] of Object.entries(changes)) {
    if (value === null) next.delete(name);
    else next.set(name, value);
  }
  return `${path}?${next}`;
}
