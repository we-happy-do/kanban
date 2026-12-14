import type { MessageKey } from '@/shared/i18n';

export type TableDensity = 'compact' | 'comfortable' | 'spacious';

export const TABLE_DENSITY_STORAGE_KEY = 'kanban:table-density';
export const DEFAULT_TABLE_DENSITY: TableDensity = 'compact';

export const TABLE_DENSITY_OPTIONS: readonly { value: TableDensity; labelKey: MessageKey }[] = [
  { value: 'compact', labelKey: 'tbl.tb.den.compact' },
  { value: 'comfortable', labelKey: 'tbl.tb.den.comfortable' },
  { value: 'spacious', labelKey: 'tbl.tb.den.spacious' },
];

const ROW_CLICK_IGNORE_SELECTOR =
  'button, a, input, select, textarea, label, [role="button"], [role="combobox"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"], [role="menuitemradio"], [role="dialog"], [data-slot="popover-content"], [data-slot="combobox-content"], [data-slot="select-content"], [data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"], [data-row-click-ignore]';

export function parseTableDensity(raw: unknown): TableDensity {
  if (raw === 'compact' || raw === 'comfortable' || raw === 'spacious') {
    return raw;
  }
  return DEFAULT_TABLE_DENSITY;
}

export function getSafeLocalStorage(host?: { localStorage?: Storage } | null): Storage | null {
  try {
    const resolvedHost = host !== undefined ? host : typeof window !== 'undefined' ? window : null;
    return resolvedHost?.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readStoredTableDensity(storage?: Pick<Storage, 'getItem'> | null): TableDensity {
  if (!storage) return DEFAULT_TABLE_DENSITY;
  try {
    return parseTableDensity(storage.getItem(TABLE_DENSITY_STORAGE_KEY));
  } catch {
    return DEFAULT_TABLE_DENSITY;
  }
}

export function writeStoredTableDensity(density: TableDensity, storage?: Pick<Storage, 'setItem'> | null): void {
  if (!storage) return;
  try {
    storage.setItem(TABLE_DENSITY_STORAGE_KEY, density);
  } catch {
    // Ignore storage quota or private-mode security errors.
  }
}

export function shouldIgnoreRowClick(
  target: EventTarget | null,
  hasTextSelection = false,
  currentTarget?: Pick<Node, 'contains'> | null,
): boolean {
  if (hasTextSelection) return true;
  if (!target || typeof target !== 'object') return false;
  if (currentTarget && typeof currentTarget.contains === 'function' && !currentTarget.contains(target as Node)) {
    return true;
  }
  const candidate = target as { closest?: (selector: string) => unknown };
  if (typeof candidate.closest !== 'function') return false;
  return Boolean(candidate.closest(ROW_CLICK_IGNORE_SELECTOR));
}
