import { builtinFieldLabelKeys } from '../settings/settings-labels';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import type { Id, ItemType, Priority } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { ProjectRef } from '@/server/projects/access';
import {
  getMissingBuiltinRequiredFields,
  isCustomFieldValueEmpty,
  type BuiltinRequiredFieldKey,
  type CustomFieldDef,
  type CustomFieldPatch,
  type CustomFieldValue,
  type Status,
} from '@/shared/work-item-types';
import { allowedStatusOptions, pickQuickCreateType } from '@/shared/workflow-helpers';
import { translate, type MessageKey } from '@/shared/i18n';

type Tr = (key: MessageKey, params?: Record<string, string | number>) => string;

/** Default translator keeps zh-CN output for callers that do not pass a locale-aware `t`. */
const zhT: Tr = (key, params) => translate('zh-CN', key, params);

/** Visual red asterisk excluded from accessible label computation. */
export function RequiredMark() {
  return (
    <span aria-hidden="true" className="ml-0.5 text-destructive">
      *
    </span>
  );
}

/** Returns true when the project configures any required built-in or enabled custom field. */
export function hasRequiredFields(
  project: Pick<ProjectRef, 'requiredBuiltinFields'>,
  customFields: readonly CustomFieldDef[],
): boolean {
  return project.requiredBuiltinFields.length > 0 || customFields.some((field) => field.enabled && field.required);
}

/** Parses an estimateDays input string into a finite 0..999 number (at most 2 decimals) or null. */
export function parseEstimateDaysValue(
  raw: string,
  badInput = false,
  t: Tr = zhT,
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (badInput) {
    return { ok: false, error: t('shl.wk.estimateInvalid') };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: true, value: null };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 999 || Math.round(parsed * 100) / 100 !== parsed) {
    return { ok: false, error: t('shl.wk.estimateRange') };
  }
  return { ok: true, value: parsed };
}

/** Converts a CustomFieldPatch into controlled form drafts for enabled fields and enabled options. */
export function buildCustomFieldDraftsFromPatch(
  customFields: readonly CustomFieldDef[],
  patch?: CustomFieldPatch,
): Record<Id, string | Id[]> {
  const drafts: Record<Id, string | Id[]> = {};
  if (!patch) return drafts;

  for (const field of customFields) {
    if (!field.enabled || !Object.hasOwn(patch, field.id)) continue;
    const raw = patch[field.id];
    if (raw === null || raw === undefined) continue;
    if (field.fieldType === 'number') {
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        drafts[field.id] = String(Object.is(raw, -0) ? 0 : raw);
      }
      continue;
    }
    const enabledIds = new Set(field.options.filter((opt) => opt.enabled).map((opt) => opt.id));
    if (field.fieldType === 'single_select') {
      if (typeof raw === 'string' && enabledIds.has(raw)) {
        drafts[field.id] = raw;
      }
    } else if (Array.isArray(raw)) {
      const valid = [...new Set(raw.filter((id) => enabledIds.has(id)))];
      if (valid.length > 0) {
        drafts[field.id] = valid;
      }
    }
  }

  return drafts;
}

/** Extracts enabled required custom field values from a parent item for subtask prefill. */
export function buildInheritedRequiredCustomFields(
  customFields: readonly CustomFieldDef[],
  customFieldValues: Record<Id, CustomFieldValue>,
): CustomFieldPatch {
  const patch: CustomFieldPatch = {};
  for (const field of customFields) {
    if (!field.enabled || !field.required) continue;
    const raw = customFieldValues[field.id];
    if (raw === undefined) continue;
    if (field.fieldType === 'number') {
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        patch[field.id] = Object.is(raw, -0) ? 0 : raw;
      }
      continue;
    }
    const enabledIds = new Set(field.options.filter((opt) => opt.enabled).map((opt) => opt.id));
    if (field.fieldType === 'single_select') {
      if (typeof raw === 'string' && enabledIds.has(raw)) {
        patch[field.id] = raw;
      }
    } else if (Array.isArray(raw)) {
      const valid = [...new Set(raw.filter((id) => enabledIds.has(id)))];
      if (valid.length > 0) {
        patch[field.id] = valid;
      }
    }
  }
  return patch;
}

/** Validates and extracts a CustomFieldPatch from controlled drafts for item creation. */
export function extractCustomFieldPatchForCreate(
  customFields: readonly CustomFieldDef[],
  drafts: Record<Id, string | Id[]>,
  badNumberFieldNames: ReadonlySet<string> = new Set(),
  t: Tr = zhT,
): { ok: true; patch: CustomFieldPatch } | { ok: false; error: string } {
  const patch: CustomFieldPatch = {};

  for (const field of customFields) {
    if (!field.enabled) continue;
    if (field.fieldType === 'number' && badNumberFieldNames.has(field.id)) {
      return { ok: false, error: t('shl.wk.fieldNumberInvalid', { name: field.name }) };
    }
    const raw = drafts[field.id];
    if (field.fieldType === 'single_select') {
      const str = typeof raw === 'string' ? raw.trim() : '';
      if (str) patch[field.id] = str;
    } else if (field.fieldType === 'multi_select') {
      const arr = Array.isArray(raw) ? [...new Set(raw)] : [];
      if (arr.length > 0) patch[field.id] = arr;
    } else {
      const str = typeof raw === 'string' ? raw.trim() : '';
      if (str !== '') {
        const num = Number(str);
        if (!Number.isFinite(num)) {
          return { ok: false, error: t('shl.wk.fieldNumberInvalid', { name: field.name }) };
        }
        patch[field.id] = Object.is(num, -0) ? 0 : num;
      }
    }
  }

  return { ok: true, patch };
}

/** Validates all required built-in and enabled custom fields, returning missing field labels. */
export function findMissingRequiredFieldLabels({
  t = zhT,
  requiredBuiltinFields,
  builtinValues,
  customFields,
  resolveCustomFieldValue,
}: {
  t?: Tr;
  requiredBuiltinFields: readonly BuiltinRequiredFieldKey[];
  builtinValues: {
    assigneeId: Id | null;
    startDate: string | null;
    dueDate: string | null;
    estimateDays: number | null;
    description: string;
  };
  customFields: readonly CustomFieldDef[];
  resolveCustomFieldValue: (field: CustomFieldDef) => CustomFieldValue | null | undefined;
}): string[] {
  const missingBuiltin = getMissingBuiltinRequiredFields(requiredBuiltinFields, builtinValues).map((key) =>
    t(builtinFieldLabelKeys[key]),
  );
  const missingCustom: string[] = [];
  for (const field of customFields) {
    if (!field.enabled || !field.required) continue;
    if (isCustomFieldValueEmpty(field.fieldType, resolveCustomFieldValue(field))) {
      missingCustom.push(field.name);
    }
  }
  return [...missingBuiltin, ...missingCustom];
}

export type CreateItemFormState = {
  title: string;
  type: ItemType;
  explicitStatus: string;
  assigneeId: Id | null;
  priority: Priority;
  startDate: string;
  dueDate: string;
  estimateDays: string;
  description: string;
  lastAppliedTemplate: string;
  customValues: Record<Id, string | Id[]>;
};

export type CreateItemInitialPrefill = {
  title?: string;
  statusId?: Id;
  type?: ItemType;
  assigneeId?: Id | null;
  parentId?: Id | null;
  customFields?: CustomFieldPatch;
  notice?: string;
};

/** Builds initial controlled form state for CreateItemDialog from optional prefill and templates. */
export function buildInitialCreateDialogState(
  prefill: CreateItemInitialPrefill | null | undefined,
  statuses: readonly Status[],
  customFields: readonly CustomFieldDef[],
  itemTemplates?: ProjectItemTemplatesMap,
): CreateItemFormState {
  const initType: ItemType = prefill?.type ?? 'task';
  const allowed = allowedStatusOptions(statuses, undefined, initType);
  const explicitStatus = prefill?.statusId && allowed.some((s) => s.id === prefill.statusId) ? prefill.statusId : '';
  const initialTemplate = itemTemplates?.[initType] ?? '';
  return {
    title: prefill?.title ?? '',
    type: initType,
    explicitStatus,
    assigneeId: prefill?.assigneeId ?? null,
    priority: 'normal',
    startDate: '',
    dueDate: '',
    estimateDays: '',
    description: initialTemplate,
    lastAppliedTemplate: initialTemplate,
    customValues: buildCustomFieldDraftsFromPatch(customFields, prefill?.customFields),
  };
}

/** zh-CN notice stored in prefill; the dialog maps it to the active locale. */
export const QUICK_CREATE_REQUIRED_NOTICE = zhT('shl.wk.quickCreateRequiredNotice');

/** Builds prefill data when inline quick-create falls back to CreateItemDialog. */
export function buildQuickCreateFallbackPrefill({
  title,
  status,
  filterTypes,
  assigneeId,
  parentId,
}: {
  title: string;
  status?: Status;
  filterTypes?: readonly ItemType[];
  assigneeId?: Id | null;
  parentId?: Id;
}): CreateItemInitialPrefill {
  return {
    title,
    ...(status ? { statusId: status.id } : {}),
    type: status ? pickQuickCreateType(status, filterTypes) : 'task',
    ...(assigneeId !== undefined ? { assigneeId } : {}),
    ...(parentId !== undefined ? { parentId } : {}),
    notice: QUICK_CREATE_REQUIRED_NOTICE,
  };
}

/** Validates an inline date cell commit and blocks clearing when the field is required. */
export function commitInlineDateValue({
  nextValue,
  previousValue,
  isRequired,
  fieldLabel,
  onBlocked,
  onCommit,
  t = zhT,
}: {
  nextValue: string;
  previousValue: string | null;
  isRequired: boolean;
  fieldLabel: string;
  onBlocked: (message: string) => void;
  onCommit: (normalized: string | null) => void;
  t?: Tr;
}): void {
  const normalized = nextValue || null;
  if (normalized === previousValue) return;
  if (normalized === null && isRequired) {
    onBlocked(t('shl.wk.requiredEmpty', { name: fieldLabel }));
    return;
  }
  onCommit(normalized);
}

/** Validates an inline estimateDays blur/Enter commit with rollback on invalid or required-clear. */
export function commitInlineEstimateValue({
  rawValue,
  badInput,
  previousValue,
  isRequired,
  resetInput,
  onError,
  onCommit,
  t = zhT,
}: {
  rawValue: string;
  badInput: boolean;
  previousValue: number | null;
  isRequired: boolean;
  resetInput: () => void;
  onError: (message: string) => void;
  onCommit: (nextValue: number | null) => void;
  t?: Tr;
}): void {
  if (badInput) {
    resetInput();
    onError(t('shl.wk.estimateFormatInvalid'));
    return;
  }
  const trimmed = rawValue.trim();
  if (trimmed === '') {
    if (previousValue === null) return;
    if (isRequired) {
      resetInput();
      onError(t('shl.wk.requiredEstimateEmpty'));
      return;
    }
    onCommit(null);
    return;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 999 || Math.round(parsed * 100) / 100 !== parsed) {
    resetInput();
    onError(t('shl.wk.estimateRange'));
    return;
  }
  const normalized = Object.is(parsed, -0) ? 0 : parsed;
  if (normalized === previousValue) return;
  onCommit(normalized);
}

/** Validates an inline custom number cell commit with rollback on invalid or required-clear. */
export function commitInlineCustomNumberValue({
  rawValue,
  badInput,
  previousValue,
  fieldName,
  isRequired,
  resetInput,
  onError,
  onCommit,
  t = zhT,
}: {
  rawValue: string;
  badInput: boolean;
  previousValue: number | undefined;
  fieldName: string;
  isRequired: boolean;
  resetInput: () => void;
  onError: (message: string) => void;
  onCommit: (nextValue: number | null) => void;
  t?: Tr;
}): void {
  if (badInput) {
    resetInput();
    onError(t('shl.wk.fieldNumberInvalid', { name: fieldName }));
    return;
  }
  const trimmed = rawValue.trim();
  if (trimmed === '') {
    if (previousValue === undefined) return;
    if (isRequired) {
      resetInput();
      onError(t('shl.wk.requiredEmpty', { name: fieldName }));
      return;
    }
    onCommit(null);
    return;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    resetInput();
    onError(t('shl.wk.fieldNumberInvalid', { name: fieldName }));
    return;
  }
  const normalized = Object.is(parsed, -0) ? 0 : parsed;
  if (normalized === previousValue) return;
  onCommit(normalized);
}

/** Resolves whether HierarchySection subtask creation opens CreateItemDialog or calls createChildItemAction. */
export function resolveHierarchyChildCreation({
  project,
  customFields,
  customFieldValues,
  parentId,
  title,
}: {
  project: Pick<ProjectRef, 'requiredBuiltinFields'>;
  customFields: readonly CustomFieldDef[];
  customFieldValues: Record<Id, CustomFieldValue>;
  parentId: Id;
  title: string;
}): { kind: 'dialog'; prefill: CreateItemInitialPrefill } | { kind: 'direct'; title: string } {
  const trimmed = title.trim();
  if (project.requiredBuiltinFields.length > 0) {
    const inherited = buildInheritedRequiredCustomFields(customFields, customFieldValues);
    return {
      kind: 'dialog',
      prefill: {
        title: trimmed,
        type: 'task',
        parentId,
        ...(Object.keys(inherited).length > 0 ? { customFields: inherited } : {}),
        notice: QUICK_CREATE_REQUIRED_NOTICE,
      },
    };
  }
  return { kind: 'direct', title: trimmed };
}

export type QuickCreateFallbackState = {
  prefill: CreateItemInitialPrefill;
  onDone: () => void;
};

/** Builds controlled CreateItemDialog props for table/board quick-create fallback without clearing callbacks prematurely. */
export function createQuickCreateDialogBinding(
  fallback: QuickCreateFallbackState | null,
  setFallback: (next: QuickCreateFallbackState | null) => void,
) {
  return {
    externalOpen: fallback !== null,
    initialPrefill: fallback?.prefill ?? null,
    onExternalOpenChange: (nextOpen: boolean) => {
      if (!nextOpen) setFallback(null);
    },
    onCreated: () => {
      fallback?.onDone();
    },
  };
}

/** Executes CreateItemDialog submission and runs onCreated before closing the dialog. */
export async function performCreateItemSubmit({
  createAction,
  input,
  onCreated,
  closeDialog,
  onSuccessNotify,
  onRefresh,
  onError,
  t = zhT,
}: {
  createAction: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
  input: CreateItemInlineInput;
  onCreated?: (item: { id: Id; number: number; title: string }) => void;
  closeDialog: () => void;
  onSuccessNotify: (item: { id: Id; number: number; title: string }) => void;
  onRefresh: () => void;
  onError: (message: string) => void;
  t?: Tr;
}): Promise<void> {
  try {
    const res = await createAction(input);
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onCreated?.(res.item);
    closeDialog();
    onSuccessNotify(res.item);
    onRefresh();
  } catch {
    onError(t('shl.wk.createFailed'));
  }
}
