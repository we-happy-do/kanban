'use client';

import { Select as SelectPrimitive } from '@base-ui/react/select';
import { Check, ChevronDown } from 'lucide-react';

import { cn } from '@/lib/utils';

export function Select<Value, Multiple extends boolean | undefined = false>({
  modal = false,
  ...props
}: SelectPrimitive.Root.Props<Value, Multiple>) {
  return <SelectPrimitive.Root modal={modal} {...props} />;
}
export const SelectGroup = SelectPrimitive.Group;
export const SelectValue = SelectPrimitive.Value;

export function SelectTrigger({
  className,
  children,
  hideCaret = false,
  ...props
}: SelectPrimitive.Trigger.Props & { hideCaret?: boolean }) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      className={cn(
        'inline-flex h-8 w-full min-w-[7rem] cursor-pointer items-center justify-between gap-2 rounded-sm border border-input bg-card px-2.5 text-[13px] text-foreground transition-colors outline-none select-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:pointer-events-none disabled:opacity-50 data-[placeholder]:text-muted-foreground',
        className,
      )}
      {...props}
    >
      <span className={hideCaret ? 'inline-flex items-center justify-center' : 'truncate'}>{children}</span>
      {!hideCaret && (
        <SelectPrimitive.Icon data-slot="select-caret" className="flex shrink-0 items-center text-muted-foreground">
          <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </SelectPrimitive.Icon>
      )}
    </SelectPrimitive.Trigger>
  );
}

export type SelectContentProps = SelectPrimitive.Popup.Props &
  Pick<
    SelectPrimitive.Positioner.Props,
    'side' | 'sideOffset' | 'align' | 'alignOffset' | 'collisionPadding' | 'alignItemWithTrigger' | 'positionMethod'
  > & {
    positionerClassName?: string;
  };

export function SelectContent({
  className,
  positionerClassName,
  side = 'bottom',
  sideOffset = 6,
  align = 'start',
  alignOffset = 0,
  collisionPadding = 12,
  alignItemWithTrigger = false,
  positionMethod = 'fixed',
  children,
  ...props
}: SelectContentProps) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        alignItemWithTrigger={alignItemWithTrigger}
        positionMethod={positionMethod}
        className={cn('z-[70] outline-none', positionerClassName)}
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          className={cn(
            'max-h-[min(var(--available-height),20rem)] min-w-[var(--anchor-width)] max-w-[calc(100vw-24px)] overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-[var(--ws-shadow-md)] outline-none transition-[opacity,transform] duration-150 ease-out data-[instant]:transition-none data-[starting-style]:scale-95 data-[starting-style]:opacity-0 data-[closed]:pointer-events-none data-[ending-style]:opacity-0 data-[ending-style]:transition-none',
            className,
          )}
          {...props}
        >
          <SelectPrimitive.List data-slot="select-list" className="flex flex-col gap-0.5 outline-none">
            {children}
          </SelectPrimitive.List>
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

export function SelectItem({ className, children, ...props }: SelectPrimitive.Item.Props) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        'relative flex cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-2.5 pl-7 text-[13px] text-foreground outline-none select-none transition-colors data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-muted data-[selected]:font-medium',
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemIndicator className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center text-primary">
        <Check className="size-3.5" strokeWidth={2} aria-hidden="true" />
      </SelectPrimitive.ItemIndicator>
      <SelectPrimitive.ItemText className="truncate">{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

export function SelectLabel({ className, ...props }: SelectPrimitive.GroupLabel.Props) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn('px-2 py-1 text-xs font-medium text-muted-foreground', className)}
      {...props}
    />
  );
}

export function SelectSeparator({ className, ...props }: SelectPrimitive.Separator.Props) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn('-mx-1 my-1 h-px bg-border', className)}
      {...props}
    />
  );
}
