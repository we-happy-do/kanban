'use client';

import { X } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { BulkUpdateOperation } from '@/server/work-items/bulk-commands';
import type { ProjectMember } from '@/server/projects/access';
import type { Id, ItemType, Priority } from '@/shared/contracts';
import type { TableRow } from '@/shared/view-config';
import type { BuiltinRequiredFieldKey, CustomFieldDef, Status } from '@/shared/work-item-types';
import { columnLabels } from './config';
import { allowedStatusOptions } from '@/shared/workflow-helpers';
import { DatePicker } from '@/ui/date/date-picker';
import { ItemTypeSelect } from '@/ui/workspace/item-type-select';
import { MemberCombobox } from '@/ui/workspace/member-combobox';
import { PrioritySelect } from '@/ui/workspace/priority-select';
import { StatusSelect } from '@/ui/workspace/status-select';

type FieldChoice = 'type' | 'status' | 'assignee' | 'priority' | 'startDate' | 'dueDate' | 'estimateDays' | `cf:${Id}`;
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

    let operation: BulkUpdateOperation;
    if (field === 'type') {
      if (typeNeedsStatusRemap && !typeStatusId) {
        setError('部分所选工作项的当前状态不适用于目标类型，请先选择目标状态。');
        return;
      }
      operation = {
        kind: 'type',
        type: typeValue,
        ...(typeNeedsStatusRemap && typeStatusId ? { statusId: typeStatusId } : {}),
      };
    } else if (field === 'status') {
      if (!statusId) {
        setError('请选择目标状态。');
        return;
      }
      operation = { kind: 'status', statusId };
    } else if (field === 'assignee') {
      if (isAssigneeRequired && !assigneeId) {
        setError('负责人为必填字段，请选择目标负责人。');
        return;
      }
      operation = { kind: 'assignee', assigneeId };
    } else if (field === 'priority') {
      operation = { kind: 'priority', priority };
    } else if (field === 'startDate') {
      if ((isDateRequired || !clearValue) && !dateValue) {
        setError(isDateRequired ? '开始日期为必填字段，请选择日期。' : '请选择开始日期，或勾选清空日期。');
        return;
      }
      operation = { kind: 'startDate', startDate: !isDateRequired && clearValue ? null : dateValue };
    } else if (field === 'dueDate') {
      if ((isDateRequired || !clearValue) && !dateValue) {
        setError(isDateRequired ? '截止日期为必填字段，请选择日期。' : '请选择截止日期，或勾选清空日期。');
        return;
      }
      operation = { kind: 'dueDate', dueDate: !isDateRequired && clearValue ? null : dateValue };
    } else if (field === 'estimateDays') {
      if (!isEstimateRequired && clearValue) {
        operation = { kind: 'estimateDays', estimateDays: null };
      } else {
        const parsed = Number(estimateText.trim());
        if (
          !estimateText.trim() ||
          !Number.isFinite(parsed) ||
          parsed < 0 ||
          parsed > 999 ||
          Math.round(parsed * 100) / 100 !== parsed
        ) {
          setError(
            isEstimateRequired
              ? '请输入 0 到 999 之间的有效数字（最多两位小数）。'
              : '请输入 0 到 999 之间的有效数字（最多两位小数），或勾选清空。',
          );
          return;
        }
        operation = { kind: 'estimateDays', estimateDays: parsed };
      }
    } else if (activeCustomField) {
      if (!isActiveCustomRequired && clearValue) {
        operation = { kind: 'customField', fieldId: activeCustomField.id, value: null };
      } else if (activeCustomField.fieldType === 'single_select') {
        if (!singleOptionId) {
          setError(
            isActiveCustomRequired
              ? `请选择「${activeCustomField.name}」的选项。`
              : `请选择「${activeCustomField.name}」的选项，或勾选清空。`,
          );
          return;
        }
        operation = { kind: 'customField', fieldId: activeCustomField.id, value: singleOptionId };
      } else if (activeCustomField.fieldType === 'multi_select') {
        if (multiOptionIds.length === 0) {
          setError(
            isActiveCustomRequired
              ? `请至少选择一个「${activeCustomField.name}」选项。`
              : `请至少选择一个「${activeCustomField.name}」选项，或勾选清空。`,
          );
          return;
        }
        operation = { kind: 'customField', fieldId: activeCustomField.id, value: multiOptionIds };
      } else {
        const parsed = Number(numberText.trim());
        if (!numberText.trim() || !Number.isFinite(parsed)) {
          setError(
            isActiveCustomRequired
              ? `请输入「${activeCustomField.name}」的有效数字。`
              : `请输入「${activeCustomField.name}」的有效数字，或勾选清空。`,
          );
          return;
        }
        operation = { kind: 'customField', fieldId: activeCustomField.id, value: parsed };
      }
    } else {
      setError('请选择要批量修改的字段。');
      return;
    }

    const res = await onSubmit(operation);
    if (!res.ok) {
      setError(res.error ?? '批量修改失败，请重试。');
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
            <DialogTitle>批量编辑（已选 {pickedRows.length} 项）</DialogTitle>
            <button
              type="button"
              className="ws-btn h-7 px-2"
              aria-label="关闭"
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
              要修改的列
              <select
                aria-label="要修改的列"
                className={controlClass}
                value={field}
                disabled={pending}
                onChange={(event) => resetValueState(event.currentTarget.value as FieldChoice)}
              >
                <optgroup label="内置字段">
                  <option value="status">状态</option>
                  <option value="assignee">负责人</option>
                  <option value="priority">优先级</option>
                  <option value="type">类型</option>
                  <option value="startDate">{columnLabels.startDate}</option>
                  <option value="dueDate">{columnLabels.dueDate}</option>
                  <option value="estimateDays">预估人天</option>
                </optgroup>
                {enabledCustomFields.length > 0 && (
                  <optgroup label="自定义字段">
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
                  <span>目标类型</span>
                  <ItemTypeSelect
                    value={typeValue}
                    ariaLabel="目标类型"
                    disabled={pending}
                    onValueChange={(next) => {
                      setTypeValue(next);
                      setTypeStatusId('');
                    }}
                  />
                </div>
                {typeNeedsStatusRemap && (
                  <div className={fieldClass}>
                    <span>不兼容项的目标状态</span>
                    <StatusSelect
                      statuses={typeAllowedStatuses}
                      value={typeStatusId}
                      ariaLabel="不兼容项的目标状态"
                      placeholder="选择目标状态"
                      disabled={pending}
                      onValueChange={setTypeStatusId}
                    />
                    <span className="text-xs font-normal text-muted-foreground">
                      仅当前状态不适用于目标类型的项会切换到此状态，其余兼容项保持原状态不变。
                    </span>
                  </div>
                )}
              </div>
            )}

            {field === 'status' && (
              <div className={fieldClass}>
                <span>目标状态</span>
                <StatusSelect
                  statuses={enabledStatuses}
                  value={statusId}
                  ariaLabel="批量目标状态"
                  placeholder="选择目标状态"
                  disabled={pending}
                  onValueChange={setStatusId}
                />
              </div>
            )}

            {field === 'assignee' && (
              <div className={fieldClass}>
                <span>目标负责人</span>
                <MemberCombobox
                  members={activeMembers}
                  value={assigneeId}
                  ariaLabel="批量目标负责人"
                  placeholder={isAssigneeRequired ? '请选择负责人' : '未分配'}
                  includeUnassigned={!isAssigneeRequired}
                  disabled={pending}
                  onValueChange={setAssigneeId}
                />
              </div>
            )}

            {field === 'priority' && (
              <div className={fieldClass}>
                <span>目标优先级</span>
                <PrioritySelect
                  value={priority}
                  ariaLabel="批量目标优先级"
                  disabled={pending}
                  onValueChange={(next) => setPriority(next)}
                />
              </div>
            )}

            {(field === 'startDate' || field === 'dueDate') && (
              <div className="flex flex-col gap-2">
                {!isDateRequired && renderClearToggle('清空该日期')}
                {(isDateRequired || !clearValue) && (
                  <DatePicker
                    value={dateValue}
                    onChange={setDateValue}
                    ariaLabel={field === 'startDate' ? '批量开始日期' : '批量截止日期'}
                    placeholder="选择日期"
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
                    所选包含存在未归档子任务的父工作项，其预估人天由子任务自动汇总，提交修改将被拒绝。请先取消勾选这些父工作项。
                  </p>
                )}
                {!isEstimateRequired && renderClearToggle('清空预估人天')}
                {(isEstimateRequired || !clearValue) && (
                  <input
                    type="number"
                    min={0}
                    max={999}
                    step="0.01"
                    aria-label="批量预估人天"
                    placeholder="例如 2.5"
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
                {!isActiveCustomRequired && renderClearToggle(`清空「${activeCustomField.name}」`)}
                {(isActiveCustomRequired || !clearValue) && activeCustomField.fieldType === 'single_select' && (
                  <select
                    aria-label={`批量设置${activeCustomField.name}`}
                    className={controlClass}
                    value={singleOptionId}
                    disabled={pending}
                    onChange={(event) => setSingleOptionId(event.currentTarget.value)}
                  >
                    <option value="">请选择选项</option>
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
                      <span className="text-xs text-muted-foreground">暂无可用选项</span>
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
                    aria-label={`批量设置${activeCustomField.name}`}
                    placeholder="输入数值"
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
              取消
            </button>
            <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
              应用到 {pickedRows.length} 项
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
