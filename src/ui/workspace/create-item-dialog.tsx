'use client';

import { Plus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/app/projects/[projectId]/actions';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { Id, ItemType, Priority } from '@/server/contracts';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { Status } from '@/server/work-items/types';
import { notifySuccess } from './toast';
import { allowedStatusOptions, type ProjectWorkflowConfig } from './workflow-helpers';
import { priorityLabels, typeLabels } from '@/ui/table/config';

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
  createAction: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
  onCreated?: (item: CreatedItemSummary) => void;
};

const fieldClass = 'flex min-w-0 flex-col gap-1.5 text-[13px] font-medium text-foreground';
const gridClass = 'grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3';
const controlClass =
  'h-[34px] w-full rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card px-2.5 text-sm text-foreground';

export function CreateItemDialog({ project, statuses, workflow, members = [], createAction, onCreated }: Props) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [type, setType] = useState<ItemType>('task');
  const [explicitStatus, setExplicitStatus] = useState('');
  const enabledStatuses = allowedStatusOptions(statuses, undefined, type);
  const defaultStatus =
    enabledStatuses.find((s) => s.id === workflow?.typeDefaults[type]) ?? enabledStatuses.find((s) => s.isDefault);
  const activeMembers = members.filter((m) => m.active);

  function openDialog() {
    setType('task');
    setExplicitStatus('');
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
            <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4.5 py-4">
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
                <label className={fieldClass}>
                  初始状态
                  <select
                    name="statusId"
                    value={explicitStatus}
                    onChange={(event) => setExplicitStatus(event.currentTarget.value)}
                    disabled={pending}
                    className={controlClass}
                  >
                    <option value="">{defaultStatus ? `默认（${defaultStatus.name}）` : '默认'}</option>
                    {enabledStatuses.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={fieldClass}>
                  类型
                  <select
                    name="type"
                    value={type}
                    disabled={pending}
                    className={controlClass}
                    onChange={(event) => {
                      const next = event.currentTarget.value as ItemType;
                      setType(next);
                      if (!allowedStatusOptions(statuses, undefined, next).some((s) => s.id === explicitStatus))
                        setExplicitStatus('');
                    }}
                  >
                    {(Object.entries(typeLabels) as [ItemType, string][]).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={fieldClass}>
                  负责人
                  <select name="assigneeId" defaultValue="" disabled={pending} className={controlClass}>
                    <option value="">未分配</option>
                    {activeMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={fieldClass}>
                  优先级
                  <select name="priority" defaultValue="normal" disabled={pending} className={controlClass}>
                    {(Object.entries(priorityLabels) as [Priority, string][]).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={fieldClass}>
                  计划开始日期
                  <input name="startDate" type="date" disabled={pending} className={controlClass} />
                </label>
                <label className={fieldClass}>
                  截止日期
                  <input name="dueDate" type="date" disabled={pending} className={controlClass} />
                </label>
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
