'use client';

import { ArrowDown, ArrowRight, ArrowUp, Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, useTransition, type FormEvent, type MouseEvent } from 'react';
import type { ManageProjectStatusInput } from '@/app/projects/[projectId]/actions';
import {
  itemTypeSchema,
  statusCategorySchema,
  type Id,
  type ItemType,
  type StatusCategory,
  type StatusColor,
} from '@/server/contracts';
import type { Status } from '@/server/work-items/types';
import { resolveStatusColor, statusColorOptions } from '@/ui/workspace/status-colors';
import type { ProjectWorkflowConfig } from '@/ui/workspace/workflow-helpers';

import { StatusTypeFields } from '../workspace/status-type-fields';

const categoryNames: Record<StatusCategory, string> = {
  unstarted: '未开始',
  started: '进行中',
  completed: '已完成',
};

const typeLabels: Record<ItemType, string> = {
  task: '任务',
  requirement: '需求',
  defect: '缺陷',
};

type ManageStatusFn = (raw: ManageProjectStatusInput) => Promise<{ ok: true } | { ok: false; error: string }>;

type Props = {
  projectId: Id;
  open: boolean;
  focusAdd?: boolean;
  statuses: Status[];
  workflow?: ProjectWorkflowConfig;
  manageStatus: ManageStatusFn;
  onClose: () => void;
};

export function StatusManagerDialog({
  projectId,
  open,
  focusAdd = false,
  statuses,
  workflow,
  manageStatus,
  onClose,
}: Props) {
  const router = useRouter();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const addInputRef = useRef<HTMLInputElement>(null);
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<StatusCategory>('started');
  const [newColor, setNewColor] = useState<StatusColor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      if (focusAdd) {
        queueMicrotask(() => addInputRef.current?.focus());
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, focusAdd]);

  function handleDialogClose() {
    setError(null);
    onClose();
  }

  function handleBackdropClick(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === dialogRef.current && !pending) {
      dialogRef.current?.close();
    }
  }

  function runMutation(input: ManageProjectStatusInput, onSuccess?: () => void) {
    setError(null);
    startTransition(async () => {
      try {
        const result = await manageStatus(input);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        onSuccess?.();
        router.refresh();
      } catch {
        setError('状态操作失败，请刷新后重试。');
      }
    });
  }

  function handleAddSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setError('状态名称不能为空。');
      addInputRef.current?.focus();
      return;
    }
    const form = event.currentTarget;
    runMutation(
      {
        kind: 'save',
        name: trimmed,
        category: newCategory,
        color: newColor,
        applicableTypes: new FormData(form).getAll('applicableTypes').map((value) => itemTypeSchema.parse(value)),
      },
      () => {
        form.reset();
        setNewName('');
        setNewColor(null);
      },
    );
  }

  return (
    <dialog
      ref={dialogRef}
      className="ws-dialog board-status-dialog"
      aria-labelledby={titleId}
      onClose={handleDialogClose}
      onClick={handleBackdropClick}
    >
      <div className="ws-dialog-header">
        <h2 id={titleId} className="ws-dialog-title">
          管理看板状态
        </h2>
        <button
          type="button"
          className="ws-btn board-btn-icon"
          aria-label="关闭"
          disabled={pending}
          onClick={() => dialogRef.current?.close()}
        >
          <X size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      <div className="ws-dialog-body board-status-dialog-body">
        {error && (
          <p role="alert" className="ws-alert" style={{ margin: 0 }}>
            {error}
          </p>
        )}

        <form className="board-status-add-strip" onSubmit={handleAddSubmit}>
          <StatusTypeFields disabled={pending} />
          <div className="board-status-add-fields">
            <label className="board-status-field board-status-field-grow">
              <span className="board-status-label">新状态名称</span>
              <input
                ref={addInputRef}
                type="text"
                className="board-status-input"
                aria-label="新状态名称"
                placeholder="例如：代码评审中"
                maxLength={120}
                value={newName}
                disabled={pending}
                onChange={(event) => setNewName(event.currentTarget.value)}
              />
            </label>
            <label className="board-status-field">
              <span className="board-status-label">语义分类</span>
              <select
                className="board-status-select"
                aria-label="新状态语义"
                value={newCategory}
                disabled={pending}
                onChange={(event) => setNewCategory(event.currentTarget.value as StatusCategory)}
              >
                {statusCategorySchema.options.map((cat) => (
                  <option key={cat} value={cat}>
                    {categoryNames[cat]}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
              <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
              添加状态
            </button>
          </div>
          <div className="board-status-add-colors">
            <span className="board-status-label">颜色</span>
            <ColorSwatchPicker
              value={newColor}
              category={newCategory}
              disabled={pending}
              labelPrefix="新状态颜色"
              onChange={setNewColor}
            />
          </div>
        </form>

        <ol className="board-status-list">
          {statuses.map((status, index) => (
            <StatusManagerRow
              key={status.id}
              status={status}
              defaultTypes={
                workflow
                  ? itemTypeSchema.options.filter((type) => workflow.typeDefaults[type] === status.id)
                  : status.isDefault
                    ? ['task']
                    : []
              }
              isFirst={index === 0}
              isLast={index === statuses.length - 1}
              pending={pending}
              onValidationError={(msg) => setError(msg)}
              onMutate={runMutation}
            />
          ))}
        </ol>
      </div>

      <div className="ws-dialog-actions">
        <Link href={`/projects/${projectId}/settings#workflow-rules`} className="ws-btn">
          前往项目设置配置流转规则与模板
          <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
        </Link>
        <button type="button" className="ws-btn" disabled={pending} onClick={() => dialogRef.current?.close()}>
          完成
        </button>
      </div>
    </dialog>
  );
}

function StatusManagerRow({
  status,
  defaultTypes,
  isFirst,
  isLast,
  pending,
  onValidationError,
  onMutate,
}: {
  status: Status;
  defaultTypes: ItemType[];
  isFirst: boolean;
  isLast: boolean;
  pending: boolean;
  onValidationError: (message: string) => void;
  onMutate: (input: ManageProjectStatusInput) => void;
}) {
  const [prevStatus, setPrevStatus] = useState(status);
  const [draftName, setDraftName] = useState(status.name);
  const [draftColor, setDraftColor] = useState<StatusColor | null>(status.color);

  if (prevStatus !== status) {
    setPrevStatus(status);
    setDraftName(status.name);
    setDraftColor(status.color);
  }

  const effectiveColor = resolveStatusColor(draftColor, status.category);

  function saveRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed) {
      onValidationError('状态名称不能为空。');
      return;
    }
    const applicableTypes = new FormData(event.currentTarget)
      .getAll('applicableTypes')
      .map((value) => itemTypeSchema.parse(value));
    onMutate({ kind: 'save', id: status.id, name: trimmed, color: draftColor, applicableTypes });
  }

  function pickColor(nextColor: StatusColor | null) {
    const trimmed = draftName.trim();
    if (!trimmed) {
      onValidationError('状态名称不能为空。');
      return;
    }
    setDraftColor(nextColor);
    onMutate({ kind: 'save', id: status.id, name: trimmed, color: nextColor });
  }

  return (
    <li className={status.enabled ? 'board-status-row' : 'board-status-row board-status-row-muted'}>
      <div className="board-status-row-top">
        <form key={status.applicableTypes.join()} className="board-status-rename-form" onSubmit={saveRename}>
          <span className="ws-status-dot" data-status-color={effectiveColor} aria-hidden="true" />
          <input
            type="text"
            className="board-status-input board-status-name-input"
            aria-label={`状态名称 ${status.name}`}
            maxLength={120}
            value={draftName}
            disabled={pending}
            onChange={(event) => setDraftName(event.currentTarget.value)}
          />
          <StatusTypeFields types={status.applicableTypes} disabled={pending} />
          <button type="submit" className="ws-btn board-btn-sm" disabled={pending}>
            保存
          </button>
        </form>

        <div className="board-status-badges">
          <span className="ws-status-pill" data-category={status.category} data-status-color={effectiveColor}>
            {categoryNames[status.category]}
          </span>
          {defaultTypes.map((type) => (
            <span key={type} className="board-status-chip board-status-chip-primary">
              {typeLabels[type]}默认
            </span>
          ))}
          {!status.enabled && <span className="board-status-chip board-status-chip-muted">已停用</span>}
        </div>
      </div>

      <div className="board-status-row-bottom">
        <ColorSwatchPicker
          value={draftColor}
          category={status.category}
          disabled={pending}
          labelPrefix={`颜色 ${status.name}`}
          onChange={pickColor}
        />

        <div className="board-status-row-actions">
          <button
            type="button"
            className="ws-btn board-btn-sm"
            aria-label={`上移 ${status.name}`}
            disabled={pending || isFirst}
            onClick={() => onMutate({ kind: 'reorder', id: status.id, direction: 'up' })}
          >
            <ArrowUp size={14} strokeWidth={1.75} aria-hidden="true" />
            上移
          </button>
          <button
            type="button"
            className="ws-btn board-btn-sm"
            aria-label={`下移 ${status.name}`}
            disabled={pending || isLast}
            onClick={() => onMutate({ kind: 'reorder', id: status.id, direction: 'down' })}
          >
            <ArrowDown size={14} strokeWidth={1.75} aria-hidden="true" />
            下移
          </button>
          <button
            type="button"
            className="ws-btn board-btn-sm"
            aria-label={`${status.enabled ? '停用' : '启用'} ${status.name}`}
            disabled={pending || (status.enabled && defaultTypes.length > 0)}
            onClick={() => onMutate({ kind: 'toggle', id: status.id, enabled: !status.enabled })}
          >
            {status.enabled ? '停用' : '启用'}
          </button>
          {status.category === 'unstarted' &&
            status.enabled &&
            !status.isDefault &&
            status.applicableTypes.includes('task') && (
              <button
                type="button"
                className="ws-btn board-btn-sm"
                aria-label={`设为默认 ${status.name}`}
                disabled={pending}
                onClick={() => onMutate({ kind: 'default', id: status.id })}
              >
                设为默认
              </button>
            )}
        </div>
      </div>
    </li>
  );
}

function ColorSwatchPicker({
  value,
  category,
  disabled,
  labelPrefix,
  onChange,
}: {
  value: StatusColor | null;
  category: StatusCategory;
  disabled: boolean;
  labelPrefix: string;
  onChange: (next: StatusColor | null) => void;
}) {
  const defaultColor = resolveStatusColor(null, category);
  return (
    <div className="board-swatch-group" role="group" aria-label={labelPrefix}>
      <button
        type="button"
        className="board-swatch-default"
        data-active={value === null ? 'true' : undefined}
        aria-pressed={value === null}
        title={`按语义默认（${statusColorOptions.find((c) => c.value === defaultColor)?.label ?? ''}）`}
        disabled={disabled}
        onClick={() => onChange(null)}
      >
        默认
      </button>
      {statusColorOptions.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            className="board-swatch-btn"
            data-active={active ? 'true' : undefined}
            aria-label={`${labelPrefix} ${option.label}`}
            aria-pressed={active}
            title={option.label}
            disabled={disabled}
            onClick={() => onChange(option.value)}
          >
            <span className="board-swatch-dot" style={{ backgroundColor: option.swatch }} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
