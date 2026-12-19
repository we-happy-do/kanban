'use client';

import { Menu as MenuPrimitive } from '@base-ui/react/menu';
import { Check, ChevronRight } from 'lucide-react';

import { cn } from '@/lib/utils';

const menuPopupClass =
  'max-h-[min(var(--available-height),calc(100vh-24px))] min-w-[10rem] max-w-[calc(100vw-24px)] overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-[var(--ws-shadow-md)] outline-none transition-[opacity,transform] duration-150 ease-out data-[instant]:transition-none data-[starting-style]:scale-95 data-[starting-style]:opacity-0 data-[closed]:pointer-events-none data-[ending-style]:opacity-0 data-[ending-style]:transition-none';

const menuItemBaseClass =
  'relative flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 text-[13px] outline-none select-none transition-colors data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*="size-"])]:size-3.5';

export function DropdownMenu<Payload = unknown>({ modal = false, ...props }: MenuPrimitive.Root.Props<Payload>) {
  return <MenuPrimitive.Root modal={modal} {...props} />;
}
export const DropdownMenuTrigger = MenuPrimitive.Trigger;
export const DropdownMenuGroup = MenuPrimitive.Group;
export const DropdownMenuSub = MenuPrimitive.SubmenuRoot;
export const DropdownMenuRadioGroup = MenuPrimitive.RadioGroup;

type MenuPositionerPickedProps = Pick<
  MenuPrimitive.Positioner.Props,
  | 'anchor'
  | 'positionMethod'
  | 'collisionBoundary'
  | 'collisionAvoidance'
  | 'side'
  | 'sideOffset'
  | 'align'
  | 'alignOffset'
  | 'collisionPadding'
>;

export type DropdownMenuContentProps = MenuPrimitive.Popup.Props &
  MenuPositionerPickedProps & {
    positionerClassName?: string;
  };

export function DropdownMenuContent({
  className,
  positionerClassName,
  anchor,
  positionMethod = 'fixed',
  collisionBoundary,
  collisionAvoidance,
  side = 'bottom',
  sideOffset = 6,
  align = 'end',
  alignOffset = 0,
  collisionPadding = 12,
  ...props
}: DropdownMenuContentProps) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        anchor={anchor}
        positionMethod={positionMethod}
        collisionBoundary={collisionBoundary}
        collisionAvoidance={collisionAvoidance}
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        className={cn('z-[65] outline-none', positionerClassName)}
      >
        <MenuPrimitive.Popup data-slot="dropdown-menu-content" className={cn(menuPopupClass, className)} {...props} />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

export type DropdownMenuSubContentProps = MenuPrimitive.Popup.Props &
  MenuPositionerPickedProps & {
    positionerClassName?: string;
  };

export function DropdownMenuSubContent({
  className,
  positionerClassName,
  anchor,
  positionMethod = 'fixed',
  collisionBoundary,
  collisionAvoidance,
  side = 'inline-end',
  sideOffset = 2,
  align = 'start',
  alignOffset = -4,
  collisionPadding = 12,
  ...props
}: DropdownMenuSubContentProps) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        anchor={anchor}
        positionMethod={positionMethod}
        collisionBoundary={collisionBoundary}
        collisionAvoidance={collisionAvoidance}
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        className={cn('z-[66] outline-none', positionerClassName)}
      >
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-sub-content"
          className={cn(menuPopupClass, className)}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

export type DropdownMenuItemProps = MenuPrimitive.Item.Props & {
  variant?: 'default' | 'destructive';
};

export function DropdownMenuItem({ className, variant = 'default', ...props }: DropdownMenuItemProps) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-variant={variant}
      className={cn(
        menuItemBaseClass,
        variant === 'destructive'
          ? 'text-destructive data-[highlighted]:bg-[var(--ws-danger-bg)] data-[highlighted]:text-destructive'
          : 'text-foreground data-[highlighted]:bg-muted data-[highlighted]:text-foreground',
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuSubTrigger({ className, children, ...props }: MenuPrimitive.SubmenuTrigger.Props) {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="dropdown-menu-sub-trigger"
      className={cn(
        menuItemBaseClass,
        'text-foreground data-[highlighted]:bg-muted data-[highlighted]:text-foreground data-[popup-open]:bg-muted data-[popup-open]:text-foreground',
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRight className="ml-auto size-3.5 text-muted-foreground" aria-hidden="true" />
    </MenuPrimitive.SubmenuTrigger>
  );
}

export function DropdownMenuRadioItem({
  className,
  children,
  closeOnClick = true,
  ...props
}: MenuPrimitive.RadioItem.Props) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      closeOnClick={closeOnClick}
      className={cn(
        menuItemBaseClass,
        'text-foreground data-[highlighted]:bg-muted data-[highlighted]:text-foreground',
        className,
      )}
      {...props}
    >
      <span className="flex w-4 shrink-0 items-center justify-center" aria-hidden="true">
        <MenuPrimitive.RadioItemIndicator>
          <Check className="size-3.5 text-primary" aria-hidden="true" />
        </MenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  );
}

export function DropdownMenuSeparator({ className, ...props }: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn('-mx-1 my-1 h-px bg-border', className)}
      {...props}
    />
  );
}

export function DropdownMenuLabel({ className, ...props }: MenuPrimitive.GroupLabel.Props) {
  return (
    <MenuPrimitive.GroupLabel
      data-slot="dropdown-menu-label"
      className={cn('px-2.5 py-1 text-xs font-medium text-muted-foreground', className)}
      {...props}
    />
  );
}
