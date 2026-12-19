'use client';

import { Combobox as ComboboxPrimitive } from '@base-ui/react/combobox';
import { Check, ChevronDown } from 'lucide-react';

import { cn } from '@/lib/utils';

export const Combobox = ComboboxPrimitive.Root;
export const ComboboxValue = ComboboxPrimitive.Value;
export const ComboboxClear = ComboboxPrimitive.Clear;

export function ComboboxTrigger({ className, children, ...props }: ComboboxPrimitive.Trigger.Props) {
  return (
    <ComboboxPrimitive.Trigger
      data-slot="combobox-trigger"
      className={cn(
        'inline-flex h-8 cursor-pointer items-center justify-between gap-2 rounded-sm border border-input bg-card px-2.5 text-[13px] text-foreground transition-colors outline-none select-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:pointer-events-none disabled:opacity-50',
        className,
      )}
      {...props}
    >
      {children ?? <ChevronDown className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />}
    </ComboboxPrimitive.Trigger>
  );
}

export function ComboboxInput({ className, ...props }: ComboboxPrimitive.Input.Props) {
  return (
    <ComboboxPrimitive.Input
      data-slot="combobox-input"
      className={cn(
        'h-8 w-full rounded-sm border border-input bg-card px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-focus-tint disabled:pointer-events-none disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export type ComboboxContentProps = ComboboxPrimitive.Popup.Props &
  Pick<
    ComboboxPrimitive.Positioner.Props,
    'side' | 'sideOffset' | 'align' | 'alignOffset' | 'collisionPadding' | 'positionMethod'
  > & {
    positionerClassName?: string;
  };

export function ComboboxContent({
  className,
  positionerClassName,
  side = 'bottom',
  sideOffset = 6,
  align = 'start',
  alignOffset = 0,
  collisionPadding = 12,
  positionMethod = 'fixed',
  children,
  ...props
}: ComboboxContentProps) {
  return (
    <ComboboxPrimitive.Portal>
      <ComboboxPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        positionMethod={positionMethod}
        className={cn('z-[70] outline-none', positionerClassName)}
      >
        <ComboboxPrimitive.Popup
          data-slot="combobox-content"
          className={cn(
            'max-h-[min(var(--available-height),20rem)] min-w-[var(--anchor-width)] max-w-[calc(100vw-24px)] overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-[var(--ws-shadow-md)] outline-none transition-[opacity,transform] duration-150 ease-out data-[instant]:transition-none data-[starting-style]:scale-95 data-[starting-style]:opacity-0 data-[closed]:pointer-events-none data-[ending-style]:opacity-0 data-[ending-style]:transition-none',
            className,
          )}
          {...props}
        >
          {children}
        </ComboboxPrimitive.Popup>
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  );
}

export function ComboboxList({ className, ...props }: ComboboxPrimitive.List.Props) {
  return (
    <ComboboxPrimitive.List
      data-slot="combobox-list"
      className={cn('flex flex-col gap-0.5 outline-none', className)}
      {...props}
    />
  );
}

export function ComboboxItem({ className, children, ...props }: ComboboxPrimitive.Item.Props) {
  return (
    <ComboboxPrimitive.Item
      data-slot="combobox-item"
      className={cn(
        'relative flex cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-2.5 pl-7 text-[13px] text-foreground outline-none select-none transition-colors data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-muted data-[selected]:font-medium',
        className,
      )}
      {...props}
    >
      <ComboboxPrimitive.ItemIndicator className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center text-primary">
        <Check className="size-3.5" strokeWidth={2} aria-hidden="true" />
      </ComboboxPrimitive.ItemIndicator>
      <span className="truncate">{children}</span>
    </ComboboxPrimitive.Item>
  );
}

export function ComboboxEmpty({ className, ...props }: ComboboxPrimitive.Empty.Props) {
  return (
    <ComboboxPrimitive.Empty
      data-slot="combobox-empty"
      className={cn('px-2.5 py-4 text-center text-xs text-muted-foreground empty:hidden', className)}
      {...props}
    />
  );
}
