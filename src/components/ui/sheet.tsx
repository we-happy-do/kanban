'use client';

import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

export type SheetProps<Payload = unknown> = DialogPrimitive.Root.Props<Payload> & {
  preventClose?: boolean;
};

export function Sheet<Payload = unknown>({
  preventClose = false,
  disablePointerDismissal,
  onOpenChange,
  ...props
}: SheetProps<Payload>) {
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

export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;

export type SheetContentProps = DialogPrimitive.Popup.Props & {
  side?: 'right' | 'left';
  backdropClassName?: string;
};

export function SheetContent({ className, backdropClassName, side = 'right', children, ...props }: SheetContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop
        data-slot="sheet-backdrop"
        className={cn(
          'fixed inset-0 z-50 bg-slate-900/35 transition-opacity duration-200 ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0',
          backdropClassName,
        )}
      />
      <DialogPrimitive.Popup
        data-slot="sheet-content"
        className={cn(
          'fixed inset-y-0 z-50 flex h-full w-[min(820px,64vw)] max-w-[100vw] flex-col bg-card text-card-foreground shadow-[var(--ws-shadow-md)] outline-none transition-transform duration-200 ease-out',
          side === 'right'
            ? 'right-0 border-l border-border data-[ending-style]:translate-x-full data-[starting-style]:translate-x-full'
            : 'left-0 border-r border-border data-[ending-style]:-translate-x-full data-[starting-style]:-translate-x-full',
          className,
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}

export function SheetHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-header"
      className={cn('flex items-center justify-between gap-3 border-b border-border px-5 py-3.5', className)}
      {...props}
    />
  );
}

export function SheetFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn('flex items-center justify-end gap-2 border-t border-border bg-secondary px-5 py-3', className)}
      {...props}
    />
  );
}

export function SheetTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="sheet-title"
      className={cn('m-0 text-[15px] font-semibold text-foreground', className)}
      {...props}
    />
  );
}

export function SheetDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="sheet-description"
      className={cn('m-0 text-[13px] text-muted-foreground', className)}
      {...props}
    />
  );
}
