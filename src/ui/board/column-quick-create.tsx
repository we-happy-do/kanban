'use client';

import { Plus } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useLocale } from '@/ui/i18n/locale-context';

type Props = {
  statusName: string;
  busy: boolean;
  disabledReason?: string;
  onSubmit: (title: string, onDone: () => void) => void;
};

/** Inline quick-create input rendered in the footer of a board column. */
export function ColumnQuickCreate({ statusName, busy, disabledReason, onSubmit }: Props) {
  const { t } = useLocale();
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
      setLocalError(t('board.titleRequired'));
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
            aria-label={t('board.quickCreateInColumnAria', { status: statusName })}
            aria-invalid={localError ? true : undefined}
            placeholder={t('board.quickCreatePlaceholder')}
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
              {t('board.create')}
            </button>
            <button type="button" className="ws-btn board-quick-add-btn-sm" disabled={busy} onClick={cancel}>
              {t('board.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          className="board-quick-add-trigger disabled:cursor-not-allowed disabled:opacity-50"
          aria-label={disabledReason ?? t('board.quickCreateAria')}
          title={disabledReason}
          disabled={busy || Boolean(disabledReason)}
          onClick={() => setOpen(true)}
        >
          <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
          {disabledReason ? t('board.inactiveMemberDisabled') : t('board.quickCreate')}
        </button>
      )}
    </div>
  );
}
