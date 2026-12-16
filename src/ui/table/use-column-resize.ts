'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import type { Id } from '@/shared/contracts';
import type { ColumnKey } from '@/shared/view-config';
import type { CustomFieldDef } from '@/shared/work-item-types';
import { useLocale } from '@/ui/i18n/locale-context';
import { clampColumnWidth, columnCssVarName, getColumnWidthSpec, type ColumnWidthsMap } from './column-sizing';

export const KEYBOARD_RESIZE_STEP = 16;
export const KEYBOARD_RESIZE_SHIFT_STEP = 48;

export type ResizeHandleBindings = {
  role: 'separator';
  'aria-orientation': 'vertical';
  'aria-label': string;
  'aria-valuemin': number;
  'aria-valuemax': number;
  'aria-valuenow': number;
  tabIndex: number;
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLDivElement>) => void;
  onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) => void;
  onDoubleClick: (event: MouseEvent<HTMLDivElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
};

type DragSession = {
  column: ColumnKey;
  pointerId: number;
  startX: number;
  startWidth: number;
  lastWidth: number;
};

export function computeKeyboardNextWidth(
  column: ColumnKey,
  currentWidth: number,
  key: string,
  shiftKey: boolean,
  customFieldById?: ReadonlyMap<Id, CustomFieldDef>,
): number | 'reset' | null {
  if (key === 'Home' || key === 'Backspace' || key === 'Delete') {
    return 'reset';
  }
  const step = shiftKey ? KEYBOARD_RESIZE_SHIFT_STEP : KEYBOARD_RESIZE_STEP;
  if (key === 'ArrowRight') {
    return clampColumnWidth(column, currentWidth + step, customFieldById);
  }
  if (key === 'ArrowLeft') {
    return clampColumnWidth(column, currentWidth - step, customFieldById);
  }
  return null;
}

function escapeAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}

let measureCanvasCtx: CanvasRenderingContext2D | null | undefined;

function measureInlineTextPx(text: string, element: HTMLElement): number {
  if (!text) return 0;
  if (measureCanvasCtx === undefined && typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    measureCanvasCtx = canvas.getContext('2d');
  }
  if (measureCanvasCtx) {
    const style = window.getComputedStyle(element);
    const font =
      style.font ||
      `${style.fontStyle || 'normal'} ${style.fontWeight || '400'} ${style.fontSize || '12px'} ${style.fontFamily || 'sans-serif'}`;
    measureCanvasCtx.font = font;
    const sample = style.fontVariantNumeric?.includes('tabular-nums') ? text.replace(/\d/g, '0') : text;
    const letterSpacing = parsePx(style.letterSpacing);
    return Math.ceil(measureCanvasCtx.measureText(sample).width + Math.max(0, sample.length - 1) * letterSpacing);
  }
  return Math.ceil(text.length * 7.5);
}

function getLeafTruncateNodes(root: HTMLElement): HTMLElement[] {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>('.truncate'));
  return nodes.filter((node) => !node.querySelector('.truncate'));
}

function parsePx(value: string | undefined): number {
  return Number.parseFloat(value ?? '') || 0;
}

function measureInputChromePx(input: HTMLInputElement, cell: HTMLElement): number {
  const inputStyle = window.getComputedStyle(input);
  let paddingLeft = parsePx(inputStyle.paddingLeft);
  let paddingRight = parsePx(inputStyle.paddingRight);
  const inputBorder = parsePx(inputStyle.borderLeftWidth) + parsePx(inputStyle.borderRightWidth);

  const dateShell =
    input.closest?.<HTMLElement>('.ws-date-trigger') ?? cell.querySelector<HTMLElement>('.ws-date-trigger');
  let shellBorder = 0;
  if (dateShell) {
    const shellStyle = window.getComputedStyle(dateShell);
    shellBorder = parsePx(shellStyle.borderLeftWidth) + parsePx(shellStyle.borderRightWidth) || 2;
    const hasClear = Boolean(dateShell.querySelector('[data-slot="date-clear"]'));
    const hasCalendar = Boolean(dateShell.querySelector('[data-slot="date-calendar"]'));
    // At rest globals.css collapses DatePicker input padding-inline to 6px; reserve edit-state button inset so fitted dates stay unclipped on hover/focus.
    const editPaddingRight = hasClear ? 44 : hasCalendar ? 28 : 0;
    paddingLeft = Math.max(paddingLeft, 6);
    paddingRight = Math.max(paddingRight, editPaddingRight);
  } else {
    paddingLeft = Math.max(paddingLeft, 6);
    paddingRight = Math.max(paddingRight, 6);
  }

  return Math.ceil(paddingLeft + paddingRight + inputBorder + shellBorder + 4);
}

function measureCellIntrinsicWidth(cell: HTMLElement): number {
  if (cell.getAttribute('role') === 'columnheader') {
    const labelEl = cell.querySelector<HTMLElement>('.work-table-th-label');
    return labelEl ? labelEl.scrollWidth + 8 : 0;
  }

  const input = cell.querySelector<HTMLInputElement>('input:not([type="hidden"])');
  if (input) {
    const text = input.value || input.placeholder || '';
    return measureInlineTextPx(text, input) + measureInputChromePx(input, cell);
  }

  const first = cell.firstElementChild as HTMLElement | null;
  if (!first) return measureInlineTextPx(cell.textContent.trim(), cell);

  const slot = first.getAttribute('data-slot');
  if (slot === 'multiselect-trigger' || first.classList?.contains('work-cf-chips')) {
    const leaves = getLeafTruncateNodes(first);
    let chipsWidth = 0;
    for (const leaf of leaves) {
      chipsWidth += leaf.scrollWidth + 30;
    }
    if (leaves.length > 1) {
      chipsWidth += (leaves.length - 1) * 4;
    }
    const overflow = first.querySelector<HTMLElement>('[data-slot="multiselect-overflow"]');
    if (overflow) {
      chipsWidth += overflow.scrollWidth + 8;
    }
    return chipsWidth > 0 ? chipsWidth + 16 : 24;
  }

  if (slot === 'select-trigger' || slot === 'combobox-trigger') {
    if (first.getAttribute('data-icon-only') === 'true') {
      return first.scrollWidth;
    }
    const leaves = getLeafTruncateNodes(first);
    if (leaves.length > 0) {
      const maxLeaf = Math.max(...leaves.map((el) => el.scrollWidth));
      const hasLeadingVisual =
        Boolean(first.querySelector('.ws-status-dot')) || Boolean(first.querySelector('[data-status-color]'));
      const chromeAllowance = slot === 'combobox-trigger' ? 40 : hasLeadingVisual ? 34 : 20;
      return maxLeaf + chromeAllowance;
    }
  }

  return first.scrollWidth;
}

export function measureColumnFitWidth(
  sectionEl: HTMLElement,
  column: ColumnKey,
  customFieldById?: ReadonlyMap<Id, CustomFieldDef>,
): number {
  const spec = getColumnWidthSpec(column, customFieldById);
  const selector = `[data-col-key="${escapeAttrValue(column)}"]`;
  const cells = sectionEl.querySelectorAll<HTMLElement>(selector);
  let needed = spec.minWidth;

  for (const cell of cells) {
    const style = window.getComputedStyle(cell);
    const paddingX = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0) + 4;
    const contentWidth = measureCellIntrinsicWidth(cell);
    needed = Math.max(needed, Math.ceil(contentWidth + paddingX));
  }

  return clampColumnWidth(column, needed, customFieldById);
}

export function useColumnResize({
  sectionRef,
  widths,
  customFieldById,
  onCommitWidth,
  onResetWidth,
}: {
  sectionRef: RefObject<HTMLElement | null>;
  widths: ColumnWidthsMap;
  customFieldById?: ReadonlyMap<Id, CustomFieldDef>;
  onCommitWidth: (column: ColumnKey, width: number) => void;
  onResetWidth: (column: ColumnKey) => void;
}) {
  const { t } = useLocale();
  const [resizingCol, setResizingCol] = useState<ColumnKey | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const widthsRef = useRef(widths);
  useEffect(() => {
    widthsRef.current = widths;
  }, [widths]);

  const restoreCssVar = useCallback(
    (column: ColumnKey) => {
      const sectionEl = sectionRef.current;
      if (!sectionEl) return;
      const varName = columnCssVarName(column);
      const stored = widthsRef.current[column];
      if (typeof stored === 'number' && Number.isFinite(stored) && stored > 0) {
        sectionEl.style.setProperty(varName, `${clampColumnWidth(column, stored, customFieldById)}px`);
      } else {
        sectionEl.style.removeProperty(varName);
      }
    },
    [customFieldById, sectionRef],
  );

  useEffect(() => {
    return () => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      restoreCssVar(drag.column);
    };
  }, [restoreCssVar]);

  const getResizeHandleProps = useCallback(
    (column: ColumnKey, label: string): ResizeHandleBindings => {
      const spec = getColumnWidthSpec(column, customFieldById);
      const currentValue = clampColumnWidth(column, widths[column] ?? spec.defaultWidth, customFieldById);

      return {
        role: 'separator',
        'aria-orientation': 'vertical',
        'aria-label': t('tbl.tb.cols.resizeAria', { label }),
        'aria-valuemin': spec.minWidth,
        'aria-valuemax': spec.maxWidth,
        'aria-valuenow': currentValue,
        tabIndex: 0,
        onPointerDown: (event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          const headerEl = event.currentTarget.closest<HTMLElement>('[role="columnheader"]');
          const startWidth = headerEl ? Math.round(headerEl.getBoundingClientRect().width) : currentValue;
          dragRef.current = {
            column,
            pointerId: event.pointerId,
            startX: event.clientX,
            startWidth,
            lastWidth: startWidth,
          };
          event.currentTarget.setPointerCapture?.(event.pointerId);
          setResizingCol(column);
        },
        onPointerMove: (event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId || drag.column !== column) return;
          const next = clampColumnWidth(column, drag.startWidth + (event.clientX - drag.startX), customFieldById);
          if (next === drag.lastWidth) return;
          drag.lastWidth = next;
          sectionRef.current?.style.setProperty(columnCssVarName(column), `${next}px`);
        },
        onPointerUp: (event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId || drag.column !== column) return;
          dragRef.current = null;
          if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
          setResizingCol(null);
          if (drag.lastWidth === drag.startWidth) {
            restoreCssVar(column);
          } else {
            onCommitWidth(column, drag.lastWidth);
          }
        },
        onPointerCancel: (event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId || drag.column !== column) return;
          dragRef.current = null;
          if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
          setResizingCol(null);
          restoreCssVar(column);
        },
        onLostPointerCapture: (event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId || drag.column !== column) return;
          dragRef.current = null;
          setResizingCol(null);
          restoreCssVar(column);
        },
        onDoubleClick: (event) => {
          event.preventDefault();
          event.stopPropagation();
          const sectionEl = sectionRef.current;
          if (column === 'title') {
            sectionEl?.style.removeProperty(columnCssVarName('title'));
            onResetWidth('title');
            return;
          }
          if (!sectionEl) {
            onResetWidth(column);
            return;
          }
          const headerEl = event.currentTarget.closest<HTMLElement>('[role="columnheader"]');
          const renderedWidth = headerEl ? Math.round(headerEl.getBoundingClientRect().width) : currentValue;
          const fitWidth = measureColumnFitWidth(sectionEl, column, customFieldById);
          if (Math.abs(renderedWidth - fitWidth) > 2) {
            sectionEl.style.setProperty(columnCssVarName(column), `${fitWidth}px`);
            onCommitWidth(column, fitWidth);
          } else {
            sectionEl.style.removeProperty(columnCssVarName(column));
            onResetWidth(column);
          }
        },
        onKeyDown: (event) => {
          const headerEl = event.currentTarget.closest<HTMLElement>('[role="columnheader"]');
          const baseWidth = headerEl ? Math.round(headerEl.getBoundingClientRect().width) : currentValue;
          const next = computeKeyboardNextWidth(column, baseWidth, event.key, event.shiftKey, customFieldById);
          if (next === null) return;
          event.preventDefault();
          event.stopPropagation();
          if (next === 'reset') {
            sectionRef.current?.style.removeProperty(columnCssVarName(column));
            onResetWidth(column);
          } else {
            sectionRef.current?.style.setProperty(columnCssVarName(column), `${next}px`);
            onCommitWidth(column, next);
          }
        },
      };
    },
    [customFieldById, onCommitWidth, onResetWidth, restoreCssVar, sectionRef, t, widths],
  );

  return { resizingCol, getResizeHandleProps };
}
