// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { isSortableColumn, nextSortAfterHeaderClick } from '@/shared/table-sort';
import { defaultView, type SortKey } from '@/shared/view-config';
import { WorkTableHeaderCell } from '@/ui/table/sortable-column-header';

const renderHead = (cells: ReactNode) =>
  render(
    <table>
      <thead>
        <tr>{cells}</tr>
      </thead>
    </table>,
  ).container;

describe('isSortableColumn', () => {
  it('accepts built-in columns and rejects custom field keys', () => {
    expect(isSortableColumn('number')).toBe(true);
    expect(isSortableColumn('priority')).toBe(true);
    expect(isSortableColumn('dueDate')).toBe(true);
    expect(isSortableColumn('cf:11111111-1111-4111-8111-111111111111')).toBe(false);
  });
});

describe('nextSortAfterHeaderClick (single click)', () => {
  it('replaces sort with asc when clicking an unsorted column', () => {
    expect(nextSortAfterHeaderClick([{ key: 'number', direction: 'asc' }], 'priority')).toEqual([
      { key: 'priority', direction: 'asc' },
    ]);
  });

  it('cycles sole sort key through asc -> desc -> default sort', () => {
    const step1 = nextSortAfterHeaderClick([{ key: 'priority', direction: 'asc' }], 'priority');
    expect(step1).toEqual([{ key: 'priority', direction: 'desc' }]);
    expect(nextSortAfterHeaderClick(step1, 'priority')).toEqual(defaultView.sort);
  });

  it('toggles number column between asc and desc since number asc is the default sort', () => {
    const step1 = nextSortAfterHeaderClick([{ key: 'number', direction: 'asc' }], 'number');
    expect(step1).toEqual([{ key: 'number', direction: 'desc' }]);
    expect(nextSortAfterHeaderClick(step1, 'number')).toEqual([{ key: 'number', direction: 'asc' }]);
  });

  it('flips primary sort direction and drops secondary keys when clicking primary column in multi-sort', () => {
    expect(
      nextSortAfterHeaderClick(
        [
          { key: 'priority', direction: 'asc' },
          { key: 'dueDate', direction: 'desc' },
        ],
        'priority',
      ),
    ).toEqual([{ key: 'priority', direction: 'desc' }]);
    expect(
      nextSortAfterHeaderClick(
        [
          { key: 'priority', direction: 'desc' },
          { key: 'dueDate', direction: 'asc' },
        ],
        'priority',
      ),
    ).toEqual([{ key: 'priority', direction: 'asc' }]);
  });

  it('replaces multi-sort with sole asc when clicking a secondary sort column', () => {
    expect(
      nextSortAfterHeaderClick(
        [
          { key: 'priority', direction: 'asc' },
          { key: 'dueDate', direction: 'desc' },
        ],
        'dueDate',
      ),
    ).toEqual([{ key: 'dueDate', direction: 'asc' }]);
  });
});

describe('nextSortAfterHeaderClick (Shift+click multi-sort)', () => {
  it('appends an unsorted column as the next sort priority in asc order', () => {
    expect(nextSortAfterHeaderClick([{ key: 'priority', direction: 'asc' }], 'dueDate', { multi: true })).toEqual([
      { key: 'priority', direction: 'asc' },
      { key: 'dueDate', direction: 'asc' },
    ]);
  });

  it('cycles an existing column in place through asc -> desc -> remove while preserving order', () => {
    const initial: SortKey[] = [
      { key: 'priority', direction: 'asc' },
      { key: 'dueDate', direction: 'asc' },
      { key: 'status', direction: 'desc' },
    ];
    const flipped = nextSortAfterHeaderClick(initial, 'dueDate', { multi: true });
    expect(flipped).toEqual([
      { key: 'priority', direction: 'asc' },
      { key: 'dueDate', direction: 'desc' },
      { key: 'status', direction: 'desc' },
    ]);
    expect(nextSortAfterHeaderClick(flipped, 'dueDate', { multi: true })).toEqual([
      { key: 'priority', direction: 'asc' },
      { key: 'status', direction: 'desc' },
    ]);
  });

  it('falls back to default sort when Shift+click removes the last remaining sort key', () => {
    expect(nextSortAfterHeaderClick([{ key: 'priority', direction: 'desc' }], 'priority', { multi: true })).toEqual(
      defaultView.sort,
    );
  });

  it('handles empty current sort array for both single click and Shift+click', () => {
    expect(nextSortAfterHeaderClick([], 'priority')).toEqual([{ key: 'priority', direction: 'asc' }]);
    expect(nextSortAfterHeaderClick([], 'priority', { multi: true })).toEqual([{ key: 'priority', direction: 'asc' }]);
  });

  it('does not mutate the input sort array', () => {
    const input: SortKey[] = [{ key: 'priority', direction: 'asc' }];
    const snapshot = structuredClone(input);
    nextSortAfterHeaderClick(input, 'dueDate', { multi: true });
    nextSortAfterHeaderClick(input, 'priority', { multi: true });
    expect(input).toEqual(snapshot);
  });
});

describe('WorkTableHeaderCell rendering', () => {
  it('renders single-column primary sort with aria-sort and no rank badge', () => {
    const root = renderHead(
      <WorkTableHeaderCell
        column="number"
        label="编号"
        className="work-col-num"
        sort={[{ key: 'number', direction: 'asc' }]}
        onSortChange={vi.fn()}
      />,
    );
    expect(root.querySelector('[aria-sort="ascending"] button')).not.toBeNull();
    expect(root.querySelector('[data-sort-rank]')).toBeNull();
  });

  it('renders multi-column sort rank badges and only sets aria-sort on the primary column', () => {
    const sort: SortKey[] = [
      { key: 'priority', direction: 'asc' },
      { key: 'dueDate', direction: 'desc' },
    ];
    const root = renderHead(
      <>
        <WorkTableHeaderCell
          column="priority"
          label="优先级"
          className="work-col-pri"
          sort={sort}
          onSortChange={vi.fn()}
        />
        <WorkTableHeaderCell
          column="dueDate"
          label="截止日期"
          className="work-col-date"
          sort={sort}
          onSortChange={vi.fn()}
        />
      </>,
    );
    expect(root.querySelector('[aria-sort="ascending"] [data-sort-rank="1"]')).not.toBeNull();
    expect(root.querySelector('[aria-sort="none"] [data-sort-rank="2"]')).not.toBeNull();
  });

  it('renders static non-sortable header for custom field columns', () => {
    const root = renderHead(
      <WorkTableHeaderCell
        column="cf:11111111-1111-4111-8111-111111111111"
        label="客户"
        className="work-col-cf"
        sort={[{ key: 'number', direction: 'asc' }]}
        onSortChange={vi.fn()}
      />,
    );
    expect(root.querySelector('[aria-sort]')).toBeNull();
    expect(root.querySelector('button')).toBeNull();
    expect(root.textContent).toContain('客户');
  });

  it('renders static header when onSortChange is omitted and isolates trailing controls', () => {
    const rStatic = renderHead(
      <WorkTableHeaderCell
        column="title"
        label="标题"
        className="work-col-title"
        sort={[{ key: 'number', direction: 'asc' }]}
      />,
    );
    expect(rStatic.querySelector('[aria-sort]')).toBeNull();
    expect(rStatic.querySelector('button')).toBeNull();

    const rTrailing = renderHead(
      <WorkTableHeaderCell
        column="title"
        label="标题"
        className="work-col-title"
        sort={[{ key: 'number', direction: 'asc' }]}
        onSortChange={vi.fn()}
        trailing={<button type="button">展开全部</button>}
      />,
    );
    const th = rTrailing.querySelector('th[aria-sort="none"]');
    expect(th).not.toBeNull();
    expect(th?.querySelector('.select-none')).not.toBeNull();
    expect(rTrailing.textContent).toContain('展开全部');
  });
});
