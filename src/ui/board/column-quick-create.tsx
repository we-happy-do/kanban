'use client';

import { Plus } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';

type Props = {
  statusName: string;
  busy: boolean;
  disabledReason?: string;
  onSubmit: (title: string, onDone: () => void) => void;
};

/** Inline quick-create input rendered in the footer of a board column. */
export function ColumnQuickCreate({ statusName, busy, disabledReason, onSubmit }: Props) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function cancel() {
    setTitle('');
    setLocalError(null);
    setOpen(false);
    queueMicrotask(() => triggerRef.current?.focus());
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim()) {
      setLocalError('标题不能为空');
      inputRef.current?.focus();
      return;
    }
    setLocalError(null);
    onSubmit(title, () => {
      setTitle('');
      setLocalError(null);
      setOpen(false);
    });
  }

  return (
    <div className="board-quick-add">
      {open && !disabledReason ? (
        <form className="board-quick-add-form" onSubmit={handleSubmit}>
          <input
            ref={inputRef}
            type="text"
            className="board-quick-add-input"
            aria-label={`在${statusName}列快速新建`}
            aria-invalid={localError ? true : undefined}
            placeholder="输入标题，回车保存..."
            maxLength={240}
            autoFocus
            value={title}
            disabled={busy}
            onChange={(event) => {
              setTitle(event.currentTarget.value);
              if (localError) setLocalError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                cancel();
              }
            }}
          />
          {localError && (
            <p role="alert" className="m-0 text-xs text-[var(--ws-danger-fg)]">
              {localError}
            </p>
          )}
          <div className="board-quick-add-actions">
            <button type="submit" className="ws-btn ws-btn-primary board-quick-add-btn-sm" disabled={busy}>
              创建
            </button>
            <button type="button" className="ws-btn board-quick-add-btn-sm" disabled={busy} onClick={cancel}>
              取消
            </button>
          </div>
        </form>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          className="board-quick-add-trigger disabled:cursor-not-allowed disabled:opacity-50"
          aria-label={disabledReason ?? '+ 快速新建'}
          title={disabledReason}
          disabled={busy || Boolean(disabledReason)}
          onClick={() => setOpen(true)}
        >
          <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
          {disabledReason ? '已退出成员不可新建' : '快速新建'}
        </button>
      )}
    </div>
  );
}
