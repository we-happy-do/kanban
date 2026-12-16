'use client';

import { useContext, type ComponentProps } from 'react';
import { useFormStatus } from 'react-dom';
import { useLocale } from '@/ui/i18n/locale-context';
import { FormPendingContext } from '@/ui/settings/settings-action-form';

export type PendingSubmitButtonProps = Omit<ComponentProps<'button'>, 'type'> & {
  pendingLabel?: string;
};

export function PendingSubmitButton({ children, pendingLabel, disabled, ...props }: PendingSubmitButtonProps) {
  const { t } = useLocale();
  const { pending: formStatusPending } = useFormStatus();
  const contextPending = useContext(FormPendingContext);
  const pending = formStatusPending || contextPending;
  return (
    <button type="submit" disabled={Boolean(disabled) || pending} aria-busy={pending || undefined} {...props}>
      {pending ? (pendingLabel ?? t('set.common.processing')) : children}
    </button>
  );
}
