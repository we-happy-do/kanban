'use client';

import { X } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { BulkUpdateOperation } from '@/server/work-items/bulk-commands';
import type { ProjectMember } from '@/server/projects/access';
import type { Id, ItemType, Priority } from '@/shared/contracts';
import type { TableRow } from '@/shared/view-config';
import type { BuiltinRequiredFieldKey, CustomFieldDef, Status } from '@/shared/work-item-types';
import { buildBulkEditOperation, type BulkEditFieldKey } from './bulk-edit-operation';
import { allowedStatusOptions } from '@/shared/workflow-helpers';
import { useLocale } from '@/ui/i18n/locale-context';
import { DatePicker } from '@/ui/date/date-picker';
import { ItemTypeSelect } from '@/ui/workspace/item-type-select';
import { MemberCombobox } from '@/ui/workspace/member-combobox';
import { PrioritySelect } from '@/ui/workspace/priority-select';
import { StatusSelect } from '@/ui/workspace/status-select';

type FieldChoice = BulkEditFieldKey;
export type BulkEditFieldChoice = FieldChoice;

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pickedRows: readonly TableRow[];
  statuses: Status[];
  members: ProjectMember[];
  customFields: CustomFieldDef[];
  requiredBuiltinFields?: readonly BuiltinRequiredFieldKey[];
  pending: boolean;
  initialField?: BulkEditFieldChoice;
  initialType?: ItemType;
  onSubmit: (operation: BulkUpdateOperation) => Promise<{ ok: boolean; error?: string }>;
};

const fieldClass = 'flex min-w-0 flex-col gap-1.5 text-[13px] font-medium text-foreground';
const controlClass =
  'h-9 w-full rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card px-2.5 text-sm text-foreground';

export function BulkEditDialog({
  open,
  onOpenChange,
  pickedRows,
  statuses,
  members,
  customFields,
  requiredBuiltinFields = [],
  pending,
  initialField = 'status',
  initialType = 'task',
  onSubmit,
}: Props) {
  const { t } = useLocale();
  const [prevOpen, setPrevOpen] = useState(open);
  const [field, setField] = useState<FieldChoice>(initialField);
  const [error, setError] = useState<string | null>(null);

  const [typeValue, setTypeValue] = useState<ItemType>(initialType);
  const [typeStatusId, setTypeStatusId] = useState<Id>('');
  const [statusId, setStatusId] = useState<Id>('');
  const [assigneeId, setAssigneeId] = useState<Id | null>(null);
  const [priority, setPriority] = useState<Priority>('normal');
  const [dateValue, setDateValue] = useState('');
  const [clearValue, setClearValue] = useState(false);
  const [estimateText, setEstimateText] = useState('');
  const [singleOptionId, setSingleOptionId] = useState<Id>('');
  const [multiOptionIds, setMultiOptionIds] = useState<Id[]>([]);
  const [numberText, setNumberText] = useState('');

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setField(initialField);
      setError(null);
      setTypeValue(initialType);
      setTypeStatusId('');
      setStatusId('');
      setAssigneeId(null);
      setPriority('normal');
      setDateValue('');
      setClearValue(false);
      setEstimateText('');
      setSingleOptionId('');
      setMultiOptionIds([]);
      setNumberText('');
    }
  }

  const enabledCustomFields = useMemo(() => customFields.filter((f) => f.enabled), [customFields]);
  const activeMembers = useMemo(() => members.filter((m) => m.active), [members]);
  const enabledStatuses = useMemo(() => statuses.filter((s) => s.enabled), [statuses]);

  const activeCustomField = useMemo(() => {
    if (!field.startsWith('cf:')) return null;
    const id = field.slice(3);
    return enabledCustomFields.find((f) => f.id === id) ?? null;
  }, [enabledCustomFields, field]);

  const typeAllowedStatuses = useMemo(
    () => allowedStatusOptions(statuses, undefined, typeValue),
    [statuses, typeValue],
  );
  const typeNeedsStatusRemap = useMemo(() => {
    const allowedSet = new Set(typeAllowedStatuses.map((s) => s.id));
    return pickedRows.some((row) => row.type !== typeValue && !allowedSet.has(row.statusId));
  }, [pickedRows, typeAllowedStatuses, typeValue]);

  const hasRolledUpParent = useMemo(() => pickedRows.some((row) => row.estimateRolledUp), [pickedRows]);
  const isAssigneeRequired = requiredBuiltinFields.includes('assignee');
  const isDateRequired =
    (field === 'startDate' && requiredBuiltinFields.includes('startDate')) ||
    (field === 'dueDate' && requiredBuiltinFields.includes('dueDate'));
  const isEstimateRequired = requiredBuiltinFields.includes('estimateDays');
  const isActiveCustomRequired = Boolean(activeCustomField?.required);
  const enabledMultiOptions = useMemo(
    () =>
      activeCustomField?.fieldType === 'multi_select' ? activeCustomField.options.filter((opt) => opt.enabled) : [],
    [activeCustomField],
  );

  function resetValueState(nextField: FieldChoice) {
    setField(nextField);
    setError(null);
    setClearValue(false);
    setDateValue('');
    setEstimateText('');
    setSingleOptionId('');
    setMultiOptionIds([]);
    setNumberText('');
    setTypeStatusId('');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);

    const built = buildBulkEditOperation(
      {
        field,
        typeValue,
        typeStatusId,
        typeNeedsStatusRemap,
        statusId,
        assigneeId,
        priority,
        dateValue,
        clearValue,
        estimateText,
        singleOptionId,
        multiOptionIds,
        numberText,
        isAssigneeRequired,
        isDateRequired,
        isEstimateRequired,
        isActiveCustomRequired,
        activeCustomField,
      },
      t,
    );
    if ('error' in built) {
      setError(built.error);
      return;
    }
    const operation = built.operation;
    const res = await onSubmit(operation);
    if (!res.ok) {
      setError(res.error ?? t('tbl.bulk.errFailed'));
      return;
    }
    onOpenChange(false);
  }

  const renderClearToggle = (label: string) => (
    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
      <input
        type="checkbox"
        checked={clearValue}
        disabled={pending}
        onChange={(e) => setClearValue(e.currentTarget.checked)}
      />
      {label}
    </label>
  );

  return (
    <Dialog open={open} preventClose={pending} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>{t('tbl.bulk.editTitle', { n: pickedRows.length })}</DialogTitle>
            <button
              type="button"
              className="ws-btn h-7 px-2"
              aria-label={t('tbl.bulk.close')}
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              <X size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </DialogHeader>
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4.5 py-4">
            {error && (
              <p role="alert" className="ws-alert m-0">
                {error}
              </p>
            )}

            <label className={fieldClass}>
              {t('tbl.bulk.fieldToEdit')}
              <select
                aria-label={t('tbl.bulk.fieldToEdit')}
                className={controlClass}
                value={field}
                disabled={pending}
                onChange={(event) => resetValueState(event.currentTarget.value as FieldChoice)}
              >
                <optgroup label={t('tbl.bulk.builtinFields')}>
                  <option value="status">{t('tbl.bulk.fStatus')}</option>
                  <option value="assignee">{t('tbl.bulk.fAssignee')}</option>
                  <option value="priority">{t('tbl.bulk.fPriority')}</option>
                  <option value="type">{t('tbl.bulk.fType')}</option>
                  <option value="startDate">{t('tbl.bulk.fStartDate')}</option>
                  <option value="dueDate">{t('tbl.bulk.fDueDate')}</option>
                  <option value="estimateDays">{t('tbl.bulk.fEstimate')}</option>
                </optgroup>
                {enabledCustomFields.length > 0 && (
                  <optgroup label={t('tbl.bulk.customFields')}>
                    {enabledCustomFields.map((cf) => (
                      <option key={cf.id} value={`cf:${cf.id}`}>
                        {cf.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>

            {field === 'type' && (
              <div className="flex flex-col gap-3">
                <div className={fieldClass}>
                  <span>{t('tbl.bulk.targetType')}</span>
                  <ItemTypeSelect
                    value={typeValue}
                    ariaLabel={t('tbl.bulk.targetType')}
                    disabled={pending}
                    onValueChange={(next) => {
                      setTypeValue(next);
                      setTypeStatusId('');
                    }}
                  />
                </div>
                {typeNeedsStatusRemap && (
                  <div className={fieldClass}>
                    <span>{t('tbl.bulk.incompatStatus')}</span>
                    <StatusSelect
                      statuses={typeAllowedStatuses}
                      value={typeStatusId}
                      ariaLabel={t('tbl.bulk.incompatStatus')}
                      placeholder={t('tbl.bulk.pickTargetStatus')}
                      disabled={pending}
                      onValueChange={setTypeStatusId}
                    />
                    <span className="text-xs font-normal text-muted-foreground">{t('tbl.bulk.incompatHint')}</span>
                  </div>
                )}
              </div>
            )}

            {field === 'status' && (
              <div className={fieldClass}>
                <span>{t('tbl.bulk.targetStatus')}</span>
                <StatusSelect
                  statuses={enabledStatuses}
                  value={statusId}
                  ariaLabel={t('tbl.bulk.ariaTargetStatus')}
                  placeholder={t('tbl.bulk.pickTargetStatus')}
                  disabled={pending}
                  onValueChange={setStatusId}
                />
              </div>
            )}

            {field === 'assignee' && (
              <div className={fieldClass}>
                <span>{t('tbl.bulk.targetAssignee')}</span>
                <MemberCombobox
                  members={activeMembers}
                  value={assigneeId}
                  ariaLabel={t('tbl.bulk.ariaTargetAssignee')}
                  placeholder={isAssigneeRequired ? t('tbl.bulk.pickAssignee') : t('tbl.bulk.unassigned')}
                  includeUnassigned={!isAssigneeRequired}
                  disabled={pending}
                  onValueChange={setAssigneeId}
                />
              </div>
            )}

            {field === 'priority' && (
              <div className={fieldClass}>
                <span>{t('tbl.bulk.targetPriority')}</span>
                <PrioritySelect
                  value={priority}
                  ariaLabel={t('tbl.bulk.ariaTargetPriority')}
                  disabled={pending}
                  onValueChange={(next) => setPriority(next)}
                />
              </div>
            )}

            {(field === 'startDate' || field === 'dueDate') && (
              <div className="flex flex-col gap-2">
                {!isDateRequired && renderClearToggle(t('tbl.bulk.clearDate'))}
                {(isDateRequired || !clearValue) && (
                  <DatePicker
                    value={dateValue}
                    onChange={setDateValue}
                    ariaLabel={field === 'startDate' ? t('tbl.bulk.ariaStartDate') : t('tbl.bulk.ariaDueDate')}
                    placeholder={t('tbl.bulk.pickDate')}
                    required={isDateRequired}
                    disabled={pending}
                  />
                )}
              </div>
            )}

            {field === 'estimateDays' && (
              <div className="flex flex-col gap-2">
                {hasRolledUpParent && (
                  <p className="m-0 rounded-[var(--ws-radius-sm)] border border-[var(--ws-warn-border)] bg-[var(--ws-warn-bg)] px-3 py-2 text-xs text-[var(--ws-warn-fg)]">
                    {t('tbl.bulk.rolledUpWarn')}
                  </p>
                )}
                {!isEstimateRequired && renderClearToggle(t('tbl.bulk.clearEstimate'))}
                {(isEstimateRequired || !clearValue) && (
                  <input
                    type="number"
                    min={0}
                    max={999}
                    step="0.01"
                    aria-label={t('tbl.bulk.ariaEstimate')}
                    placeholder={t('tbl.bulk.estimatePlaceholder')}
                    className={controlClass}
                    value={estimateText}
                    disabled={pending}
                    onChange={(event) => setEstimateText(event.currentTarget.value)}
                  />
                )}
              </div>
            )}

            {activeCustomField && (
              <div className="flex flex-col gap-2">
                {!isActiveCustomRequired &&
                  renderClearToggle(t('tbl.bulk.clearField', { name: activeCustomField.name }))}
                {(isActiveCustomRequired || !clearValue) && activeCustomField.fieldType === 'single_select' && (
                  <select
                    aria-label={t('tbl.bulk.ariaSetField', { name: activeCustomField.name })}
                    className={controlClass}
                    value={singleOptionId}
                    disabled={pending}
                    onChange={(event) => setSingleOptionId(event.currentTarget.value)}
                  >
                    <option value="">{t('tbl.bulk.pickOption')}</option>
                    {activeCustomField.options
                      .filter((opt) => opt.enabled)
                      .map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                  </select>
                )}
                {(isActiveCustomRequired || !clearValue) && activeCustomField.fieldType === 'multi_select' && (
                  <div className="flex flex-col gap-1.5 rounded-[var(--ws-radius-sm)] border border-border p-2.5">
                    {enabledMultiOptions.length === 0 ? (
                      <span className="text-xs text-muted-foreground">{t('tbl.bulk.noOptions')}</span>
                    ) : (
                      enabledMultiOptions.map((opt) => {
                        const checked = multiOptionIds.includes(opt.id);
                        return (
                          <label
                            key={opt.id}
                            className="inline-flex cursor-pointer items-center gap-2 text-sm text-foreground"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={pending}
                              onChange={(event) =>
                                setMultiOptionIds((prev) =>
                                  event.currentTarget.checked ? [...prev, opt.id] : prev.filter((id) => id !== opt.id),
                                )
                              }
                            />
                            {opt.label}
                          </label>
                        );
                      })
                    )}
                  </div>
                )}
                {(isActiveCustomRequired || !clearValue) && activeCustomField.fieldType === 'number' && (
                  <input
                    type="number"
                    step="any"
                    aria-label={t('tbl.bulk.ariaSetField', { name: activeCustomField.name })}
                    placeholder={t('tbl.bulk.enterNumber')}
                    className={controlClass}
                    value={numberText}
                    disabled={pending}
                    onChange={(event) => setNumberText(event.currentTarget.value)}
                  />
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <button type="button" className="ws-btn" disabled={pending} onClick={() => onOpenChange(false)}>
              {t('tbl.bulk.cancel')}
            </button>
            <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
              {t('tbl.bulk.applyTo', { n: pickedRows.length })}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
