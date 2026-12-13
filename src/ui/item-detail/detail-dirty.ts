import type { Id, ItemType, Priority } from '@/shared/contracts';
import type { CustomFieldDef, CustomFieldValue, WorkItem } from '@/shared/work-item-types';
import { parseEstimateDaysValue } from '@/ui/workspace/required-field-helpers';
import { buildCustomFieldPatch } from './custom-field-helpers';

export type ItemFieldDirtyInput = {
  item: WorkItem;
  effectiveReadOnly: boolean;
  estimateRolledUp: boolean;
  title: string;
  description: string;
  type: ItemType;
  statusId: Id;
  assigneeId: Id | null;
  priority: Priority;
  startDate: string;
  dueDate: string;
  estimateText: string;
  estimateBadInput: boolean;
  customFields: CustomFieldDef[];
  savedCustomValues: Record<Id, CustomFieldValue>;
  customDrafts: Record<Id, string | Id[]>;
};

/** Checks whether any editable work item field differs from the saved baseline. */
export function isItemDetailFieldsDirty(input: ItemFieldDirtyInput): boolean {
  if (input.effectiveReadOnly) return false;
  const { item } = input;
  if (
    input.title !== item.title ||
    input.description !== item.description ||
    input.type !== item.type ||
    input.statusId !== item.statusId ||
    input.assigneeId !== (item.assigneeId ?? null) ||
    input.priority !== item.priority ||
    input.startDate !== (item.startDate ?? '') ||
    input.dueDate !== (item.dueDate ?? '')
  ) {
    return true;
  }
  if (!input.estimateRolledUp) {
    if (input.estimateBadInput) return true;
    const estimateResult = parseEstimateDaysValue(input.estimateText, false);
    if (!estimateResult.ok || estimateResult.value !== item.estimateDays) return true;
  }
  const normalizedDrafts: Record<Id, string | Id[]> = {};
  const normalizedSaved: Record<Id, CustomFieldValue> = {};
  for (const field of input.customFields) {
    if (!field.enabled || !Object.hasOwn(input.customDrafts, field.id)) continue;
    const draft = input.customDrafts[field.id];
    const saved = input.savedCustomValues[field.id];
    if (field.fieldType === 'multi_select') {
      normalizedDrafts[field.id] = Array.isArray(draft) ? [...new Set(draft)].sort() : [];
      if (Array.isArray(saved)) normalizedSaved[field.id] = [...new Set(saved)].sort();
    } else {
      normalizedDrafts[field.id] = draft;
      if (saved !== undefined) normalizedSaved[field.id] = saved;
    }
  }
  const customResult = buildCustomFieldPatch(input.customFields, normalizedDrafts, normalizedSaved);
  return !customResult.ok || Object.keys(customResult.patch).length > 0;
}
