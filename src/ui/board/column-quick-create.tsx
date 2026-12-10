'use client';

import { Plus } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';

type Props = {
  statusName: string;
  busy: boolean;
  onSubmit: (title: string, onDone: () => void) => void;
};

/** Inline quick-create input rendered in the footer of a board column. */
export function ColumnQuickCreate({ statusName, busy, onSubmit }: Props) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);

  function cancel() {
    setTitle('');
    setOpen(false);
    queueMicrotask(() => triggerRef.current?.focus());
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(title, () => {
      setTitle('');
      setOpen(false);
    });
  }

  return (
    <div className="board-quick-add">
      {open ? (
        <form className="board-quick-add-form" onSubmit={handleSubmit}>
          <input
            type="text"
            className="board-quick-add-input"
            aria-label={`在${statusName}列快速新建`}
            placeholder="输入标题，回车保存..."
            maxLength={240}
            autoFocus
            value={title}
            disabled={busy}
            onChange={(event) => setTitle(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                cancel();
              }
            }}
          />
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
          className="board-quick-add-trigger"
          aria-label="+ 快速新建"
          disabled={busy}
          onClick={() => setOpen(true)}
        >
          <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
          快速新建
        </button>
      )}
    </div>
  );
}
