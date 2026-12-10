'use client';

import type { MouseEvent, PointerEvent } from 'react';
import { cn } from '@/lib/utils';
import type { StatusColor } from '@/shared/contracts';

/** 8-color status/tag dot aligned with `--ws-status-dot` tokens in workspace.css. */
export function CustomFieldDot({ color, className }: { color?: StatusColor | null; className?: string }) {
  return (
    <span className={cn('ws-status-dot shrink-0', className)} data-status-color={color ?? 'slate'} aria-hidden="true" />
  );
}

export type CustomFieldTagProps = {
  label: string;
  color?: StatusColor | null;
  title?: string;
  active?: boolean;
  onClick?: () => void;
  className?: string;
};

/**
 * 8-color custom field pill using workspace `--ws-status-*` tokens.
 * Renders an interactive button (stopping pointer/click propagation for DnD cards) when `onClick` is provided.
 */
export function CustomFieldTag({ label, color, title, active = false, onClick, className }: CustomFieldTagProps) {
  const resolvedColor: StatusColor = color ?? 'slate';
  const baseClass = cn(
    'inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border border-[var(--ws-status-border)] bg-[var(--ws-status-bg)] px-2 py-0.5 text-[11px] font-medium leading-[1.35] text-[var(--ws-status-fg)]',
    onClick &&
      'cursor-pointer transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ws-primary)]',
    active && 'ring-2 ring-[var(--ws-primary)] ring-offset-1',
    className,
  );

  const content = (
    <>
      <CustomFieldDot color={resolvedColor} />
      <span className="truncate">{label}</span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        data-status-color={resolvedColor}
        data-active={active ? 'true' : undefined}
        aria-pressed={active}
        title={title}
        className={baseClass}
        onPointerDown={(event: PointerEvent<HTMLButtonElement>) => {
          event.stopPropagation();
        }}
        onClick={(event: MouseEvent<HTMLButtonElement>) => {
          event.stopPropagation();
          onClick();
        }}
      >
        {content}
      </button>
    );
  }

  return (
    <span data-status-color={resolvedColor} title={title} className={baseClass}>
      {content}
    </span>
  );
}
