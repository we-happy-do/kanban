import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TABLE_DENSITY,
  TABLE_DENSITY_OPTIONS,
  TABLE_DENSITY_STORAGE_KEY,
  getSafeLocalStorage,
  parseTableDensity,
  readStoredTableDensity,
  shouldIgnoreRowClick,
  writeStoredTableDensity,
} from '@/ui/table/table-density';

describe('table-density helpers', () => {
  it('defaults to comfortable and parses valid densities', () => {
    expect(DEFAULT_TABLE_DENSITY).toBe('comfortable');
    expect(TABLE_DENSITY_OPTIONS.map((o) => o.value)).toEqual(['compact', 'comfortable', 'spacious']);
    expect(parseTableDensity('compact')).toBe('compact');
    expect(parseTableDensity('comfortable')).toBe('comfortable');
    expect(parseTableDensity('spacious')).toBe('spacious');
    expect(parseTableDensity('invalid')).toBe('comfortable');
    expect(parseTableDensity(null)).toBe('comfortable');
    expect(parseTableDensity(undefined)).toBe('comfortable');
  });

  it('handles storage reads/writes, throwing storage, and throwing localStorage getter safely', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };
    expect(readStoredTableDensity(storage)).toBe('comfortable');
    writeStoredTableDensity('spacious', storage);
    expect(map.get(TABLE_DENSITY_STORAGE_KEY)).toBe('spacious');
    expect(readStoredTableDensity(storage)).toBe('spacious');

    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readStoredTableDensity(throwing)).toBe('comfortable');
    expect(() => writeStoredTableDensity('compact', throwing)).not.toThrow();
    expect(readStoredTableDensity(null)).toBe('comfortable');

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
});
