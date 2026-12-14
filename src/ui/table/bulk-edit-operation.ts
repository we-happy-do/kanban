import type { BulkUpdateOperation } from '@/server/work-items/bulk-commands';
import type { Id, ItemType, Priority } from '@/shared/contracts';
import type { MessageKey } from '@/shared/i18n';
import type { CustomFieldDef } from '@/shared/work-item-types';

export type BulkEditFieldKey =
  'type' | 'status' | 'assignee' | 'priority' | 'startDate' | 'dueDate' | 'estimateDays' | `cf:${Id}`;

export type BulkEditDraft = {
  field: BulkEditFieldKey;
  typeValue: ItemType;
  typeStatusId: Id;
  typeNeedsStatusRemap: boolean;
  statusId: Id;
  assigneeId: Id | null;
  priority: Priority;
  dateValue: string;
  clearValue: boolean;
  estimateText: string;
  singleOptionId: Id;
  multiOptionIds: Id[];
  numberText: string;
  isAssigneeRequired: boolean;
  isDateRequired: boolean;
  isEstimateRequired: boolean;
  isActiveCustomRequired: boolean;
  activeCustomField: CustomFieldDef | null;
};

type T = (key: MessageKey, params?: Record<string, string | number>) => string;

export type BulkEditResult = { operation: BulkUpdateOperation } | { error: string };

/** Validates the bulk-edit draft and builds the operation, or returns a localized error message. */
export function buildBulkEditOperation(d: BulkEditDraft, t: T): BulkEditResult {
  const fail = (error: string): BulkEditResult => ({ error });
  const { field, clearValue, dateValue, activeCustomField } = d;
  if (field === 'type') {
    if (d.typeNeedsStatusRemap && !d.typeStatusId) return fail(t('tbl.bulk.errTypeStatus'));
    return {
      operation: {
        kind: 'type',
        type: d.typeValue,
        ...(d.typeNeedsStatusRemap && d.typeStatusId ? { statusId: d.typeStatusId } : {}),
      },
    };
  }
  if (field === 'status') {
    if (!d.statusId) return fail(t('tbl.bulk.errStatus'));
    return { operation: { kind: 'status', statusId: d.statusId } };
  }
  if (field === 'assignee') {
    if (d.isAssigneeRequired && !d.assigneeId) return fail(t('tbl.bulk.errAssignee'));
    return { operation: { kind: 'assignee', assigneeId: d.assigneeId } };
  }
  if (field === 'priority') return { operation: { kind: 'priority', priority: d.priority } };
  if (field === 'startDate' || field === 'dueDate') {
    const isStart = field === 'startDate';
    if ((d.isDateRequired || !clearValue) && !dateValue) {
      if (isStart) {
        return fail(d.isDateRequired ? t('tbl.bulk.errStartRequired') : t('tbl.bulk.errStartOrClear'));
      }
      return fail(d.isDateRequired ? t('tbl.bulk.errDueRequired') : t('tbl.bulk.errDueOrClear'));
    }
    const value = !d.isDateRequired && clearValue ? null : dateValue;
    return {
      operation: isStart ? { kind: 'startDate', startDate: value } : { kind: 'dueDate', dueDate: value },
    };
  }
  if (field === 'estimateDays') {
    if (!d.isEstimateRequired && clearValue) return { operation: { kind: 'estimateDays', estimateDays: null } };
    const parsed = Number(d.estimateText.trim());
    if (
      !d.estimateText.trim() ||
      !Number.isFinite(parsed) ||
      parsed < 0 ||
      parsed > 999 ||
      Math.round(parsed * 100) / 100 !== parsed
    ) {
      return fail(d.isEstimateRequired ? t('tbl.bulk.errEstimate') : t('tbl.bulk.errEstimateOrClear'));
    }
    return { operation: { kind: 'estimateDays', estimateDays: parsed } };
  }
  if (!activeCustomField) return fail(t('tbl.bulk.errPickField'));
  const name = activeCustomField.name;
  const required = d.isActiveCustomRequired;
  if (!required && clearValue) {
    return { operation: { kind: 'customField', fieldId: activeCustomField.id, value: null } };
  }
  if (activeCustomField.fieldType === 'single_select') {
    if (!d.singleOptionId) {
      return fail(required ? t('tbl.bulk.errCfOption', { name }) : t('tbl.bulk.errCfOptionOrClear', { name }));
    }
    return { operation: { kind: 'customField', fieldId: activeCustomField.id, value: d.singleOptionId } };
  }
  if (activeCustomField.fieldType === 'multi_select') {
    if (d.multiOptionIds.length === 0) {
      return fail(required ? t('tbl.bulk.errCfMulti', { name }) : t('tbl.bulk.errCfMultiOrClear', { name }));
    }
    return { operation: { kind: 'customField', fieldId: activeCustomField.id, value: d.multiOptionIds } };
  }
  const parsed = Number(d.numberText.trim());
  if (!d.numberText.trim() || !Number.isFinite(parsed)) {
    return fail(required ? t('tbl.bulk.errCfNumber', { name }) : t('tbl.bulk.errCfNumberOrClear', { name }));
  }
  return { operation: { kind: 'customField', fieldId: activeCustomField.id, value: parsed } };
}
