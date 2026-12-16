import { createElement, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

import { LocaleProvider } from '@/ui/i18n/locale-context';
import { DatePicker } from '@/ui/date/date-picker';
import { ItemTypeIcon, PriorityIcon } from '@/ui/workspace/item-icons';
import { ItemTypeSelect } from '@/ui/workspace/item-type-select';
import { MemberCombobox } from '@/ui/workspace/member-combobox';
import { WorkspacePopover, type WorkspacePopoverProps } from '@/ui/workspace/popover';
import { PrioritySelect } from '@/ui/workspace/priority-select';
import { StatusSelect } from '@/ui/workspace/status-select';
import { computeKeyboardNextWidth, measureColumnFitWidth } from '@/ui/table/use-column-resize';
import { WorkTableHeader } from '@/ui/table/work-table-header';
import type { Locale } from '@/shared/i18n';
import type { Status } from '@/shared/work-item-types';

const statuses: Status[] = [
  {
    id: 'st-1',
    name: '待办',
    category: 'unstarted',
    color: 'slate',
    position: 0,
    enabled: true,
    isDefault: true,
    applicableTypes: ['task', 'requirement', 'defect'],
  },
];

const LocaleProviderForTest = LocaleProvider as ComponentType<{ initialLocale: Locale }>;

function renderWithLocale(initialLocale: Locale, children: ReactNode): string {
  return renderToStaticMarkup(createElement(LocaleProviderForTest, { initialLocale }, children));
}

function renderPopover(props: Omit<WorkspacePopoverProps, 'children'>): string {
  function PopoverHost() {
    return WorkspacePopover({ ...props, children: () => createElement('div', null, 'body') });
  }
  return renderToStaticMarkup(createElement(PopoverHost));
}

describe('Task 2: iconified enum controls, decluttered cells, and iconOnly WorkspacePopover', () => {
  it('renders PriorityIcon and ItemTypeIcon with data attributes and approved tokens', () => {
    const priHtml = renderToStaticMarkup(createElement(PriorityIcon, { priority: 'urgent' }));
    expect(priHtml).toContain('data-priority-icon="urgent"');
    expect(priHtml).toContain('aria-hidden="true"');

    const typeHtml = renderToStaticMarkup(createElement(ItemTypeIcon, { type: 'defect' }));
    expect(typeHtml).toContain('data-item-type-icon="defect"');
    expect(typeHtml).toContain('aria-hidden="true"');
  });

  it('renders PrioritySelect iconOnly with tooltip + sr-only and preserves non-table text mode', () => {
    const iconHtmlZh = renderWithLocale(
      'zh-CN',
      createElement(PrioritySelect, {
        compact: true,
        lazy: true,
        iconOnly: true,
        value: 'urgent',
        ariaLabel: '优先级',
        onValueChange: vi.fn(),
      }),
    );
    expect(iconHtmlZh).toContain('data-priority-icon="urgent"');
    expect(iconHtmlZh).toContain('title="紧急"');
    expect(iconHtmlZh).toContain('<span class="sr-only">紧急</span>');
    expect(iconHtmlZh).not.toContain('data-slot="select-caret"');

    const iconHtmlEn = renderWithLocale(
      'en',
      createElement(PrioritySelect, {
        compact: true,
        lazy: true,
        iconOnly: true,
        value: 'urgent',
        ariaLabel: 'Priority',
        onValueChange: vi.fn(),
      }),
    );
    expect(iconHtmlEn).toContain('title="Urgent"');
    expect(iconHtmlEn).toContain('<span class="sr-only">Urgent</span>');

    const normalHtml = renderWithLocale(
      'zh-CN',
      createElement(PrioritySelect, {
        lazy: true,
        value: 'urgent',
        ariaLabel: '优先级',
        onValueChange: vi.fn(),
      }),
    );
    expect(normalHtml).toContain('紧急');
    expect(normalHtml).toContain('data-priority="urgent"');
    expect(normalHtml).toContain('data-slot="select-caret"');
    expect(normalHtml).not.toContain('<span class="sr-only">紧急</span>');
  });

  it('renders ItemTypeSelect iconOnly with tooltip + sr-only and preserves non-table text mode', () => {
    const iconHtmlZh = renderWithLocale(
      'zh-CN',
      createElement(ItemTypeSelect, {
        compact: true,
        lazy: true,
        iconOnly: true,
        value: 'defect',
        ariaLabel: '类型',
        onValueChange: vi.fn(),
      }),
    );
    expect(iconHtmlZh).toContain('data-item-type-icon="defect"');
    expect(iconHtmlZh).toContain('title="缺陷"');
    expect(iconHtmlZh).toContain('<span class="sr-only">缺陷</span>');
    expect(iconHtmlZh).not.toContain('data-slot="select-caret"');

    const iconHtmlEn = renderWithLocale(
      'en',
      createElement(ItemTypeSelect, {
        compact: true,
        lazy: true,
        iconOnly: true,
        value: 'defect',
        ariaLabel: 'Type',
        onValueChange: vi.fn(),
      }),
    );
    expect(iconHtmlEn).toContain('title="Bug"');
    expect(iconHtmlEn).toContain('<span class="sr-only">Bug</span>');

    const normalHtml = renderWithLocale(
      'zh-CN',
      createElement(ItemTypeSelect, {
        lazy: true,
        value: 'defect',
        ariaLabel: '类型',
        onValueChange: vi.fn(),
      }),
    );
    expect(normalHtml).toContain('缺陷');
    expect(normalHtml).toContain('data-item-type="defect"');
    expect(normalHtml).toContain('data-slot="select-caret"');
  });

  it('renders MemberCombobox compact unassigned as em-dash + sr-only while keeping non-compact label', () => {
    const compactHtml = renderWithLocale(
      'zh-CN',
      createElement(MemberCombobox, {
        compact: true,
        lazy: true,
        members: [],
        value: null,
        ariaLabel: '负责人',
        onValueChange: vi.fn(),
      }),
    );
    expect(compactHtml).toContain('aria-hidden="true" class="text-muted-foreground">—</span>');
    expect(compactHtml).toContain('<span class="sr-only">未分配</span>');
    expect(compactHtml).toContain('title="未分配"');
    expect(compactHtml).toContain('data-slot="select-caret"');
    expect(compactHtml).toContain('w-full');
    expect(compactHtml).not.toContain('min-w-[6rem]');

    const formHtml = renderWithLocale(
      'zh-CN',
      createElement(MemberCombobox, {
        lazy: true,
        members: [],
        value: null,
        ariaLabel: '负责人',
        onValueChange: vi.fn(),
      }),
    );
    expect(formHtml).toContain('未分配');
    expect(formHtml).not.toContain('<span class="sr-only">未分配</span>');
  });

  it('renders StatusSelect compact and DatePicker compact with w-full min-w-0 and declutter data-slots', () => {
    const statusHtml = renderWithLocale(
      'zh-CN',
      createElement(StatusSelect, {
        compact: true,
        lazy: true,
        statuses,
        value: 'st-1',
        ariaLabel: '状态',
        onValueChange: vi.fn(),
      }),
    );
    expect(statusHtml).toContain('w-full');
    expect(statusHtml).not.toContain('min-w-[5.5rem]');
    expect(statusHtml).toContain('data-slot="select-caret"');

    const dateHtml = renderWithLocale(
      'zh-CN',
      createElement(DatePicker, {
        compact: true,
        value: '2026-12-30',
        ariaLabel: '开始日期',
        schedule: {
          field: 'startDate',
          startDate: '2026-12-30',
          dueDate: '2027-01-07',
          requireStartDate: false,
          requireDueDate: false,
          onCommitSchedule: vi.fn(),
        },
      }),
    );
    expect(dateHtml).toContain('w-full');
    expect(dateHtml).not.toContain('w-[9.5rem]');
    expect(dateHtml).toContain('data-slot="date-clear"');
    expect(dateHtml).toContain('data-slot="date-calendar"');
  });

  it('renders WorkspacePopover iconOnly with sr-only label, title, badge, and no caret', () => {
    const iconPopoverHtml = renderPopover({
      iconOnly: true,
      label: '筛选',
      badge: 2,
      icon: createElement('svg', { 'aria-hidden': 'true' }),
    });
    expect(iconPopoverHtml).toContain('data-icon-only="true"');
    expect(iconPopoverHtml).toContain('title="筛选"');
    expect(iconPopoverHtml).toContain('<span class="sr-only">筛选</span>');
    expect(iconPopoverHtml).toContain('ws-popover-badge');
    expect(iconPopoverHtml).not.toContain('ws-popover-caret');

    const regularPopoverHtml = renderPopover({
      label: '视图',
      icon: createElement('svg', { 'aria-hidden': 'true' }),
    });
    expect(regularPopoverHtml).toContain('ws-popover-trigger-label');
    expect(regularPopoverHtml).toContain('ws-popover-caret');
    expect(regularPopoverHtml).not.toContain('data-icon-only="true"');
  });
});

describe('Task 3: keyboard column resize and WorkTableHeader grid ARIA markup', () => {
  it('computes keyboard resize steps, clamping, and reset commands accurately', () => {
    expect(computeKeyboardNextWidth('status', 112, 'ArrowRight', false)).toBe(128);
    expect(computeKeyboardNextWidth('status', 112, 'ArrowLeft', false)).toBe(96);
    expect(computeKeyboardNextWidth('status', 112, 'ArrowRight', true)).toBe(160);
    expect(computeKeyboardNextWidth('status', 230, 'ArrowRight', true)).toBe(240);
    expect(computeKeyboardNextWidth('status', 90, 'ArrowLeft', false)).toBe(84);
    expect(computeKeyboardNextWidth('title', 1180, 'ArrowRight', true)).toBe(1200);
    expect(computeKeyboardNextWidth('title', 400, 'Home', false)).toBe('reset');
    expect(computeKeyboardNextWidth('status', 140, 'Backspace', false)).toBe('reset');
    expect(computeKeyboardNextWidth('status', 140, 'Delete', false)).toBe('reset');
    expect(computeKeyboardNextWidth('status', 140, 'Enter', false)).toBeNull();
    expect(computeKeyboardNextWidth('status', 140, 'Tab', false)).toBeNull();
  });

  it('renders CSS Grid header ARIA roles, short estimateDays label, sr-only actions header, and resize handles', () => {
    const columns = ['number', 'title', 'status', 'type', 'priority', 'estimateDays'] as const;
    const htmlZh = renderWithLocale(
      'zh-CN',
      createElement(WorkTableHeader, {
        columns,
        locked: false,
        titlePinned: false,
        selectionState: 'none',
        selectionDisabled: false,
        onToggleSelectAll: vi.fn(),
        sort: [{ key: 'number', direction: 'asc' }],
        onSortChange: vi.fn(),
        customFieldById: new Map(),
        resizingCol: 'status',
        getResizeHandleProps: (_col, label) => ({
          role: 'separator',
          'aria-orientation': 'vertical',
          'aria-label': `调整${label}列宽`,
          'aria-valuemin': 48,
          'aria-valuemax': 240,
          'aria-valuenow': 112,
          tabIndex: 0,
          onPointerDown: vi.fn(),
          onPointerMove: vi.fn(),
          onPointerUp: vi.fn(),
          onPointerCancel: vi.fn(),
          onLostPointerCapture: vi.fn(),
          onDoubleClick: vi.fn(),
          onKeyDown: vi.fn(),
        }),
      }),
    );
    expect(htmlZh).toContain('role="rowgroup"');
    expect(htmlZh).toContain('role="row"');
    expect(htmlZh).toContain('role="columnheader"');
    expect(htmlZh).toContain('aria-sort="ascending"');
    expect(htmlZh).toContain('>人天<');
    expect(htmlZh).toContain('<span class="sr-only">操作</span>');
    expect(htmlZh).toContain('data-col-key="status"');
    expect(htmlZh).toContain('data-resizing-target="true"');
    expect((htmlZh.match(/role="separator"/g) ?? []).length).toBe(columns.length);
    expect(htmlZh).toContain('aria-orientation="vertical"');
    expect(htmlZh).toContain('tabindex="0"');
    expect(htmlZh).toContain('aria-hidden="true" class="work-table-filler"');

    const htmlEn = renderWithLocale(
      'en',
      createElement(WorkTableHeader, {
        columns: ['title', 'estimateDays'],
        locked: true,
        titlePinned: true,
        selectionState: 'none',
        selectionDisabled: true,
        onToggleSelectAll: vi.fn(),
        customFieldById: new Map(),
        resizingCol: null,
        getResizeHandleProps: (_col, label) => ({
          role: 'separator',
          'aria-orientation': 'vertical',
          'aria-label': `Resize ${label} column`,
          'aria-valuemin': 72,
          'aria-valuemax': 1200,
          'aria-valuenow': 100,
          tabIndex: 0,
          onPointerDown: vi.fn(),
          onPointerMove: vi.fn(),
          onPointerUp: vi.fn(),
          onPointerCancel: vi.fn(),
          onLostPointerCapture: vi.fn(),
          onDoubleClick: vi.fn(),
          onKeyDown: vi.fn(),
        }),
      }),
    );
    expect(htmlEn).toContain('title="Estimate (days)"');
    expect(htmlEn).toContain('>Est.<');
    expect(htmlEn).toContain('<span class="sr-only">Actions</span>');
    expect(htmlEn).toContain('work-table-pinned');
    expect(htmlEn).not.toContain('work-col-check');
  });

  it('renders em-dash fallback when iconOnly PrioritySelect/ItemTypeSelect receives empty value', () => {
    const emptyPriority = renderWithLocale(
      'zh-CN',
      createElement(PrioritySelect, {
        compact: true,
        lazy: true,
        iconOnly: true,
        value: '',
        placeholder: '全部优先级',
        ariaLabel: '优先级',
        onValueChange: vi.fn(),
      }),
    );
    expect(emptyPriority).toContain('aria-hidden="true">—</span>');
    expect(emptyPriority).toContain('<span class="sr-only">全部优先级</span>');

    const emptyType = renderWithLocale(
      'zh-CN',
      createElement(ItemTypeSelect, {
        compact: true,
        lazy: true,
        iconOnly: true,
        value: '',
        placeholder: '全部类型',
        ariaLabel: '类型',
        onValueChange: vi.fn(),
      }),
    );
    expect(emptyType).toContain('aria-hidden="true">—</span>');
    expect(emptyType).toContain('<span class="sr-only">全部类型</span>');
  });

  it('measures intrinsic fit width for shrinking oversized columns and expanding nested truncated labels', () => {
    const prevWindow = globalThis.window;
    const fakeComputedStyle = () => ({ paddingLeft: '10px', paddingRight: '10px', font: '12px sans-serif' });
    (globalThis as { window?: unknown }).window = { getComputedStyle: fakeComputedStyle };

    try {
      const makeLeafTruncate = (scrollWidth: number) => ({
        scrollWidth,
        querySelector: () => null,
      });

      // Scenario 1: Over-widened status column (cell=220, w-full trigger=200), short leaf label=42px, header=32px.
      const shortLeaf = makeLeafTruncate(42);
      const outerWrap = {
        scrollWidth: 60,
        querySelector: (sel: string) => (sel === '.truncate' ? shortLeaf : null),
      };
      const wideTrigger = {
        tagName: 'BUTTON',
        scrollWidth: 200,
        getAttribute: (name: string) => (name === 'data-slot' ? 'select-trigger' : null),
        querySelector: (sel: string) => (sel === 'input' ? null : sel === '.ws-status-dot' ? {} : null),
        querySelectorAll: (sel: string) => (sel === '.truncate' ? [outerWrap, shortLeaf] : []),
      };
      const headerCell = {
        scrollWidth: 220,
        getAttribute: (name: string) => (name === 'role' ? 'columnheader' : null),
        querySelector: (sel: string) => (sel === '.work-table-th-label' ? { scrollWidth: 32 } : null),
      };
      const wideBodyCell = {
        scrollWidth: 220,
        getAttribute: (name: string) => (name === 'role' ? 'cell' : null),
        firstElementChild: wideTrigger,
        querySelector: (sel: string) => (sel === 'input' ? null : null),
        querySelectorAll: (sel: string) => (sel === '.truncate' ? [outerWrap, shortLeaf] : []),
      };
      const sectionWide = {
        querySelectorAll: () => [headerCell, wideBodyCell],
      } as unknown as HTMLElement;

      const shrunkWidth = measureColumnFitWidth(sectionWide, 'status');
      expect(shrunkWidth).toBeLessThan(140);
      expect(shrunkWidth).toBeGreaterThanOrEqual(84);

      // Scenario 2: Narrow status column (cell=84, outer .truncate clipped to 54), inner leaf .truncate=148px.
      const longLeaf = makeLeafTruncate(148);
      const clippedOuter = {
        scrollWidth: 54,
        querySelector: (sel: string) => (sel === '.truncate' ? longLeaf : null),
      };
      const narrowTrigger = {
        tagName: 'BUTTON',
        scrollWidth: 64,
        getAttribute: (name: string) => (name === 'data-slot' ? 'select-trigger' : null),
        querySelector: (sel: string) => (sel === '.ws-status-dot' ? {} : null),
        querySelectorAll: (sel: string) => (sel === '.truncate' ? [clippedOuter, longLeaf] : []),
      };
      const narrowBodyCell = {
        scrollWidth: 84,
        getAttribute: (name: string) => (name === 'role' ? 'cell' : null),
        firstElementChild: narrowTrigger,
        querySelector: () => null,
        querySelectorAll: (sel: string) => (sel === '.truncate' ? [clippedOuter, longLeaf] : []),
      };
      const sectionNarrow = {
        querySelectorAll: () => [headerCell, narrowBodyCell],
      } as unknown as HTMLElement;

      const expandedWidth = measureColumnFitWidth(sectionNarrow, 'status');
      expect(expandedWidth).toBeGreaterThanOrEqual(190);
      expect(expandedWidth).toBeLessThanOrEqual(240);

      // Scenario 3: Filled optional DatePicker at rest (padding-inline: 6px) must still reserve edit-state pr-11 + shell border.
      const dateInput = {
        value: '2026-12-30',
        placeholder: '—',
        closest: (sel: string) => (sel === '.ws-date-trigger' ? dateShell : null),
      };
      const dateShell = {
        querySelector: (sel: string) =>
          sel === '[data-slot="date-clear"]' || sel === '[data-slot="date-calendar"]' ? {} : null,
      };
      const dateHeaderCell = {
        scrollWidth: 112,
        getAttribute: (name: string) => (name === 'role' ? 'columnheader' : null),
        querySelector: (sel: string) => (sel === '.work-table-th-label' ? { scrollWidth: 48 } : null),
      };
      const dateBodyCell = {
        scrollWidth: 112,
        getAttribute: (name: string) => (name === 'role' ? 'cell' : null),
        firstElementChild: dateShell,
        querySelector: (sel: string) =>
          sel.startsWith('input') ? dateInput : sel === '.ws-date-trigger' ? dateShell : null,
      };
      const prevGetComputedStyle = (globalThis.window as { getComputedStyle: unknown }).getComputedStyle;
      (globalThis.window as { getComputedStyle: unknown }).getComputedStyle = (el: unknown) => {
        if (el === dateInput) {
          return { paddingLeft: '6px', paddingRight: '6px', borderLeftWidth: '0px', borderRightWidth: '0px', font: '' };
        }
        if (el === dateShell) {
          return { borderLeftWidth: '1px', borderRightWidth: '1px' };
        }
        return fakeComputedStyle();
      };
      const sectionDate = {
        querySelectorAll: () => [dateHeaderCell, dateBodyCell],
      } as unknown as HTMLElement;
      const dateFitWidth = measureColumnFitWidth(sectionDate, 'startDate');
      (globalThis.window as { getComputedStyle: unknown }).getComputedStyle = prevGetComputedStyle;
      // 10 chars * 7.5px = 75px text + 50px (pl-1.5 pr-11) + 2px shell border + 24px cell padding >= 151px
      expect(dateFitWidth).toBeGreaterThanOrEqual(151);
      expect(dateFitWidth).toBeLessThanOrEqual(180);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });
});
