'use client';

import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

export type DialogProps<Payload = unknown> = DialogPrimitive.Root.Props<Payload> & {
  preventClose?: boolean;
};

export function Dialog<Payload = unknown>({
  preventClose = false,
  disablePointerDismissal,
  onOpenChange,
  ...props
}: DialogProps<Payload>) {
  return (
    <DialogPrimitive.Root
      disablePointerDismissal={preventClose || disablePointerDismissal}
      onOpenChange={(nextOpen, eventDetails) => {
        if (
          !nextOpen &&
          preventClose &&
          (eventDetails.reason === 'escape-key' || eventDetails.reason === 'outside-press')
        ) {
          eventDetails.cancel();
          return;
        }
        onOpenChange?.(nextOpen, eventDetails);
      }}
      {...props}
    />
  );
}

export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export type DialogContentProps = DialogPrimitive.Popup.Props & {
  backdropClassName?: string;
};

export function DialogContent({ className, backdropClassName, children, ...props }: DialogContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop
        data-slot="dialog-backdrop"
        className={cn(
          'fixed inset-0 z-50 bg-slate-900/35 transition-opacity duration-150 ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0',
          backdropClassName,
        )}
      />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          'fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-2rem)] w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-[var(--ws-shadow-md)] outline-none transition-[opacity,transform] duration-150 ease-out data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0',
          className,
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}

export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex items-center justify-between gap-3 border-b border-border px-4.5 py-3.5', className)}
      {...props}
    />
  );
}

export function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('m-0 text-[15px] font-semibold text-foreground', className)}
      {...props}
    />
  );
}

export function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('m-0 text-[13px] text-muted-foreground', className)}
      {...props}
    />
  );
}

export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex items-center justify-end gap-2 border-t border-border bg-secondary px-4.5 py-3', className)}
      {...props}
    />
  );
}
