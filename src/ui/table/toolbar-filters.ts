import type { Id } from '@/shared/contracts';
import type { Filters } from '@/shared/view-config';

export type FilterDraft = {
  statusIds: string[];
  assignees: string[];
  types: NonNullable<Filters['types']>;
  priorities: NonNullable<Filters['priorities']>;
  customFields: Record<Id, Id[]>;
};

export function cloneFilters(filters: Filters): FilterDraft {
  const customFields: Record<Id, Id[]> = {};
  if (filters.customFields) {
    for (const [fieldId, optionIds] of Object.entries(filters.customFields)) {
      if (optionIds.length > 0) customFields[fieldId] = [...optionIds];
    }
  }
  return {
    statusIds: [...(filters.statusIds ?? [])],
    assignees: [...(filters.assignees ?? [])],
    types: [...(filters.types ?? [])],
    priorities: [...(filters.priorities ?? [])],
    customFields,
  };
}

export function packFilters(draft: FilterDraft): Filters {
  const next: Filters = {};
  if (draft.statusIds.length > 0) next.statusIds = draft.statusIds;
  if (draft.assignees.length > 0) next.assignees = draft.assignees;
  if (draft.types.length > 0) next.types = draft.types;
  if (draft.priorities.length > 0) next.priorities = draft.priorities;
  const customFields: Record<Id, Id[]> = {};
  for (const [fieldId, optionIds] of Object.entries(draft.customFields)) {
    if (optionIds.length > 0) customFields[fieldId] = optionIds;
  }
  if (Object.keys(customFields).length > 0) next.customFields = customFields;
  return next;
}

export function toggleValue<T extends string>(list: T[], value: T, checked: boolean): T[] {
  if (checked) return list.includes(value) ? list : [...list, value];
  return list.filter((item) => item !== value);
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
