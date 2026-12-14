'use client';

import type { Menu as MenuPrimitive } from '@base-ui/react/menu';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import type { Id } from '@/shared/contracts';
import type { TableRow } from '@/shared/view-config';
import { translate } from '@/shared/i18n';
import { notifySuccess, notifyWarning } from '../workspace/toast';
import {
  classifyOutsidePressForRowMenu,
  resolveRowContextMenuMode,
  shouldIgnoreRowContextMenu,
  type RowContextMenuMode,
  type RowContextMenuTriggerKind,
} from './row-context-menu-model';

export type RowContextMenuAnchor = { kind: 'point'; x: number; y: number } | { kind: 'element'; element: HTMLElement };

export type RowContextMenuState = {
  rowId: Id;
  mode: RowContextMenuMode;
  triggerKind: RowContextMenuTriggerKind;
  anchor: RowContextMenuAnchor;
};

/** Creates a zero-size virtual element positioned at viewport pointer coordinates. */
export function createPointVirtualAnchor(x: number, y: number) {
  return { getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) };
}

/** Copies text to the clipboard with a fallback textarea and surfaces a status toast. */
export async function copyTextWithFeedback(
  text: string,
  successMessage: string,
  failureMessage: string = translate('zh-CN', 'tbl.row.copyFailed'),
): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      notifySuccess(successMessage);
      return;
    }
  } catch {
    // Fall through to execCommand fallback when Clipboard API is restricted.
  }
  const textarea = document.createElement('textarea');
  try {
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.setAttribute('aria-hidden', 'true');
    textarea.className = 'pointer-events-none fixed -left-[9999px] top-0 opacity-0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    if (ok) notifySuccess(successMessage);
    else notifyWarning(failureMessage);
  } catch {
    notifyWarning(failureMessage);
  } finally {
    textarea.remove();
  }
}

/** Manages single-instance table context menu state, scroll dismissal, and trigger toggle. */
export function useRowContextMenu({ selectedIds, locked }: { selectedIds: ReadonlySet<Id>; locked: boolean }) {
  const [menuState, setMenuState] = useState<RowContextMenuState | null>(null);
  const selectedIdsRef = useRef(selectedIds);
  useEffect(() => {
    selectedIdsRef.current = selectedIds;
  }, [selectedIds]);
  const pendingSwitchRef = useRef(false);
  const switchCleanupRef = useRef<(() => void) | null>(null);
  const isMenuOpen = menuState !== null;

  const clearPendingSwitch = useCallback(() => {
    pendingSwitchRef.current = false;
    switchCleanupRef.current?.();
    switchCleanupRef.current = null;
  }, []);

  const markPendingSwitch = useCallback(() => {
    clearPendingSwitch();
    pendingSwitchRef.current = true;
    const controller = new AbortController();
    let timerId: number | null = null;
    const scheduleClear = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        pendingSwitchRef.current = false;
        switchCleanupRef.current = null;
      }, 0);
      controller.abort();
    };
    window.addEventListener('pointerup', scheduleClear, { capture: true, signal: controller.signal });
    window.addEventListener('pointercancel', scheduleClear, { capture: true, signal: controller.signal });
    switchCleanupRef.current = () => {
      controller.abort();
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [clearPendingSwitch]);

  useEffect(() => clearPendingSwitch, [clearPendingSwitch]);

  useEffect(() => {
    if (!isMenuOpen) return;
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('[data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"]')
      ) {
        return;
      }
      setMenuState(null);
    };
    window.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', handleScroll, { capture: true });
  }, [isMenuOpen]);

  const openFromContextMenu = useCallback(
    (event: MouseEvent<HTMLTableRowElement>, row: TableRow) => {
      if (shouldIgnoreRowContextMenu(event.target)) return;
      event.preventDefault();
      clearPendingSwitch();
      const mode = resolveRowContextMenuMode({
        rowId: row.id,
        selectedIds: selectedIdsRef.current,
        triggerKind: 'contextmenu',
        locked,
      });
      setMenuState({
        rowId: row.id,
        mode,
        triggerKind: 'contextmenu',
        anchor: { kind: 'point', x: event.clientX, y: event.clientY },
      });
    },
    [clearPendingSwitch, locked],
  );

  const openFromButton = useCallback(
    (event: MouseEvent<HTMLButtonElement>, row: TableRow) => {
      event.stopPropagation();
      clearPendingSwitch();
      const button = event.currentTarget;
      setMenuState((prev) => {
        if (prev?.triggerKind === 'button' && prev.rowId === row.id) {
          return null;
        }
        return {
          rowId: row.id,
          mode: 'single',
          triggerKind: 'button',
          anchor: { kind: 'element', element: button },
        };
      });
    },
    [clearPendingSwitch],
  );

  const handleOpenChange = useCallback(
    (nextOpen: boolean, details?: MenuPrimitive.Root.ChangeEventDetails) => {
      if (nextOpen) return;
      if (details?.reason === 'outside-press') {
        const nativeEvent = details.event as { target?: EventTarget | null; button?: number } | undefined;
        const decision = classifyOutsidePressForRowMenu({
          target: nativeEvent?.target ?? null,
          button: nativeEvent?.button,
        });
        if (decision === 'cancel-switch') {
          markPendingSwitch();
          details.cancel();
          return;
        }
      }
      if (details?.reason === 'focus-out' && pendingSwitchRef.current) {
        details.cancel();
        return;
      }
      clearPendingSwitch();
      if (
        details?.reason === 'escape-key' &&
        menuState?.triggerKind === 'button' &&
        menuState.anchor.kind === 'element'
      ) {
        const buttonEl = menuState.anchor.element;
        window.requestAnimationFrame(() => {
          if (buttonEl.isConnected) buttonEl.focus();
        });
      }
      setMenuState(null);
    },
    [clearPendingSwitch, markPendingSwitch, menuState],
  );

  const isButtonOpenFor = useCallback(
    (rowId: Id) => menuState?.triggerKind === 'button' && menuState.rowId === rowId,
    [menuState],
  );

  return {
    menuState,
    activeRowId: menuState?.rowId ?? null,
    closeMenu: useCallback(() => setMenuState(null), []),
    openFromContextMenu,
    openFromButton,
    handleOpenChange,
    isButtonOpenFor,
  };
}
