'use client';

import { Plus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useTransition, type FormEvent } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { Id, ItemType, Priority } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { Status } from '@/shared/work-item-types';
import { DatePicker } from '@/ui/date/date-picker';
import { typeLabels } from '@/ui/table/config';
import { ItemTypeSelect } from './item-type-select';
import { MemberCombobox } from './member-combobox';
import { PrioritySelect } from './priority-select';
import { StatusSelect } from './status-select';
import { notifySuccess } from './toast';
import { allowedStatusOptions, type ProjectWorkflowConfig } from '@/shared/workflow-helpers';

export type CreatedItemSummary = {
  id: Id;
  number: number;
  title: string;
};

type Props = {
  project: ProjectRef;
  statuses: Status[];
  workflow?: ProjectWorkflowConfig;
  members?: ProjectMember[];
  itemTemplates?: ProjectItemTemplatesMap;
  createAction: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
  onCreated?: (item: CreatedItemSummary) => void;
};

const fieldClass = 'flex min-w-0 flex-col gap-1.5 text-[13px] font-medium text-foreground';
const gridClass = 'grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3';
const controlClass =
  'h-9 w-full rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card px-2.5 text-sm text-foreground';

export function CreateItemDialog({
  project,
  statuses,
  workflow,
  members = [],
  itemTemplates,
  createAction,
  onCreated,
}: Props) {
  const router = useRouter();
  const baseId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [type, setType] = useState<ItemType>('task');
  const [explicitStatus, setExplicitStatus] = useState('');
  const [assigneeId, setAssigneeId] = useState<Id | null>(null);
  const [priority, setPriority] = useState<Priority>('normal');
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [description, setDescription] = useState('');
  const [lastAppliedTemplate, setLastAppliedTemplate] = useState('');
  const enabledStatuses = allowedStatusOptions(statuses, undefined, type);
  const defaultStatus =
    enabledStatuses.find((s) => s.id === workflow?.typeDefaults[type]) ?? enabledStatuses.find((s) => s.isDefault);
  const activeMembers = members.filter((m) => m.active);
  const targetTemplate = itemTemplates?.[type] ?? '';
  const showApplyTemplateButton = targetTemplate.length > 0 && description !== targetTemplate;

  function openDialog() {
    const initialTemplate = itemTemplates?.task ?? '';
    setType('task');
    setExplicitStatus('');
    setAssigneeId(null);
    setPriority('normal');
    setStartDate('');
    setDueDate('');
    setDescription(initialTemplate);
    setLastAppliedTemplate(initialTemplate);
    setSubmitError(null);
    setOpen(true);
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
    const input = titleInputRef.current;
    if (input) {
      if (!input.value.trim()) {
        input.setCustomValidity('标题不能为空');
        input.reportValidity();
        return;
      }
      input.setCustomValidity('');
    }
    const form = new FormData(event.currentTarget);
    const title = String(form.get('title') ?? '').trim();
    const statusId = String(form.get('statusId') ?? '').trim() || undefined;
    const type = (String(form.get('type') ?? 'task') || 'task') as ItemType;
    const assigneeId = String(form.get('assigneeId') ?? '').trim() || null;
    const priority = (String(form.get('priority') ?? 'normal') || 'normal') as Priority;
    const startDate = String(form.get('startDate') ?? '').trim() || null;
    const dueDate = String(form.get('dueDate') ?? '').trim() || null;
    const rawEstimate = String(form.get('estimateDays') ?? '').trim();
    let estimateDays: number | null = null;
    if (rawEstimate !== '') {
      const parsed = Number(rawEstimate);
      if (!Number.isFinite(parsed)) {
        setSubmitError('预估人天请输入有效数字。');
        return;
      }
      estimateDays = parsed;
    }

    setSubmitError(null);
    startTransition(async () => {
      try {
        const res = await createAction({
          title,
          description,
          statusId,
          type,
          assigneeId,
          priority,
          startDate,
          dueDate,
          estimateDays,
        });
        if (!res.ok) {
          setSubmitError(res.error);
          return;
        }
        formRef.current?.reset();
        setStartDate('');
        setDueDate('');
        setDescription('');
        setLastAppliedTemplate('');
        setSubmitError(null);
        setOpen(false);
        notifySuccess(`已创建 ${project.code}-${res.item.number} · ${res.item.title}`, {
          actionLabel: '查看详情',
          href: `/projects/${project.id}/items/${res.item.id}`,
        });
        onCreated?.(res.item);
        router.refresh();
      } catch {
        setSubmitError('创建失败，请刷新后重试。');
      }
    });
  }

  return (
    <>
      <button type="button" className="ws-btn ws-btn-primary" onClick={openDialog}>
        <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
        新建工作项
      </button>
      <Dialog open={open} preventClose={pending} onOpenChange={handleOpenChange}>
        <DialogContent>
          <form ref={formRef} className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
            <DialogHeader>
              <DialogTitle>新建工作项</DialogTitle>
              <button
                type="button"
                className="ws-btn h-7 px-2"
                aria-label="关闭"
                disabled={pending}
                onClick={closeDialog}
              >
                <X size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </DialogHeader>
            <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4.5 py-4" tabIndex={0}>
              {submitError && (
                <p role="alert" className="ws-alert m-0">
                  {submitError}
                </p>
              )}
              <label className={fieldClass}>
                新建标题
                <input
                  ref={titleInputRef}
                  name="title"
                  required
                  maxLength={240}
                  disabled={pending}
                  className={controlClass}
                  onChange={(event) => event.currentTarget.setCustomValidity('')}
                />
              </label>
              <div className={gridClass}>
                <div className={fieldClass}>
                  <label htmlFor={`${baseId}-status`}>初始状态</label>
                  <StatusSelect
                    id={`${baseId}-status`}
                    name="statusId"
                    statuses={enabledStatuses}
                    value={explicitStatus}
                    onValueChange={setExplicitStatus}
                    ariaLabel="初始状态"
                    allowEmpty={{ label: defaultStatus ? `默认（${defaultStatus.name}）` : '默认' }}
                    disabled={pending}
                  />
                </div>
                <div className={fieldClass}>
                  <label htmlFor={`${baseId}-type`}>类型</label>
                  <ItemTypeSelect
                    id={`${baseId}-type`}
                    name="type"
                    value={type}
                    ariaLabel="类型"
                    disabled={pending}
                    onValueChange={(next) => {
                      setType(next);
                      if (!allowedStatusOptions(statuses, undefined, next).some((s) => s.id === explicitStatus))
                        setExplicitStatus('');
                      const nextTemplate = itemTemplates?.[next] ?? '';
                      if (description === '' || description === lastAppliedTemplate) {
                        setDescription(nextTemplate);
                        setLastAppliedTemplate(nextTemplate);
                      }
                    }}
                  />
                </div>
                <div className={fieldClass}>
                  <label htmlFor={`${baseId}-assignee`}>负责人</label>
                  <MemberCombobox
                    id={`${baseId}-assignee`}
                    name="assigneeId"
                    members={activeMembers}
                    value={assigneeId}
                    onValueChange={setAssigneeId}
                    ariaLabel="负责人"
                    disabled={pending}
                  />
                </div>
                <div className={fieldClass}>
                  <label htmlFor={`${baseId}-priority`}>优先级</label>
                  <PrioritySelect
                    id={`${baseId}-priority`}
                    name="priority"
                    value={priority}
                    onValueChange={setPriority}
                    ariaLabel="优先级"
                    disabled={pending}
                  />
                </div>
                <div className={fieldClass}>
                  <label htmlFor={`${baseId}-start-date`}>计划开始日期</label>
                  <DatePicker
                    id={`${baseId}-start-date`}
                    name="startDate"
                    value={startDate}
                    onChange={setStartDate}
                    ariaLabel="计划开始日期"
                    disabled={pending}
                  />
                </div>
                <div className={fieldClass}>
                  <label htmlFor={`${baseId}-due-date`}>截止日期</label>
                  <DatePicker
                    id={`${baseId}-due-date`}
                    name="dueDate"
                    value={dueDate}
                    onChange={setDueDate}
                    ariaLabel="截止日期"
                    disabled={pending}
                  />
                </div>
                <label className={fieldClass}>
                  预估人天
                  <input
                    name="estimateDays"
                    type="number"
                    min="0"
                    max="999"
                    step="0.01"
                    placeholder="如 1.5"
                    disabled={pending}
                    className={controlClass}
                  />
                </label>
              </div>
              <div className={fieldClass}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor={`${baseId}-description`}>描述（Markdown，可选）</label>
                  {showApplyTemplateButton && (
                    <button
                      type="button"
                      className="ws-btn h-6 px-2 text-xs"
                      disabled={pending}
                      onClick={() => {
                        setDescription(targetTemplate);
                        setLastAppliedTemplate(targetTemplate);
                      }}
                    >
                      套用「{typeLabels[type]}」模板
                    </button>
                  )}
                </div>
                <textarea
                  id={`${baseId}-description`}
                  name="description"
                  rows={5}
                  maxLength={20000}
                  disabled={pending}
                  value={description}
                  onChange={(event) => setDescription(event.currentTarget.value)}
                  placeholder="支持 Markdown 语法；如项目已配置该类型模板会自动预填"
                  className="min-h-[112px] w-full rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card px-2.5 py-2 font-mono text-[13px] leading-relaxed text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:opacity-60"
                />
              </div>
            </div>
            <DialogFooter>
              <button type="button" className="ws-btn" disabled={pending} onClick={closeDialog}>
                取消
              </button>
              <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
                {pending ? '创建中...' : '创建'}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
