'use client';

import { ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export type WorkspacePopoverProps = {
  label: ReactNode;
  icon?: ReactNode;
  ariaLabel?: string;
  badge?: number;
  align?: 'left' | 'right';
  panelClassName?: string;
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
  onDismiss,
  children,
}: WorkspacePopoverProps) {
  const [open, setOpen] = useState(false);
  const [shiftX, setShiftX] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const onDismissRef = useRef(onDismiss);
  const panelId = useId();

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  const closeExplicit = useCallback(() => {
    setOpen(false);
    setShiftX(0);
  }, []);

  const dismiss = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    setShiftX(0);
    onDismissRef.current?.();
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  const clampPanel = useCallback(() => {
    const panel = panelRef.current;
    if (!panel) return;
    panel.style.transform = 'none';
    const rect = panel.getBoundingClientRect();
    const margin = 12;
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    let delta = 0;
    if (rect.right > viewportWidth - margin) {
      delta = viewportWidth - margin - rect.right;
    }
    if (rect.left + delta < margin) {
      delta = margin - rect.left;
    }
    const rounded = Math.round(delta);
    setShiftX(rounded);
    panel.style.transform = rounded ? `translateX(${rounded}px)` : '';
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    clampPanel();
    const onResize = () => clampPanel();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open, align, clampPanel]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        dismiss(true);
      }
    };
    const onPointerDown = (event: MouseEvent | PointerEvent) => {
      const target = event.target as Node | null;
      if (target && rootRef.current && !rootRef.current.contains(target)) {
        dismiss(false);
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as Node | null;
      if (target && rootRef.current && !rootRef.current.contains(target)) {
        dismiss(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, [open, dismiss]);

  const toggle = () => {
    if (open) {
      dismiss(false);
    } else {
      setShiftX(0);
      setOpen(true);
    }
  };

  return (
    <div ref={rootRef} className="ws-popover">
      <button
        ref={triggerRef}
        type="button"
        className="ws-popover-trigger"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? panelId : undefined}
        aria-label={ariaLabel}
        onClick={toggle}
      >
        {icon}
        <span className="ws-popover-trigger-label">{label}</span>
        {typeof badge === 'number' && badge > 0 && <span className="ws-popover-badge">{badge}</span>}
        <span className="ws-popover-caret" aria-hidden="true">
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
        </span>
      </button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          className={panelClassName ? `ws-popover-panel ${panelClassName}` : 'ws-popover-panel'}
          data-align={align}
          style={shiftX ? { transform: `translateX(${shiftX}px)` } : undefined}
        >
          {children(closeExplicit)}
        </div>
      )}
    </div>
  );
}
