'use client';

import { Plus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { Id } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { BuiltinRequiredFieldKey, CustomFieldDef, Status } from '@/shared/work-item-types';
import { SchedulePicker } from '@/ui/date/schedule-picker';
import { useLocale } from '@/ui/i18n/locale-context';
import { getTypeLabelsT } from '@/ui/table/config';
import { CreateItemCustomFields, SelectedParentBanner } from './create-item-custom-fields';
import { ItemTypeSelect } from './item-type-select';
import { MemberCombobox } from './member-combobox';
import { PrioritySelect } from './priority-select';
import {
  QUICK_CREATE_REQUIRED_NOTICE,
  RequiredMark,
  buildInitialCreateDialogState,
  extractCustomFieldPatchForCreate,
  findMissingRequiredFieldLabels,
  parseEstimateDaysValue,
  performCreateItemSubmit,
  type CreateItemFormState,
  type CreateItemInitialPrefill,
} from './required-field-helpers';
import { StatusSelect } from './status-select';
import { notifySuccess } from './toast';
import { allowedStatusOptions, type ProjectWorkflowConfig } from '@/shared/workflow-helpers';

export type CreatedItemSummary = {
  id: Id;
  number: number;
  title: string;
};

export type CreateItemPrefill = CreateItemInitialPrefill;

export type SelectedParentRef = {
  id: Id;
  number: number;
  title: string;
};

type Props = {
  project: ProjectRef;
  statuses: Status[];
  workflow?: ProjectWorkflowConfig;
  members?: ProjectMember[];
  customFields?: CustomFieldDef[];
  itemTemplates?: ProjectItemTemplatesMap;
  defaultParent?: SelectedParentRef | null;
  createAction: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
  onCreated?: (item: CreatedItemSummary) => void;
  externalOpen?: boolean;
  onExternalOpenChange?: (open: boolean) => void;
  initialPrefill?: CreateItemPrefill | null;
  hideTrigger?: boolean;
  topContent?: ReactNode;
  skipDefaultRefresh?: boolean;
};

const fieldClass = 'flex min-w-0 flex-col gap-1.5 text-[13px] font-medium text-foreground';
const controlClass =
  'h-9 w-full rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card px-2.5 text-sm text-foreground';

export function CreateItemDialog({
  project,
  statuses,
  workflow,
  members = [],
  customFields = [],
  itemTemplates,
  defaultParent = null,
  createAction,
  onCreated,
  externalOpen,
  onExternalOpenChange,
  initialPrefill,
  hideTrigger = false,
  topContent,
  skipDefaultRefresh = false,
}: Props) {
  const { t } = useLocale();
  const router = useRouter();
  const baseId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const estimateInputRef = useRef<HTMLInputElement>(null);

  const [internalOpen, setInternalOpen] = useState(false);
  const open = externalOpen ?? internalOpen;
  const [prevOpen, setPrevOpen] = useState(open);
  const [sessionKey, setSessionKey] = useState(0);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [formState, setFormState] = useState<CreateItemFormState>(() =>
    buildInitialCreateDialogState(open ? initialPrefill : null, statuses, customFields, itemTemplates),
  );
  const [activeParent, setActiveParent] = useState<SelectedParentRef | null>(() => (open ? defaultParent : null));

  if (open !== prevOpen) {
    setPrevOpen(open);
    setSubmitError(null);
    if (open) {
      setFormState(buildInitialCreateDialogState(initialPrefill, statuses, customFields, itemTemplates));
      setActiveParent(defaultParent ?? null);
      setSessionKey((k) => k + 1);
    }
  }

  const updateForm = (patch: Partial<CreateItemFormState>) => setFormState((prev) => ({ ...prev, ...patch }));
  const {
    title,
    type,
    explicitStatus,
    assigneeId,
    priority,
    startDate,
    dueDate,
    estimateDays,
    description,
    lastAppliedTemplate,
    customValues,
  } = formState;

  const enabledStatuses = allowedStatusOptions(statuses, undefined, type);
  const defaultStatus =
    enabledStatuses.find((s) => s.id === workflow?.typeDefaults[type]) ?? enabledStatuses.find((s) => s.isDefault);
  const activeMembers = members.filter((m) => m.active && m.assignable);
  const enabledCustomFields = customFields.filter((f) => f.enabled);
  const targetTemplate = itemTemplates?.[type] ?? '';
  const showApplyTemplateButton = targetTemplate.length > 0 && description !== targetTemplate;

  const isRequiredBuiltin = (key: BuiltinRequiredFieldKey) => project.requiredBuiltinFields.includes(key);
  const requireAssignee = isRequiredBuiltin('assignee');
  const requireStartDate = isRequiredBuiltin('startDate');
  const requireDueDate = isRequiredBuiltin('dueDate');
  const requireEstimateDays = isRequiredBuiltin('estimateDays');
  const requireDescription = isRequiredBuiltin('description');

  function setOpen(nextOpen: boolean) {
    if (externalOpen === undefined) {
      setInternalOpen(nextOpen);
    }
    onExternalOpenChange?.(nextOpen);
  }

  function closeDialog() {
    if (pending) return;
    setSubmitError(null);
    setOpen(false);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      if (pending) return;
      setSubmitError(null);
    }
    setOpen(nextOpen);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedTitle = title.trim();
    const input = titleInputRef.current;
    if (input) {
      if (!trimmedTitle) {
        input.setCustomValidity(t('shl.wk.titleRequired'));
        input.reportValidity();
        return;
      }
      input.setCustomValidity('');
    }
    if (!trimmedTitle) {
      setSubmitError(t('shl.wk.titleRequiredDot'));
      return;
    }

    const estimateResult = parseEstimateDaysValue(estimateDays, estimateInputRef.current?.validity.badInput, t);
    if (!estimateResult.ok) {
      setSubmitError(estimateResult.error);
      return;
    }

    const badNumberIds = new Set<string>();
    for (const el of formRef.current?.querySelectorAll<HTMLInputElement>('input[data-cf-number-id]') ?? []) {
      if (el.validity.badInput && el.dataset.cfNumberId) {
        badNumberIds.add(el.dataset.cfNumberId);
      }
    }
    const customResult = extractCustomFieldPatchForCreate(customFields, customValues, badNumberIds, t);
    if (!customResult.ok) {
      setSubmitError(customResult.error);
      return;
    }

    const normalizedStartDate = startDate.trim() || null;
    const normalizedDueDate = dueDate.trim() || null;
    const missing = findMissingRequiredFieldLabels({
      t,
      requiredBuiltinFields: project.requiredBuiltinFields,
      builtinValues: {
        assigneeId,
        startDate: normalizedStartDate,
        dueDate: normalizedDueDate,
        estimateDays: estimateResult.value,
        description,
      },
      customFields,
      resolveCustomFieldValue: (field) => customResult.patch[field.id],
    });
    if (missing.length > 0) {
      setSubmitError(t('shl.wk.fillRequired', { fields: missing.join(t('shl.wk.listSep')) }));
      return;
    }

    const parentId = initialPrefill?.parentId ?? undefined;
    const customPatch = customResult.patch;
    setSubmitError(null);
    startTransition(() =>
      performCreateItemSubmit({
        createAction,
        input: {
          title: trimmedTitle,
          description,
          statusId: explicitStatus || undefined,
          type,
          assigneeId,
          priority,
          startDate: normalizedStartDate,
          dueDate: normalizedDueDate,
          estimateDays: estimateResult.value,
          ...(activeParent ? { parentId: activeParent.id } : parentId !== undefined ? { parentId } : {}),
          ...(Object.keys(customPatch).length > 0 ? { customFields: customPatch } : {}),
        },
        onCreated,
        closeDialog: () => {
          setSubmitError(null);
          setOpen(false);
        },
        onSuccessNotify: (item) =>
          notifySuccess(t('shl.wk.created', { code: `${project.code}-${item.number}`, title: item.title }), {
            actionLabel: t('shl.wk.viewDetails'),
            href: `/projects/${project.id}/items/${item.id}`,
          }),
        onRefresh: () => {
          if (!skipDefaultRefresh) router.refresh();
        },
        onError: (message) => setSubmitError(message),
        t,
      }),
    );
  }

  return (
    <>
      {!hideTrigger && (
        <button
          type="button"
          className="ws-btn ws-btn-primary"
          title={
            defaultParent ? t('shl.wk.newSubUnder', { code: `${project.code}-${defaultParent.number}` }) : undefined
          }
          onClick={() => setOpen(true)}
        >
          <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
          {defaultParent ? t('shl.wk.newSub') : t('workspace.createItem')}
        </button>
      )}
      {open && (
        <Dialog open={open} preventClose={pending} onOpenChange={handleOpenChange}>
          <DialogContent className="w-[min(42rem,calc(100vw-2rem))]">
            <form
              key={sessionKey}
              ref={formRef}
              noValidate
              className="flex min-h-0 flex-1 flex-col"
              onSubmit={handleSubmit}
            >
              <DialogHeader>
                <DialogTitle>{activeParent ? t('shl.wk.newSub') : t('shl.wk.newItem')}</DialogTitle>
                <button
                  type="button"
                  className="ws-btn h-7 border-transparent px-2"
                  aria-label={t('shl.wk.close')}
                  disabled={pending}
                  onClick={closeDialog}
                >
                  <X size={15} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </DialogHeader>
              <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4.5 py-4" tabIndex={0}>
                {topContent}
                {initialPrefill?.notice && (
                  <p
                    role="note"
                    className="m-0 rounded-[var(--ws-radius-md)] border border-[var(--ws-blue-border)] bg-[var(--ws-primary-soft)] px-3 py-2 text-[13px] font-medium text-[var(--ws-primary-hover)]"
                  >
                    {initialPrefill.notice === QUICK_CREATE_REQUIRED_NOTICE
                      ? t('shl.wk.quickCreateRequiredNotice')
                      : initialPrefill.notice}
                  </p>
                )}
                {submitError && (
                  <p role="alert" className="ws-alert m-0">
                    {submitError}
                  </p>
                )}
                {activeParent && (
                  <SelectedParentBanner
                    projectCode={project.code}
                    parent={activeParent}
                    pending={pending}
                    onClear={() => setActiveParent(null)}
                  />
                )}
                <label className={fieldClass}>
                  {t('shl.wk.newTitle')}
                  <input
                    ref={titleInputRef}
                    name="title"
                    required
                    maxLength={240}
                    value={title}
                    disabled={pending}
                    className={`${controlClass} font-medium`}
                    onChange={(event) => {
                      updateForm({ title: event.currentTarget.value });
                      event.currentTarget.setCustomValidity('');
                    }}
                  />
                </label>
                <div className="grid grid-cols-4 gap-3">
                  <div className={fieldClass}>
                    <label htmlFor={`${baseId}-status`}>{t('shl.wk.initialStatus')}</label>
                    <StatusSelect
                      id={`${baseId}-status`}
                      name="statusId"
                      statuses={enabledStatuses}
                      value={explicitStatus}
                      onValueChange={(nextStatus) => updateForm({ explicitStatus: nextStatus })}
                      ariaLabel={t('shl.wk.initialStatus')}
                      allowEmpty={{
                        label: defaultStatus
                          ? t('shl.wk.defaultWithStatus', { name: defaultStatus.name })
                          : t('shl.wk.defaultOpt'),
                      }}
                      disabled={pending}
                    />
                  </div>
                  <div className={fieldClass}>
                    <label htmlFor={`${baseId}-type`}>{t('shl.wk.type')}</label>
                    <ItemTypeSelect
                      id={`${baseId}-type`}
                      name="type"
                      value={type}
                      ariaLabel={t('shl.wk.type')}
                      disabled={pending}
                      onValueChange={(next) => {
                        const nextStatus = allowedStatusOptions(statuses, undefined, next).some(
                          (s) => s.id === explicitStatus,
                        )
                          ? explicitStatus
                          : '';
                        const nextTemplate = itemTemplates?.[next] ?? '';
                        const shouldApplyTemplate = description === '' || description === lastAppliedTemplate;
                        updateForm({
                          type: next,
                          explicitStatus: nextStatus,
                          ...(shouldApplyTemplate
                            ? { description: nextTemplate, lastAppliedTemplate: nextTemplate }
                            : {}),
                        });
                      }}
                    />
                  </div>
                  <div className={fieldClass}>
                    <label htmlFor={`${baseId}-assignee`}>
                      {t('shl.wk.assignee')}
                      {requireAssignee && <RequiredMark />}
                    </label>
                    <MemberCombobox
                      id={`${baseId}-assignee`}
                      name="assigneeId"
                      members={activeMembers}
                      value={assigneeId}
                      onValueChange={(nextAssignee) => updateForm({ assigneeId: nextAssignee })}
                      ariaLabel={t('shl.wk.assignee')}
                      includeUnassigned={!requireAssignee}
                      placeholder={requireAssignee ? t('shl.wk.selectAssignee') : undefined}
                      disabled={pending}
                    />
                  </div>
                  <div className={fieldClass}>
                    <label htmlFor={`${baseId}-priority`}>{t('shl.wk.priority')}</label>
                    <PrioritySelect
                      id={`${baseId}-priority`}
                      name="priority"
                      value={priority}
                      onValueChange={(nextPriority) => updateForm({ priority: nextPriority })}
                      ariaLabel={t('shl.wk.priority')}
                      disabled={pending}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <SchedulePicker
                    baseId={baseId}
                    value={{ startDate, dueDate }}
                    onChange={updateForm}
                    requireStartDate={requireStartDate}
                    requireDueDate={requireDueDate}
                    disabled={pending}
                  />
                  <label className={fieldClass}>
                    <span>
                      {t('shl.wk.estimateDays')}
                      {requireEstimateDays && <RequiredMark />}
                    </span>
                    <input
                      ref={estimateInputRef}
                      name="estimateDays"
                      type="number"
                      min="0"
                      max="999"
                      step="0.01"
                      placeholder={t('shl.wk.estimatePlaceholder')}
                      aria-required={requireEstimateDays || undefined}
                      value={estimateDays}
                      disabled={pending}
                      className={controlClass}
                      onChange={(event) => updateForm({ estimateDays: event.currentTarget.value })}
                    />
                  </label>
                </div>
                {enabledCustomFields.length > 0 && (
                  <CreateItemCustomFields
                    baseId={baseId}
                    fields={enabledCustomFields}
                    values={customValues}
                    disabled={pending}
                    onChange={(fieldId, nextVal) =>
                      setFormState((prev) => ({
                        ...prev,
                        customValues: { ...prev.customValues, [fieldId]: nextVal },
                      }))
                    }
                  />
                )}
                <div className={fieldClass}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor={`${baseId}-description`}>
                      {requireDescription ? t('shl.wk.descRequired') : t('shl.wk.descOptional')}
                      {requireDescription && <RequiredMark />}
                    </label>
                    {showApplyTemplateButton && (
                      <button
                        type="button"
                        className="ws-btn h-6 px-2 text-xs"
                        disabled={pending}
                        onClick={() => updateForm({ description: targetTemplate, lastAppliedTemplate: targetTemplate })}
                      >
                        {t('shl.wk.applyTemplate', { type: getTypeLabelsT(t)[type] })}
                      </button>
                    )}
                  </div>
                  <textarea
                    id={`${baseId}-description`}
                    name="description"
                    rows={5}
                    maxLength={20000}
                    aria-required={requireDescription || undefined}
                    disabled={pending}
                    value={description}
                    onChange={(event) => updateForm({ description: event.currentTarget.value })}
                    placeholder={t('shl.wk.descPlaceholder')}
                    className="min-h-[112px] w-full rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card px-2.5 py-2 text-sm leading-relaxed text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:opacity-60"
                  />
                </div>
              </div>
              <DialogFooter>
                <button type="button" className="ws-btn" disabled={pending} onClick={closeDialog}>
                  {t('shl.wk.cancel')}
                </button>
                <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
                  {pending ? t('shl.wk.creating') : t('shl.wk.create')}
                </button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
