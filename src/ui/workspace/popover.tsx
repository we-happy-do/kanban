'use client';

import { ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

export type WorkspacePopoverProps = {
  label: ReactNode;
  icon?: ReactNode;
  ariaLabel?: string;
  badge?: number;
  align?: 'left' | 'right';
  panelClassName?: string;
  disabled?: boolean;
  onDismiss?: () => void;
  children: (close: () => void) => ReactNode;
};

export function WorkspacePopover({
  label,
  icon,
  ariaLabel,
  badge,
  align = 'left',
  panelClassName,
  disabled = false,
  onDismiss,
  children,
}: WorkspacePopoverProps) {
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const onDismissRef = useRef(onDismiss);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  const closeExplicit = useCallback(() => {
    setOpen(false);
  }, []);

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    openRef.current = nextOpen;
    setOpen(nextOpen);
    if (!nextOpen) {
      queueMicrotask(() => {
        if (!openRef.current) {
          onDismissRef.current?.();
        }
      });
    }
  }, []);

  return (
    <div className="ws-popover">
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          type="button"
          className="ws-popover-trigger gap-1 px-2 min-[1760px]:gap-1.5 min-[1760px]:px-3"
          aria-label={ariaLabel}
          disabled={disabled}
        >
          {icon}
          <span className="ws-popover-trigger-label">{label}</span>
          {typeof badge === 'number' && badge > 0 && <span className="ws-popover-badge">{badge}</span>}
          <span className="ws-popover-caret" aria-hidden="true">
            <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
          </span>
        </PopoverTrigger>
        <PopoverContent
          align={align === 'right' ? 'end' : 'start'}
          finalFocus={(closeType) => closeType === 'keyboard'}
          className={panelClassName}
        >
          {children(closeExplicit)}
        </PopoverContent>
      </Popover>
    </div>
  );
}
