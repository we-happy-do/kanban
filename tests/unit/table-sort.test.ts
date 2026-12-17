import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { isSortableColumn, nextSortAfterHeaderClick } from '@/shared/table-sort';
import { defaultView, type SortKey } from '@/shared/view-config';
import { WorkTableHeaderCell } from '@/ui/table/sortable-column-header';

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
    const current: SortKey[] = [{ key: 'number', direction: 'asc' }];
    expect(nextSortAfterHeaderClick(current, 'priority')).toEqual([{ key: 'priority', direction: 'asc' }]);
  });

  it('cycles sole sort key through asc -> desc -> default sort', () => {
    const step1 = nextSortAfterHeaderClick([{ key: 'priority', direction: 'asc' }], 'priority');
    expect(step1).toEqual([{ key: 'priority', direction: 'desc' }]);

    const step2 = nextSortAfterHeaderClick(step1, 'priority');
    expect(step2).toEqual(defaultView.sort);
  });

  it('toggles number column between asc and desc since number asc is the default sort', () => {
    const step1 = nextSortAfterHeaderClick([{ key: 'number', direction: 'asc' }], 'number');
    expect(step1).toEqual([{ key: 'number', direction: 'desc' }]);

    const step2 = nextSortAfterHeaderClick(step1, 'number');
    expect(step2).toEqual([{ key: 'number', direction: 'asc' }]);
  });

  it('flips primary sort direction and drops secondary keys when clicking primary column in multi-sort', () => {
    const multiAsc: SortKey[] = [
      { key: 'priority', direction: 'asc' },
      { key: 'dueDate', direction: 'desc' },
    ];
    expect(nextSortAfterHeaderClick(multiAsc, 'priority')).toEqual([{ key: 'priority', direction: 'desc' }]);

    const multiDesc: SortKey[] = [
      { key: 'priority', direction: 'desc' },
      { key: 'dueDate', direction: 'asc' },
    ];
    expect(nextSortAfterHeaderClick(multiDesc, 'priority')).toEqual([{ key: 'priority', direction: 'asc' }]);
  });

  it('replaces multi-sort with sole asc when clicking a secondary sort column', () => {
    const multi: SortKey[] = [
      { key: 'priority', direction: 'asc' },
      { key: 'dueDate', direction: 'desc' },
    ];
    expect(nextSortAfterHeaderClick(multi, 'dueDate')).toEqual([{ key: 'dueDate', direction: 'asc' }]);
  });
});

describe('nextSortAfterHeaderClick (Shift+click multi-sort)', () => {
  it('appends an unsorted column as the next sort priority in asc order', () => {
    const current: SortKey[] = [{ key: 'priority', direction: 'asc' }];
    expect(nextSortAfterHeaderClick(current, 'dueDate', { multi: true })).toEqual([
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

    const removed = nextSortAfterHeaderClick(flipped, 'dueDate', { multi: true });
    expect(removed).toEqual([
      { key: 'priority', direction: 'asc' },
      { key: 'status', direction: 'desc' },
    ]);
  });

  it('falls back to default sort when Shift+click removes the last remaining sort key', () => {
    const current: SortKey[] = [{ key: 'priority', direction: 'desc' }];
    expect(nextSortAfterHeaderClick(current, 'priority', { multi: true })).toEqual(defaultView.sort);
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
    const html = renderToStaticMarkup(
      createElement(
        'table',
        null,
        createElement(
          'thead',
          null,
          createElement(
            'tr',
            null,
            createElement(WorkTableHeaderCell, {
              column: 'number',
              label: '编号',
              className: 'work-col-num',
              sort: [{ key: 'number', direction: 'asc' }],
              onSortChange: vi.fn(),
            }),
          ),
        ),
      ),
    );
    expect(html).toContain('aria-sort="ascending"');
    expect(html).toContain('<button');
    expect(html).not.toContain('data-sort-rank');
  });

  it('renders multi-column sort rank badges and only sets aria-sort on the primary column', () => {
    const sort: SortKey[] = [
      { key: 'priority', direction: 'asc' },
      { key: 'dueDate', direction: 'desc' },
    ];
    const html = renderToStaticMarkup(
      createElement(
        'table',
        null,
        createElement(
          'thead',
          null,
          createElement(
            'tr',
            null,
            createElement(WorkTableHeaderCell, {
              column: 'priority',
              label: '优先级',
              className: 'work-col-pri',
              sort,
              onSortChange: vi.fn(),
            }),
            createElement(WorkTableHeaderCell, {
              column: 'dueDate',
              label: '截止日期',
              className: 'work-col-date',
              sort,
              onSortChange: vi.fn(),
            }),
          ),
        ),
      ),
    );
    expect(html).toContain('aria-sort="ascending"');
    expect(html).toContain('aria-sort="none"');
    expect(html).toContain('data-sort-rank="1"');
    expect(html).toContain('data-sort-rank="2"');
  });

  it('renders static non-sortable header for custom field columns', () => {
    const html = renderToStaticMarkup(
      createElement(
        'table',
        null,
        createElement(
          'thead',
          null,
          createElement(
            'tr',
            null,
            createElement(WorkTableHeaderCell, {
              column: 'cf:11111111-1111-4111-8111-111111111111',
              label: '客户',
              className: 'work-col-cf',
              sort: [{ key: 'number', direction: 'asc' }],
              onSortChange: vi.fn(),
            }),
          ),
        ),
      ),
    );
    expect(html).not.toContain('aria-sort=');
    expect(html).not.toContain('<button');
    expect(html).toContain('客户');
  });

  it('renders static header when onSortChange is omitted and isolates trailing controls', () => {
    const staticHtml = renderToStaticMarkup(
      createElement(
        'table',
        null,
        createElement(
          'thead',
          null,
          createElement(
            'tr',
            null,
            createElement(WorkTableHeaderCell, {
              column: 'title',
              label: '标题',
              className: 'work-col-title',
              sort: [{ key: 'number', direction: 'asc' }],
            }),
          ),
        ),
      ),
    );
    expect(staticHtml).not.toContain('aria-sort=');
    expect(staticHtml).not.toContain('<button');

    const withTrailingHtml = renderToStaticMarkup(
      createElement(
        'table',
        null,
        createElement(
          'thead',
          null,
          createElement(
            'tr',
            null,
            createElement(WorkTableHeaderCell, {
              column: 'title',
              label: '标题',
              className: 'work-col-title',
              sort: [{ key: 'number', direction: 'asc' }],
              onSortChange: vi.fn(),
              trailing: createElement('button', { type: 'button' }, '展开全部'),
            }),
          ),
        ),
      ),
    );
    expect(withTrailingHtml).toContain('aria-sort="none"');
    expect(withTrailingHtml).toContain('select-none');
    expect(withTrailingHtml).toContain('展开全部');
  });
});
