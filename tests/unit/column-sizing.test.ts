import { describe, expect, it } from 'vitest';
import { translate, type MessageKey } from '@/shared/i18n';
import { columnKeys, type ColumnKey } from '@/shared/view-config';
import type { CustomFieldDef } from '@/shared/work-item-types';
import {
  ACTION_COLUMN_WIDTH,
  CHECK_COLUMN_WIDTH,
  COLUMN_WIDTHS_STORAGE_KEY,
  SCROLLBAR_RESERVE_PX,
  TITLE_ADAPTIVE_MAX_WIDTH,
  buildColumnWidthCssVars,
  buildGridColumnsTemplate,
  clampColumnWidth,
  columnCssVarName,
  computeBaseNonTitleBudget,
  getColumnWidthSpec,
  parseStoredColumnWidths,
  serializeStoredColumnWidths,
} from '@/ui/table/column-sizing';
import { getColumnHeaderLabels, getColumnLabels } from '@/ui/table/config';
import {
  getSafeLocalStorage,
  readStoredColumnWidths,
  shouldIgnoreRowClick,
  writeStoredColumnWidths,
} from '@/ui/table/table-storage';

const CF_NUM_ID = '11111111-2222-3333-4444-555555555551';
const CF_SINGLE_ID = '11111111-2222-3333-4444-555555555552';
const CF_MULTI_ID = '11111111-2222-3333-4444-555555555553';
const CF_UNKNOWN_ID = '11111111-2222-3333-4444-555555555559';

const customFields = new Map<string, CustomFieldDef>([
  [
    CF_NUM_ID,
    {
      id: CF_NUM_ID,
      projectId: 'p1',
      name: '故事点',
      fieldType: 'number',
      enabled: true,
      required: false,
      showInTable: true,
      showInBoard: false,
      position: 0,
      options: [],
    },
  ],
  [
    CF_SINGLE_ID,
    {
      id: CF_SINGLE_ID,
      projectId: 'p1',
      name: '模块',
      fieldType: 'single_select',
      enabled: true,
      required: false,
      showInTable: true,
      showInBoard: false,
      position: 1,
      options: [],
    },
  ],
  [
    CF_MULTI_ID,
    {
      id: CF_MULTI_ID,
      projectId: 'p1',
      name: '标签',
      fieldType: 'multi_select',
      enabled: true,
      required: false,
      showInTable: true,
      showInBoard: false,
      position: 2,
      options: [],
    },
  ],
]);

describe('column-sizing specs and template builders', () => {
  it('returns exact specs for builtin and custom field columns', () => {
    expect(CHECK_COLUMN_WIDTH).toBe(40);
    expect(ACTION_COLUMN_WIDTH).toBe(48);
    expect(TITLE_ADAPTIVE_MAX_WIDTH).toBe(640);
    expect(SCROLLBAR_RESERVE_PX).toBe(12);

    expect(getColumnWidthSpec('number')).toEqual({
      role: 'fixed',
      resizable: true,
      defaultWidth: 92,
      minWidth: 72,
      maxWidth: 160,
    });
    expect(getColumnWidthSpec('title')).toEqual({
      role: 'adaptive',
      resizable: true,
      defaultWidth: 340,
      minWidth: 220,
      maxWidth: 1200,
    });
    expect(getColumnWidthSpec('status')).toEqual({
      role: 'intrinsic',
      resizable: true,
      defaultWidth: 112,
      minWidth: 84,
      maxWidth: 240,
    });
    expect(getColumnWidthSpec('assignee')).toEqual({
      role: 'intrinsic',
      resizable: true,
      defaultWidth: 112,
      minWidth: 84,
      maxWidth: 240,
    });
    expect(getColumnWidthSpec('type')).toEqual({
      role: 'icon',
      resizable: true,
      defaultWidth: 56,
      minWidth: 48,
      maxWidth: 120,
    });
    expect(getColumnWidthSpec('priority')).toEqual({
      role: 'icon',
      resizable: true,
      defaultWidth: 68,
      minWidth: 52,
      maxWidth: 120,
    });
    expect(getColumnWidthSpec('startDate')).toEqual({
      role: 'intrinsic',
      resizable: true,
      defaultWidth: 112,
      minWidth: 96,
      maxWidth: 180,
    });
    expect(getColumnWidthSpec('dueDate')).toEqual({
      role: 'intrinsic',
      resizable: true,
      defaultWidth: 112,
      minWidth: 96,
      maxWidth: 180,
    });
    expect(getColumnWidthSpec('estimateDays')).toEqual({
      role: 'intrinsic',
      resizable: true,
      defaultWidth: 92,
      minWidth: 72,
      maxWidth: 160,
    });

    expect(getColumnWidthSpec(`cf:${CF_NUM_ID}`, customFields)).toEqual({
      role: 'intrinsic',
      resizable: true,
      defaultWidth: 104,
      minWidth: 72,
      maxWidth: 220,
    });
    expect(getColumnWidthSpec(`cf:${CF_SINGLE_ID}`, customFields)).toEqual({
      role: 'intrinsic',
      resizable: true,
      defaultWidth: 132,
      minWidth: 88,
      maxWidth: 280,
    });
    expect(getColumnWidthSpec(`cf:${CF_MULTI_ID}`, customFields)).toEqual({
      role: 'intrinsic',
      resizable: true,
      defaultWidth: 156,
      minWidth: 96,
      maxWidth: 320,
    });
    expect(getColumnWidthSpec(`cf:${CF_UNKNOWN_ID}`, customFields)).toEqual({
      role: 'intrinsic',
      resizable: true,
      defaultWidth: 132,
      minWidth: 80,
      maxWidth: 320,
    });
  });

  it('computes base non-title width budget fitting 1280px with zero horizontal scroll', () => {
    expect(computeBaseNonTitleBudget(columnKeys, true)).toBe(844);
    expect(computeBaseNonTitleBudget(columnKeys, false)).toBe(804);
    const withoutDates = columnKeys.filter((c) => c !== 'startDate' && c !== 'dueDate');
    expect(computeBaseNonTitleBudget(withoutDates, true)).toBe(620);
  });

  it('generates valid CSS custom property names without colons or --ws- prefix', () => {
    expect(columnCssVarName('status')).toBe('--col-w-status');
    const cfVar = columnCssVarName(`cf:${CF_NUM_ID}`);
    expect(cfVar).toBe(`--col-w-cf-${CF_NUM_ID}`);
    expect(cfVar.includes(':')).toBe(false);
    expect(cfVar.startsWith('--ws-')).toBe(false);
  });

  it('builds grid template tracks and CSS variable map cleanly', () => {
    const cols: ColumnKey[] = ['number', 'title', 'status'];
    const template = buildGridColumnsTemplate(cols, true);
    expect(template).toBe(
      '40px var(--col-w-number, 92px) var(--col-w-title, clamp(220px, calc(100cqi - var(--wt-base-non-title) - 12px), 640px)) var(--col-w-status, 112px) 48px minmax(0, 1fr)',
    );
    expect(buildGridColumnsTemplate(cols, false).startsWith('40px ')).toBe(false);

    const vars = buildColumnWidthCssVars(cols, { status: 150, dueDate: 140 }, true);
    expect(vars['--wt-base-non-title']).toBe('292px');
    expect(vars['--col-w-status']).toBe('150px');
    expect(vars['--col-w-title']).toBeUndefined();
    expect(vars['--wt-grid-cols']).toBe(template);
  });

  it('clamps, parses, and serializes stored column widths safely under corrupt input', () => {
    expect(clampColumnWidth('status', 9999)).toBe(240);
    expect(clampColumnWidth('title', 50)).toBe(220);
    expect(clampColumnWidth('title', 1500)).toBe(1200);

    expect(parseStoredColumnWidths(null)).toEqual({});
    expect(parseStoredColumnWidths('{broken')).toEqual({});
    expect(parseStoredColumnWidths(JSON.stringify({ v: 2, widths: { status: 140 } }))).toEqual({});
    expect(parseStoredColumnWidths(JSON.stringify({ v: 1, widths: 'bad' }))).toEqual({});

    const parsed = parseStoredColumnWidths(
      JSON.stringify({
        v: 1,
        widths: {
          status: 9999,
          title: 50,
          assignee: 136.4,
          [`cf:${CF_NUM_ID.toUpperCase()}`]: 180,
          unknownCol: 200,
          priority: -10,
          type: Number.NaN,
          startDate: '120',
        },
      }),
    );
    expect(parsed).toEqual({
      status: 240,
      title: 220,
      assignee: 136,
      [`cf:${CF_NUM_ID}`]: 180,
    });

    expect(serializeStoredColumnWidths({})).toBeNull();
    const raw = serializeStoredColumnWidths({ status: 150, [`cf:${CF_NUM_ID}`]: 175 });
    expect(raw).not.toBeNull();
    expect(parseStoredColumnWidths(raw)).toEqual({ status: 150, [`cf:${CF_NUM_ID}`]: 175 });

    // Number custom fields allow minWidth=72; storage envelope must not clamp 72-79 up to 80.
    const narrowRaw = serializeStoredColumnWidths({ [`cf:${CF_NUM_ID}`]: 74 });
    expect(narrowRaw).not.toBeNull();
    expect(parseStoredColumnWidths(narrowRaw)).toEqual({ [`cf:${CF_NUM_ID}`]: 74 });
  });
});

describe('table-storage helpers and config header labels', () => {
  it('reads, writes, clears, and handles storage exceptions safely', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    };

    expect(readStoredColumnWidths(storage)).toEqual({});
    writeStoredColumnWidths({ status: 150 }, storage);
    expect(map.has(COLUMN_WIDTHS_STORAGE_KEY)).toBe(true);
    expect(readStoredColumnWidths(storage)).toEqual({ status: 150 });

    writeStoredColumnWidths({}, storage);
    expect(map.has(COLUMN_WIDTHS_STORAGE_KEY)).toBe(false);
    expect(readStoredColumnWidths(storage)).toEqual({});

    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(readStoredColumnWidths(throwing)).toEqual({});
    expect(() => writeStoredColumnWidths({ status: 120 }, throwing)).not.toThrow();
    expect(readStoredColumnWidths(null)).toEqual({});

    const throwingHost = {};
    Object.defineProperty(throwingHost, 'localStorage', {
      get() {
        throw new Error('SecurityError');
      },
    });
    expect(getSafeLocalStorage(throwingHost as { localStorage?: Storage })).toBeNull();
  });

  it('ignores row clicks on interactive descendants, portal popups, outside nodes, or text selection', () => {
    const makeEl = (matched: string | null) =>
      ({
        closest: (selector: string) => (matched && selector.includes(matched) ? {} : null),
      }) as unknown as EventTarget;

    expect(shouldIgnoreRowClick(makeEl('button'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('a'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('input'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('select'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('label'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('[role="combobox"]'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('[role="dialog"]'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('[data-slot="popover-content"]'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('[data-slot="combobox-content"]'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('[data-slot="select-content"]'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('[role="menu"]'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('[role="menuitem"]'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('[role="menuitemradio"]'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('[data-slot="dropdown-menu-content"]'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('[data-slot="dropdown-menu-sub-content"]'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl('[data-row-click-ignore]'))).toBe(true);
    expect(shouldIgnoreRowClick(makeEl(null), true)).toBe(true);
    expect(shouldIgnoreRowClick(makeEl(null), false)).toBe(false);
    expect(shouldIgnoreRowClick(null, false)).toBe(false);

    const rowContainer = { contains: () => false } as unknown as Node;
    expect(shouldIgnoreRowClick(makeEl(null), false, rowContainer)).toBe(true);
    const containingRow = { contains: () => true } as unknown as Node;
    expect(shouldIgnoreRowClick(makeEl(null), false, containingRow)).toBe(false);
  });

  it('returns short estimateDays header label while keeping full label in getColumnLabels', () => {
    const zhT = (key: MessageKey) => translate('zh-CN', key);
    const enT = (key: MessageKey) => translate('en', key);

    expect(getColumnHeaderLabels(zhT).estimateDays).toBe('人天');
    expect(getColumnHeaderLabels(enT).estimateDays).toBe('Est.');
    expect(getColumnLabels(zhT).estimateDays).toBe('预估人天');
    expect(getColumnLabels(enT).estimateDays).toBe('Estimate (days)');
  });
});
