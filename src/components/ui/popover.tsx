'use client';

import { Popover as PopoverPrimitive } from '@base-ui/react/popover';

import { cn } from '@/lib/utils';

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverClose = PopoverPrimitive.Close;
export const PopoverTitle = PopoverPrimitive.Title;
export const PopoverDescription = PopoverPrimitive.Description;

export type PopoverContentProps = PopoverPrimitive.Popup.Props &
  Pick<
    PopoverPrimitive.Positioner.Props,
    'anchor' | 'side' | 'sideOffset' | 'align' | 'alignOffset' | 'collisionPadding' | 'positionMethod'
  > & {
    positionerClassName?: string;
  };

export function PopoverContent({
  className,
  positionerClassName,
  anchor,
  side = 'bottom',
  sideOffset = 6,
  align = 'start',
  alignOffset = 0,
  collisionPadding = 12,
  positionMethod = 'fixed',
  role = 'dialog',
  ...props
}: PopoverContentProps) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        anchor={anchor}
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        positionMethod={positionMethod}
        collisionAvoidance={{ side: 'flip', align: 'shift', fallbackAxisSide: 'none' }}
        className={cn('z-[60] outline-none', positionerClassName)}
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          role={role}
          className={cn(
            'max-h-[min(var(--available-height),calc(100vh-1.5rem))] w-max min-w-[13rem] max-w-[min(var(--ws-popover-width,21rem),calc(100vw-1.5rem))] overflow-y-auto rounded-md border border-border bg-popover p-2 text-popover-foreground shadow-[var(--ws-shadow-md)] outline-none transition-[opacity,transform] duration-150 ease-out data-[instant]:transition-none data-[starting-style]:scale-95 data-[starting-style]:opacity-0 data-[closed]:pointer-events-none data-[ending-style]:opacity-0 data-[ending-style]:transition-none',
            className,
          )}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}
