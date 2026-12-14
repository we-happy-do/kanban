'use client';

import { X } from 'lucide-react';
import { useState, useTransition, type ReactNode } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useLocale } from '@/ui/i18n/locale-context';

export type ConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  pendingLabel?: string;
  cancelLabel?: string;
  confirmVariant?: 'primary' | 'danger';
  pending?: boolean;
  onConfirm: () => void;
};

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  pendingLabel,
  cancelLabel,
  confirmVariant = 'primary',
  pending = false,
  onConfirm,
}: ConfirmDialogProps) {
  const { t } = useLocale();
  const confirmClass = confirmVariant === 'danger' ? 'ws-btn app-btn-danger' : 'ws-btn ws-btn-primary';

  return (
    <Dialog
      open={open}
      preventClose={pending}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && pending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="w-[min(26rem,calc(100vw-2rem))]">
        {open && (
          <>
            <DialogHeader>
              <DialogTitle className={confirmVariant === 'danger' ? 'text-destructive' : undefined}>
                {title}
              </DialogTitle>
              <button
                type="button"
                className="ws-btn px-2"
                aria-label={t('set.dialog.close')}
                disabled={pending}
                onClick={() => onOpenChange(false)}
              >
                <X size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </DialogHeader>
            <div className="px-5 py-4">
              <DialogDescription className="leading-relaxed wrap-anywhere">{description}</DialogDescription>
            </div>
            <DialogFooter>
              <button type="button" className="ws-btn" disabled={pending} onClick={() => onOpenChange(false)}>
                {cancelLabel ?? t('set.common.cancel')}
              </button>
              <button type="button" className={confirmClass} disabled={pending} onClick={onConfirm}>
                {pending ? (pendingLabel ?? t('set.common.processing')) : (confirmLabel ?? t('set.common.confirm'))}
              </button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export type ConfirmActionButtonProps = {
  triggerLabel: ReactNode;
  triggerClassName?: string;
  triggerAriaLabel?: string;
  triggerTitle?: string;
  disabled?: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  pendingLabel?: string;
  confirmVariant?: 'primary' | 'danger';
  action?: (formData: FormData) => void | Promise<void>;
  onConfirm?: () => void | Promise<void>;
  pending?: boolean;
};

export function ConfirmActionButton({
  triggerLabel,
  triggerClassName = 'ws-btn',
  triggerAriaLabel,
  triggerTitle,
  disabled = false,
  title,
  description,
  confirmLabel,
  pendingLabel,
  confirmVariant = 'primary',
  action,
  onConfirm,
  pending: externalPending = false,
}: ConfirmActionButtonProps) {
  const [open, setOpen] = useState(false);
  const [transitionPending, startTransition] = useTransition();
  const isPending = externalPending || transitionPending;

  function handleConfirm() {
    if (isPending) return;
    if (action) {
      startTransition(async () => {
        try {
          await action(new FormData());
        } finally {
          setOpen(false);
        }
      });
      return;
    }
    if (onConfirm) {
      const result = onConfirm();
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        startTransition(async () => {
          try {
            await result;
          } finally {
            setOpen(false);
          }
        });
      } else {
        setOpen(false);
      }
    }
  }

  return (
    <>
      <button
        type="button"
        className={triggerClassName}
        aria-label={triggerAriaLabel}
        title={triggerTitle}
        disabled={disabled || isPending}
        onClick={() => setOpen(true)}
      >
        {triggerLabel}
      </button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={description}
        confirmLabel={confirmLabel}
        pendingLabel={pendingLabel}
        confirmVariant={confirmVariant}
        pending={isPending}
        onConfirm={handleConfirm}
      />
    </>
  );
}
