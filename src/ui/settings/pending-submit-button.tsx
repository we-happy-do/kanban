'use client';

import type { ComponentProps } from 'react';
import { useFormStatus } from 'react-dom';

export type PendingSubmitButtonProps = Omit<ComponentProps<'button'>, 'type'> & {
  pendingLabel?: string;
};

export function PendingSubmitButton({
  children,
  pendingLabel = '处理中...',
  disabled,
  ...props
}: PendingSubmitButtonProps) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={Boolean(disabled) || pending} aria-busy={pending || undefined} {...props}>
      {pending ? pendingLabel : children}
    </button>
  );
}
