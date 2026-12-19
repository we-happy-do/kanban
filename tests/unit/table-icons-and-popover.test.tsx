// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ColumnKey } from '@/shared/view-config';
import { DatePicker } from '@/ui/date/date-picker';
import { computeKeyboardNextWidth, measureColumnFitWidth } from '@/ui/table/use-column-resize';
import { WorkTableHeader } from '@/ui/table/work-table-header';
import { ItemTypeIcon, PriorityIcon } from '@/ui/workspace/item-icons';
import { ItemTypeSelect } from '@/ui/workspace/item-type-select';
import { MemberCombobox } from '@/ui/workspace/member-combobox';
import { WorkspacePopover, type WorkspacePopoverProps } from '@/ui/workspace/popover';
import { PrioritySelect } from '@/ui/workspace/priority-select';
import { StatusSelect } from '@/ui/workspace/status-select';
import { makeStatus, renderWithLocale } from '../support/ui-fixtures';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const statuses = [makeStatus({ id: 'st-1', position: 0 })];

function renderPopover(props: Omit<WorkspacePopoverProps, 'children'>) {
  return render(<WorkspacePopover {...props}>{() => <div>body</div>}</WorkspacePopover>);
}

function makeResizeHandleProps(label: string, isEn = false) {
  return {
    role: 'separator' as const,
    'aria-orientation': 'vertical' as const,
    'aria-label': isEn ? `Resize ${label} column` : `调整${label}列宽`,
    'aria-valuemin': isEn ? 72 : 48,
    'aria-valuemax': isEn ? 1200 : 240,
    'aria-valuenow': isEn ? 100 : 112,
    tabIndex: 0,
    onPointerDown: vi.fn(),
    onPointerMove: vi.fn(),
    onPointerUp: vi.fn(),
    onPointerCancel: vi.fn(),
    onLostPointerCapture: vi.fn(),
    onDoubleClick: vi.fn(),
    onKeyDown: vi.fn(),
  };
}

describe('Task 2: iconified enum controls, decluttered cells, and iconOnly WorkspacePopover', () => {
  it('renders PriorityIcon and ItemTypeIcon with data attributes and approved tokens', () => {
    const { container, rerender } = render(<PriorityIcon priority="urgent" />);
    expect(container.querySelector('[data-priority-icon="urgent"][aria-hidden="true"]')).not.toBeNull();
    rerender(<ItemTypeIcon type="defect" />);
    expect(container.querySelector('[data-item-type-icon="defect"][aria-hidden="true"]')).not.toBeNull();
  });

  it('renders PrioritySelect iconOnly with tooltip + sr-only and preserves non-table text mode', () => {
    const rZh = renderWithLocale(
      'zh-CN',
      <PrioritySelect compact lazy iconOnly value="urgent" ariaLabel="优先级" onValueChange={vi.fn()} />,
    );
    expect(rZh.container.querySelector('[data-priority-icon="urgent"]')).not.toBeNull();
    expect(rZh.container.querySelector('[title="紧急"]')).not.toBeNull();
    expect(rZh.container.querySelector('span.sr-only')).toHaveTextContent('紧急');
    expect(rZh.container.querySelector('[data-slot="select-caret"]')).toBeNull();
    rZh.unmount();

    const rEn = renderWithLocale(
      'en',
      <PrioritySelect compact lazy iconOnly value="urgent" ariaLabel="Priority" onValueChange={vi.fn()} />,
    );
    expect(rEn.container.querySelector('[title="Urgent"]')).not.toBeNull();
    expect(rEn.container.querySelector('span.sr-only')).toHaveTextContent('Urgent');
    rEn.unmount();

    const rNorm = renderWithLocale(
      'zh-CN',
      <PrioritySelect lazy value="urgent" ariaLabel="优先级" onValueChange={vi.fn()} />,
    );
    expect(rNorm.container.textContent).toContain('紧急');
    expect(rNorm.container.querySelector('[data-priority="urgent"]')).not.toBeNull();
    expect(rNorm.container.querySelector('[data-slot="select-caret"]')).not.toBeNull();
    expect(rNorm.container.querySelector('span.sr-only')).toBeNull();
  });

  it('renders ItemTypeSelect iconOnly with tooltip + sr-only and preserves non-table text mode', () => {
    const rZh = renderWithLocale(
      'zh-CN',
      <ItemTypeSelect compact lazy iconOnly value="defect" ariaLabel="类型" onValueChange={vi.fn()} />,
    );
    expect(rZh.container.querySelector('[data-item-type-icon="defect"]')).not.toBeNull();
    expect(rZh.container.querySelector('[title="缺陷"]')).not.toBeNull();
    expect(rZh.container.querySelector('span.sr-only')).toHaveTextContent('缺陷');
    expect(rZh.container.querySelector('[data-slot="select-caret"]')).toBeNull();
    rZh.unmount();

    const rEn = renderWithLocale(
      'en',
      <ItemTypeSelect compact lazy iconOnly value="defect" ariaLabel="Type" onValueChange={vi.fn()} />,
    );
    expect(rEn.container.querySelector('[title="Bug"]')).not.toBeNull();
    expect(rEn.container.querySelector('span.sr-only')).toHaveTextContent('Bug');
    rEn.unmount();

    const rNorm = renderWithLocale(
      'zh-CN',
      <ItemTypeSelect lazy value="defect" ariaLabel="类型" onValueChange={vi.fn()} />,
    );
    expect(rNorm.container.textContent).toContain('缺陷');
    expect(rNorm.container.querySelector('[data-item-type="defect"]')).not.toBeNull();
    expect(rNorm.container.querySelector('[data-slot="select-caret"]')).not.toBeNull();
  });

  it('renders MemberCombobox compact unassigned as em-dash + sr-only while keeping non-compact label', () => {
    const rCompact = renderWithLocale(
      'zh-CN',
      <MemberCombobox compact lazy members={[]} value={null} ariaLabel="负责人" onValueChange={vi.fn()} />,
    );
    const trigger = rCompact.container.querySelector('[role="combobox"]');
    expect(rCompact.container.querySelector('[aria-hidden="true"].text-muted-foreground')).toHaveTextContent('—');
    expect(rCompact.container.querySelector('span.sr-only')).toHaveTextContent('未分配');
    expect(rCompact.container.querySelector('[title="未分配"]')).not.toBeNull();
    expect(rCompact.container.querySelector('[data-slot="select-caret"]')).not.toBeNull();
    expect(trigger).toHaveClass('w-full');
    expect(trigger).not.toHaveClass('min-w-[6rem]');
    rCompact.unmount();

    const rForm = renderWithLocale(
      'zh-CN',
      <MemberCombobox lazy members={[]} value={null} ariaLabel="负责人" onValueChange={vi.fn()} />,
    );
    expect(rForm.container.textContent).toContain('未分配');
    expect(rForm.container.querySelector('span.sr-only')).toBeNull();
  });

  it('renders StatusSelect compact and DatePicker compact with w-full min-w-0 and declutter data-slots', () => {
    const rStatus = renderWithLocale(
      'zh-CN',
      <StatusSelect compact lazy statuses={statuses} value="st-1" ariaLabel="状态" onValueChange={vi.fn()} />,
    );
    const statusTrigger = rStatus.container.querySelector('[data-slot="select-trigger"]');
    expect(statusTrigger).toHaveClass('w-full');
    expect(statusTrigger).not.toHaveClass('min-w-[5.5rem]');
    expect(rStatus.container.querySelector('[data-slot="select-caret"]')).not.toBeNull();
    rStatus.unmount();

    const rDate = renderWithLocale(
      'zh-CN',
      <DatePicker
        compact
        value="2026-12-30"
        ariaLabel="开始日期"
        schedule={{
          field: 'startDate',
          startDate: '2026-12-30',
          dueDate: '2027-01-07',
          requireStartDate: false,
          requireDueDate: false,
          onCommitSchedule: vi.fn(),
        }}
      />,
    );
    const dateShell = rDate.container.firstElementChild;
    expect(dateShell).toHaveClass('w-full');
    expect(dateShell).not.toHaveClass('w-[9.5rem]');
    expect(rDate.container.querySelector('[data-slot="date-clear"]')).not.toBeNull();
    expect(rDate.container.querySelector('[data-slot="date-calendar"]')).not.toBeNull();
  });

  it('renders WorkspacePopover iconOnly with sr-only label, title, badge, and no caret', () => {
    const p1 = renderPopover({ iconOnly: true, label: '筛选', badge: 2, icon: <svg aria-hidden="true" /> });
    expect(p1.container.querySelector('[data-icon-only="true"][title="筛选"]')).not.toBeNull();
    expect(p1.container.querySelector('span.sr-only')).toHaveTextContent('筛选');
    expect(p1.container.querySelector('.ws-popover-badge')).not.toBeNull();
    expect(p1.container.querySelector('.ws-popover-caret')).toBeNull();
    p1.unmount();

    const p2 = renderPopover({ label: '视图', icon: <svg aria-hidden="true" /> });
    expect(p2.container.querySelector('.ws-popover-trigger-label')).not.toBeNull();
    expect(p2.container.querySelector('.ws-popover-caret')).not.toBeNull();
    expect(p2.container.querySelector('[data-icon-only="true"]')).toBeNull();
  });
});

describe('Task 3: keyboard column resize and WorkTableHeader grid ARIA markup', () => {
  it('computes keyboard resize steps, clamping, and reset commands accurately', () => {
    const cases: Array<[ColumnKey, number, string, boolean, number | 'reset' | null]> = [
      ['status', 112, 'ArrowRight', false, 128],
      ['status', 112, 'ArrowLeft', false, 96],
      ['status', 112, 'ArrowRight', true, 160],
      ['status', 230, 'ArrowRight', true, 240],
      ['status', 90, 'ArrowLeft', false, 84],
      ['title', 1180, 'ArrowRight', true, 1200],
      ['title', 400, 'Home', false, 'reset'],
      ['status', 140, 'Backspace', false, 'reset'],
      ['status', 140, 'Delete', false, 'reset'],
      ['status', 140, 'Enter', false, null],
      ['status', 140, 'Tab', false, null],
    ];
    for (const [col, w, key, shift, expected] of cases) {
      expect(computeKeyboardNextWidth(col, w, key, shift)).toBe(expected);
    }
  });

  it('renders CSS Grid header ARIA roles, short estimateDays label, sr-only actions header, and resize handles', () => {
    const columns = ['number', 'title', 'status', 'type', 'priority', 'estimateDays'] as const;
    const rZh = renderWithLocale(
      'zh-CN',
      <WorkTableHeader
        columns={columns}
        locked={false}
        titlePinned={false}
        selectionState="none"
        selectionDisabled={false}
        onToggleSelectAll={vi.fn()}
        sort={[{ key: 'number', direction: 'asc' }]}
        onSortChange={vi.fn()}
        customFieldById={new Map()}
        resizingCol="status"
        getResizeHandleProps={(_c, label) => makeResizeHandleProps(label)}
      />,
    );
    expect(rZh.container.querySelector('[role="rowgroup"]')).not.toBeNull();
    expect(rZh.container.querySelector('[role="row"]')).not.toBeNull();
    expect(rZh.container.querySelector('[role="columnheader"][aria-sort="ascending"]')).not.toBeNull();
    expect(rZh.container.textContent).toContain('人天');
    expect(rZh.container.querySelector('span.sr-only')).toHaveTextContent('操作');
    expect(rZh.container.querySelector('[data-col-key="status"][data-resizing-target="true"]')).not.toBeNull();
    expect(
      rZh.container.querySelectorAll('[role="separator"][aria-orientation="vertical"][tabindex="0"]'),
    ).toHaveLength(columns.length);
    expect(rZh.container.querySelector('[aria-hidden="true"].work-table-filler')).not.toBeNull();
    rZh.unmount();

    const rEn = renderWithLocale(
      'en',
      <WorkTableHeader
        columns={['title', 'estimateDays']}
        locked
        titlePinned
        selectionState="none"
        selectionDisabled
        onToggleSelectAll={vi.fn()}
        customFieldById={new Map()}
        resizingCol={null}
        getResizeHandleProps={(_c, label) => makeResizeHandleProps(label, true)}
      />,
    );
    expect(rEn.container.querySelector('[title="Estimate (days)"]')).toHaveTextContent('Est.');
    expect(rEn.container.querySelector('span.sr-only')).toHaveTextContent('Actions');
    expect(rEn.container.querySelector('.work-table-pinned')).not.toBeNull();
    expect(rEn.container.querySelector('.work-col-check')).toBeNull();
  });

  it('renders em-dash fallback when iconOnly PrioritySelect/ItemTypeSelect receives empty value', () => {
    const rPri = renderWithLocale(
      'zh-CN',
      <PrioritySelect
        compact
        lazy
        iconOnly
        value=""
        placeholder="全部优先级"
        ariaLabel="优先级"
        onValueChange={vi.fn()}
      />,
    );
    expect(rPri.container.querySelector('[aria-hidden="true"]')).toHaveTextContent('—');
    expect(rPri.container.querySelector('span.sr-only')).toHaveTextContent('全部优先级');
    rPri.unmount();

    const rType = renderWithLocale(
      'zh-CN',
      <ItemTypeSelect compact lazy iconOnly value="" placeholder="全部类型" ariaLabel="类型" onValueChange={vi.fn()} />,
    );
    expect(rType.container.querySelector('[aria-hidden="true"]')).toHaveTextContent('—');
    expect(rType.container.querySelector('span.sr-only')).toHaveTextContent('全部类型');
  });

  it('measures intrinsic fit width for shrinking oversized columns and expanding nested truncated labels', () => {
    const spy = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      paddingLeft: '10px',
      paddingRight: '10px',
      font: '12px sans-serif',
    } as CSSStyleDeclaration);

    const makeStatusSection = (cellW: number, triggerW: number, outerW: number, leafW: number) => {
      const leaf = { scrollWidth: leafW, querySelector: () => null };
      const outer = { scrollWidth: outerW, querySelector: (s: string) => (s === '.truncate' ? leaf : null) };
      const trigger = {
        tagName: 'BUTTON',
        scrollWidth: triggerW,
        getAttribute: (n: string) => (n === 'data-slot' ? 'select-trigger' : null),
        querySelector: (s: string) => (s === '.ws-status-dot' ? {} : null),
        querySelectorAll: (s: string) => (s === '.truncate' ? [outer, leaf] : []),
      };
      const header = {
        scrollWidth: cellW,
        getAttribute: (n: string) => (n === 'role' ? 'columnheader' : null),
        querySelector: (s: string) => (s === '.work-table-th-label' ? { scrollWidth: 32 } : null),
      };
      const body = {
        scrollWidth: cellW,
        getAttribute: (n: string) => (n === 'role' ? 'cell' : null),
        firstElementChild: trigger,
        querySelector: () => null,
        querySelectorAll: (s: string) => (s === '.truncate' ? [outer, leaf] : []),
      };
      return { querySelectorAll: () => [header, body] } as unknown as HTMLElement;
    };

    const shrunkWidth = measureColumnFitWidth(makeStatusSection(220, 200, 60, 42), 'status');
    expect(shrunkWidth).toBeLessThan(140);
    expect(shrunkWidth).toBeGreaterThanOrEqual(84);

    const expandedWidth = measureColumnFitWidth(makeStatusSection(84, 64, 54, 148), 'status');
    expect(expandedWidth).toBeGreaterThanOrEqual(190);
    expect(expandedWidth).toBeLessThanOrEqual(240);

    const dateShell = {
      querySelector: (s: string) =>
        s === '[data-slot="date-clear"]' || s === '[data-slot="date-calendar"]' ? {} : null,
    };
    const dateInput = {
      value: '2026-12-30',
      placeholder: '—',
      closest: (s: string) => (s === '.ws-date-trigger' ? dateShell : null),
    };
    const dateHeader = {
      scrollWidth: 112,
      getAttribute: (n: string) => (n === 'role' ? 'columnheader' : null),
      querySelector: (s: string) => (s === '.work-table-th-label' ? { scrollWidth: 48 } : null),
    };
    const dateBody = {
      scrollWidth: 112,
      getAttribute: (n: string) => (n === 'role' ? 'cell' : null),
      firstElementChild: dateShell,
      querySelector: (s: string) => (s.startsWith('input') ? dateInput : s === '.ws-date-trigger' ? dateShell : null),
    };
    spy.mockImplementation((el: unknown) => {
      if (el === dateInput)
        return {
          paddingLeft: '6px',
          paddingRight: '6px',
          borderLeftWidth: '0px',
          borderRightWidth: '0px',
          font: '',
        } as CSSStyleDeclaration;
      if (el === dateShell) return { borderLeftWidth: '1px', borderRightWidth: '1px' } as CSSStyleDeclaration;
      return { paddingLeft: '10px', paddingRight: '10px', font: '12px sans-serif' } as CSSStyleDeclaration;
    });
    const dateFitWidth = measureColumnFitWidth(
      { querySelectorAll: () => [dateHeader, dateBody] } as unknown as HTMLElement,
      'startDate',
    );
    expect(dateFitWidth).toBeGreaterThanOrEqual(151);
    expect(dateFitWidth).toBeLessThanOrEqual(180);
    spy.mockRestore();
  });
});
