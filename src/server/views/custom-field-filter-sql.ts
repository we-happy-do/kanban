import type { Id } from '@/shared/contracts';
import { CUSTOM_FIELD_EMPTY_FILTER, type CustomFieldFilterValue } from '@/shared/view-config';
import type { CustomFieldDef } from '../work-items/types';

/** Append parameterized SQL clauses for single/multi-select custom field filters, including `__empty__`. */
export function appendCustomFieldFilterClauses(
  where: string[],
  parameter: (value: unknown) => string,
  enabledSelectDefs: ReadonlyMap<string, CustomFieldDef>,
  customFields: Record<Id, CustomFieldFilterValue[]> | undefined,
): void {
  if (!customFields) return;
  for (const [fieldId, optionIds] of Object.entries(customFields)) {
    const def = enabledSelectDefs.get(fieldId.toLowerCase());
    if (!def || optionIds.length === 0) continue;
    const fieldParam = parameter(def.id);
    const includeEmpty = optionIds.includes(CUSTOM_FIELD_EMPTY_FILTER);
    const selectedIds = optionIds.filter((id) => id !== CUSTOM_FIELD_EMPTY_FILTER);
    const clauses: string[] = [];
    if (selectedIds.length > 0) {
      const optionsParam = parameter(selectedIds);
      const matchPred =
        def.fieldType === 'single_select'
          ? `(v.value_json #>> '{}')=any(${optionsParam}::text[])`
          : `v.value_json ?| ${optionsParam}::text[]`;
      clauses.push(
        `exists (select 1 from work_item_field_values v where v.project_id=$1 and v.item_id=w.id and v.field_id=${fieldParam}::uuid and ${matchPred})`,
      );
    }
    if (includeEmpty) {
      clauses.push(
        `not exists (select 1 from work_item_field_values v where v.project_id=$1 and v.item_id=w.id and v.field_id=${fieldParam}::uuid and (jsonb_typeof(v.value_json)<>'array' or jsonb_array_length(v.value_json)>0))`,
      );
    }
    if (clauses.length > 0) {
      where.push(`(${clauses.join(' or ')})`);
    }
  }
}
