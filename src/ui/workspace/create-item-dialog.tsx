'use client';

import { useId, useRef, type CSSProperties, type FormEvent, type MouseEvent } from 'react';
import type { Status } from '@/server/work-items/types';

type Props = {
  statuses: Status[];
  createAction: (form: FormData) => Promise<void>;
};

const fieldStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
  fontSize: '13px',
  fontWeight: 500,
  color: 'var(--ws-text)',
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

export function CreateItemDialog({ statuses, createAction }: Props) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const enabledStatuses = statuses.filter((s) => s.enabled);

  function openDialog() {
    formRef.current?.reset();
    titleInputRef.current?.setCustomValidity('');
    dialogRef.current?.showModal();
  }

  function closeDialog() {
    dialogRef.current?.close();
  }

  function handleClose() {
    triggerRef.current?.focus();
  }

  function handleBackdropClick(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === dialogRef.current) {
      closeDialog();
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const input = titleInputRef.current;
    if (input) {
      if (!input.value.trim()) {
        event.preventDefault();
        input.setCustomValidity('标题不能为空');
        input.reportValidity();
        return;
      }
      input.setCustomValidity('');
    }
    dialogRef.current?.close();
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="ws-btn ws-btn-primary"
        onClick={openDialog}
      >
        新建工作项
      </button>
      <dialog
        ref={dialogRef}
        className="ws-dialog"
        aria-labelledby={titleId}
        onClose={handleClose}
        onClick={handleBackdropClick}
      >
        <form ref={formRef} action={createAction} onSubmit={handleSubmit}>
          <div className="ws-dialog-header">
            <h2 id={titleId} className="ws-dialog-title">
              新建工作项
            </h2>
            <button
              type="button"
              className="ws-btn"
              aria-label="关闭"
              onClick={closeDialog}
              style={{ height: '28px', padding: '0 8px' }}
            >
              ×
            </button>
          </div>
          <div className="ws-dialog-body">
            <label style={fieldStyle}>
              新建标题
              <input
                ref={titleInputRef}
                name="title"
                required
                maxLength={240}
                style={controlStyle}
                onChange={(event) => event.currentTarget.setCustomValidity('')}
              />
            </label>
            <label style={fieldStyle}>
              初始状态
              <select name="statusId" defaultValue="" style={controlStyle}>
                <option value="">默认</option>
                {enabledStatuses.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="ws-dialog-actions">
            <button type="button" className="ws-btn" onClick={closeDialog}>
              取消
            </button>
            <button type="submit" className="ws-btn ws-btn-primary">
              创建
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
