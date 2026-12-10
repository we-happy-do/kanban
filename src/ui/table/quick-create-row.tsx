'use client';

import { useRef, useState, type FormEvent } from 'react';

export type QuickCreateRowProps = {
  groupLabel?: string;
  /** Short ref of the selected parent (e.g. `PROJ-12`); switches the row to subtask creation. */
  parentLabel?: string;
  disabled: boolean;
  onSubmit: (title: string, clear: () => void) => void;
};

/** Inline quick-create input row displayed at the bottom of table groups or lists. */
export function QuickCreateRow({ groupLabel, parentLabel, disabled, onSubmit }: QuickCreateRowProps) {
  const subject = parentLabel ? `在 ${parentLabel} 下快速新建子任务` : '快速新建工作项';
  const [title, setTitle] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(title, () => setTitle(''));
  }

  return (
    <form className="work-quick-create" onSubmit={handleSubmit}>
      <input
        ref={inputRef}
        type="text"
        className="work-quick-create-input"
        aria-label={groupLabel ? `${subject}（${groupLabel}）` : subject}
        placeholder={`+ ${subject}，回车保存...`}
        maxLength={240}
        value={title}
        disabled={disabled}
        onChange={(event) => setTitle(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            setTitle('');
            inputRef.current?.blur();
          }
        }}
      />
      {title.trim().length > 0 && (
        <button type="submit" className="ws-btn ws-btn-primary ws-btn-xs" disabled={disabled}>
          创建
        </button>
      )}
    </form>
  );
}
