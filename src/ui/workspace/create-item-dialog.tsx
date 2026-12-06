'use client';

import { Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useTransition, type CSSProperties, type FormEvent, type MouseEvent } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/app/projects/[projectId]/actions';
import type { Id, ItemType, Priority } from '@/server/contracts';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { Status } from '@/server/work-items/types';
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

const fieldStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
  fontSize: '13px',
  fontWeight: 500,
  color: 'var(--ws-text)',
  minWidth: 0,
};

const gridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(11rem, 1fr))',
  gap: '12px',
};

const controlStyle: CSSProperties = {
  width: '100%',
  height: '34px',
  padding: '0 10px',
  border: '1px solid var(--ws-border-strong)',
  borderRadius: 'var(--ws-radius-sm)',
  background: 'var(--ws-surface)',
  color: 'var(--ws-text)',
  fontSize: '14px',
};

const toastStyle: CSSProperties = {
  position: 'fixed',
  right: '16px',
  bottom: '16px',
  zIndex: 50,
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: '8px 12px',
  maxWidth: 'min(28rem, calc(100vw - 24px))',
  padding: '10px 14px',
  border: '1px solid var(--ws-status-started-border)',
  borderLeft: '3px solid var(--ws-primary)',
  borderRadius: 'var(--ws-radius-md)',
  background: 'var(--ws-surface)',
  color: 'var(--ws-text)',
  boxShadow: 'var(--ws-shadow-md)',
  fontSize: '13px',
};

const toastTextStyle: CSSProperties = {
  flex: '1 1 auto',
  minWidth: 0,
  overflowWrap: 'anywhere',
};

const toastLinkStyle: CSSProperties = {
  color: 'var(--ws-primary)',
  fontWeight: 600,
  textDecoration: 'none',
  whiteSpace: 'nowrap',
};

const toastCloseStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  height: '24px',
  padding: '0 6px',
  border: '1px solid transparent',
  borderRadius: 'var(--ws-radius-sm)',
  background: 'transparent',
  color: 'var(--ws-text-muted)',
  fontSize: '14px',
  lineHeight: 1,
  cursor: 'pointer',
};

export function CreateItemDialog({ project, statuses, workflow, members = [], createAction, onCreated }: Props) {
  const router = useRouter();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdToast, setCreatedToast] = useState<CreatedItemSummary | null>(null);
  const [pending, startTransition] = useTransition();

  const [type, setType] = useState<ItemType>('task');
  const [explicitStatus, setExplicitStatus] = useState('');
  const enabledStatuses = allowedStatusOptions(statuses, undefined, type);
  const defaultStatus =
    enabledStatuses.find((s) => s.id === workflow?.typeDefaults[type]) ?? enabledStatuses.find((s) => s.isDefault);
  const activeMembers = members.filter((m) => m.active);

  function openDialog() {
    formRef.current?.reset();
    setType('task');
    setExplicitStatus('');
    titleInputRef.current?.setCustomValidity('');
    setSubmitError(null);
    dialogRef.current?.showModal();
  }

  function closeDialog() {
    if (pending) return;
    dialogRef.current?.close();
  }

  function handleClose() {
    setSubmitError(null);
    triggerRef.current?.focus();
  }

  function handleBackdropClick(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === dialogRef.current) {
      closeDialog();
    }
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
        dialogRef.current?.close();
        setCreatedToast(res.item);
        onCreated?.(res.item);
        router.refresh();
      } catch {
        setSubmitError('创建失败，请刷新后重试。');
      }
    });
  }

  return (
    <>
      <button ref={triggerRef} type="button" className="ws-btn ws-btn-primary" onClick={openDialog}>
        <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
        新建工作项
      </button>
      <dialog
        ref={dialogRef}
        className="ws-dialog"
        aria-labelledby={titleId}
        onClose={handleClose}
        onClick={handleBackdropClick}
      >
        <form ref={formRef} onSubmit={handleSubmit}>
          <div className="ws-dialog-header">
            <h2 id={titleId} className="ws-dialog-title">
              新建工作项
            </h2>
            <button
              type="button"
              className="ws-btn"
              aria-label="关闭"
              disabled={pending}
              onClick={closeDialog}
              style={{ height: '28px', padding: '0 8px' }}
            >
              <X size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
          <div className="ws-dialog-body">
            {submitError && (
              <p role="alert" className="ws-alert" style={{ margin: 0 }}>
                {submitError}
              </p>
            )}
            <label style={fieldStyle}>
              新建标题
              <input
                ref={titleInputRef}
                name="title"
                required
                maxLength={240}
                disabled={pending}
                style={controlStyle}
                onChange={(event) => event.currentTarget.setCustomValidity('')}
              />
            </label>
            <div style={gridStyle}>
              <label style={fieldStyle}>
                初始状态
                <select
                  name="statusId"
                  value={explicitStatus}
                  onChange={(event) => setExplicitStatus(event.currentTarget.value)}
                  disabled={pending}
                  style={controlStyle}
                >
                  <option value="">{defaultStatus ? `默认（${defaultStatus.name}）` : '默认'}</option>
                  {enabledStatuses.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label style={fieldStyle}>
                类型
                <select
                  name="type"
                  value={type}
                  disabled={pending}
                  style={controlStyle}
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
              <label style={fieldStyle}>
                负责人
                <select name="assigneeId" defaultValue="" disabled={pending} style={controlStyle}>
                  <option value="">未分配</option>
                  {activeMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName}
                    </option>
                  ))}
                </select>
              </label>
              <label style={fieldStyle}>
                优先级
                <select name="priority" defaultValue="normal" disabled={pending} style={controlStyle}>
                  {(Object.entries(priorityLabels) as [Priority, string][]).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label style={fieldStyle}>
                计划开始日期
                <input name="startDate" type="date" disabled={pending} style={controlStyle} />
              </label>
              <label style={fieldStyle}>
                截止日期
                <input name="dueDate" type="date" disabled={pending} style={controlStyle} />
              </label>
              <label style={fieldStyle}>
                预估人天
                <input
                  name="estimateDays"
                  type="number"
                  min="0"
                  max="999"
                  step="0.01"
                  placeholder="如 1.5"
                  disabled={pending}
                  style={controlStyle}
                />
              </label>
            </div>
          </div>
          <div className="ws-dialog-actions">
            <button type="button" className="ws-btn" disabled={pending} onClick={closeDialog}>
              取消
            </button>
            <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
              {pending ? '创建中...' : '创建'}
            </button>
          </div>
        </form>
      </dialog>
      {createdToast && (
        <div role="status" style={toastStyle}>
          <span style={toastTextStyle}>
            已创建{' '}
            <strong>
              {project.code}-{createdToast.number}
            </strong>{' '}
            · {createdToast.title}
          </span>
          <Link href={`/projects/${project.id}/items/${createdToast.id}`} style={toastLinkStyle}>
            查看详情
          </Link>
          <button type="button" aria-label="关闭提示" style={toastCloseStyle} onClick={() => setCreatedToast(null)}>
            <X size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}
