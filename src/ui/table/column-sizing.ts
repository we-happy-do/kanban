import type { Id } from '@/shared/contracts';
import { columnKeys, parseCustomFieldKey, type BuiltinColumnKey, type ColumnKey } from '@/shared/view-config';
import type { CustomFieldDef } from '@/shared/work-item-types';

export const COLUMN_WIDTHS_STORAGE_KEY = 'kanban:table-column-widths';
export const COLUMN_WIDTHS_STORAGE_VERSION = 1;

export const CHECK_COLUMN_WIDTH = 40;
export const ACTION_COLUMN_WIDTH = 48;
export const TITLE_ADAPTIVE_MAX_WIDTH = 640;
export const SCROLLBAR_RESERVE_PX = 12;

export type ColumnWidthRole = 'structural' | 'fixed' | 'adaptive' | 'intrinsic' | 'icon';

export type ColumnWidthSpec = {
  role: ColumnWidthRole;
  resizable: boolean;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
};

export type ColumnWidthsMap = Partial<Record<ColumnKey, number>>;

const BUILTIN_COLUMN_SPECS: Record<BuiltinColumnKey, ColumnWidthSpec> = {
  number: { role: 'fixed', resizable: true, defaultWidth: 92, minWidth: 72, maxWidth: 160 },
  title: { role: 'adaptive', resizable: true, defaultWidth: 340, minWidth: 220, maxWidth: 1200 },
  status: { role: 'intrinsic', resizable: true, defaultWidth: 112, minWidth: 84, maxWidth: 240 },
  assignee: { role: 'intrinsic', resizable: true, defaultWidth: 112, minWidth: 84, maxWidth: 240 },
  type: { role: 'icon', resizable: true, defaultWidth: 56, minWidth: 48, maxWidth: 120 },
  priority: { role: 'icon', resizable: true, defaultWidth: 68, minWidth: 52, maxWidth: 120 },
  startDate: { role: 'intrinsic', resizable: true, defaultWidth: 112, minWidth: 96, maxWidth: 180 },
  dueDate: { role: 'intrinsic', resizable: true, defaultWidth: 112, minWidth: 96, maxWidth: 180 },
  estimateDays: { role: 'intrinsic', resizable: true, defaultWidth: 92, minWidth: 72, maxWidth: 160 },
};

const CUSTOM_FIELD_SPECS: Record<CustomFieldDef['fieldType'], ColumnWidthSpec> = {
  number: { role: 'intrinsic', resizable: true, defaultWidth: 104, minWidth: 72, maxWidth: 220 },
  single_select: { role: 'intrinsic', resizable: true, defaultWidth: 132, minWidth: 88, maxWidth: 280 },
  multi_select: { role: 'intrinsic', resizable: true, defaultWidth: 156, minWidth: 96, maxWidth: 320 },
};

const FALLBACK_CUSTOM_FIELD_SPEC: ColumnWidthSpec = {
  role: 'intrinsic',
  resizable: true,
  defaultWidth: 132,
  minWidth: 80,
  maxWidth: 320,
};

const CUSTOM_FIELD_STORAGE_MIN = Math.min(
  FALLBACK_CUSTOM_FIELD_SPEC.minWidth,
  ...Object.values(CUSTOM_FIELD_SPECS).map((spec) => spec.minWidth),
);
const CUSTOM_FIELD_STORAGE_MAX = Math.max(
  FALLBACK_CUSTOM_FIELD_SPEC.maxWidth,
  ...Object.values(CUSTOM_FIELD_SPECS).map((spec) => spec.maxWidth),
);

const BUILTIN_COLUMN_KEY_SET = new Set<string>(columnKeys);

export function getColumnWidthSpec(
  column: ColumnKey,
  customFieldById?: ReadonlyMap<Id, CustomFieldDef>,
): ColumnWidthSpec {
  const customFieldId = parseCustomFieldKey(column);
  if (customFieldId) {
    const def = customFieldById?.get(customFieldId);
    return def ? CUSTOM_FIELD_SPECS[def.fieldType] : FALLBACK_CUSTOM_FIELD_SPEC;
  }
  return BUILTIN_COLUMN_SPECS[column as BuiltinColumnKey] ?? FALLBACK_CUSTOM_FIELD_SPEC;
}

export function columnCssVarName(column: ColumnKey): string {
  const customFieldId = parseCustomFieldKey(column);
  if (customFieldId) {
    return `--col-w-cf-${customFieldId}`;
  }
  return `--col-w-${column}`;
}

export function clampColumnWidth(
  column: ColumnKey,
  raw: number,
  customFieldById?: ReadonlyMap<Id, CustomFieldDef>,
): number {
  const spec = getColumnWidthSpec(column, customFieldById);
  const rounded = Math.round(raw);
  return Math.max(spec.minWidth, Math.min(spec.maxWidth, rounded));
}

export function computeBaseNonTitleBudget(
  columns: readonly ColumnKey[],
  includeCheck: boolean,
  customFieldById?: ReadonlyMap<Id, CustomFieldDef>,
): number {
  let total = (includeCheck ? CHECK_COLUMN_WIDTH : 0) + ACTION_COLUMN_WIDTH;
  for (const column of columns) {
    if (column === 'title') continue;
    total += getColumnWidthSpec(column, customFieldById).defaultWidth;
  }
  return total;
}

export function buildGridColumnsTemplate(
  columns: readonly ColumnKey[],
  includeCheck: boolean,
  customFieldById?: ReadonlyMap<Id, CustomFieldDef>,
): string {
  const tracks: string[] = [];
  if (includeCheck) {
    tracks.push(`${CHECK_COLUMN_WIDTH}px`);
  }
  for (const column of columns) {
    const varName = columnCssVarName(column);
    if (column === 'title') {
      const min = BUILTIN_COLUMN_SPECS.title.minWidth;
      tracks.push(
        `var(${varName}, clamp(${min}px, calc(100cqi - var(--wt-base-non-title) - ${SCROLLBAR_RESERVE_PX}px), ${TITLE_ADAPTIVE_MAX_WIDTH}px))`,
      );
    } else {
      const spec = getColumnWidthSpec(column, customFieldById);
      tracks.push(`var(${varName}, ${spec.defaultWidth}px)`);
    }
  }
  tracks.push(`${ACTION_COLUMN_WIDTH}px`);
  tracks.push('minmax(0, 1fr)');
  return tracks.join(' ');
}

export function buildColumnWidthCssVars(
  columns: readonly ColumnKey[],
  widths: ColumnWidthsMap,
  includeCheck: boolean,
  customFieldById?: ReadonlyMap<Id, CustomFieldDef>,
): Record<string, string> {
  const vars: Record<string, string> = {
    '--wt-base-non-title': `${computeBaseNonTitleBudget(columns, includeCheck, customFieldById)}px`,
    '--wt-grid-cols': buildGridColumnsTemplate(columns, includeCheck, customFieldById),
  };

  for (const column of columns) {
    const stored = widths[column];
    if (typeof stored === 'number' && Number.isFinite(stored) && stored > 0) {
      vars[columnCssVarName(column)] = `${clampColumnWidth(column, stored, customFieldById)}px`;
    }
  }

  return vars;
}

function normalizeColumnKey(rawKey: string): ColumnKey | null {
  if (BUILTIN_COLUMN_KEY_SET.has(rawKey)) {
    return rawKey as BuiltinColumnKey;
  }
  const cfId = parseCustomFieldKey(rawKey);
  return cfId ? (`cf:${cfId}` as ColumnKey) : null;
}

function clampStoredColumnWidth(column: ColumnKey, raw: number): number {
  if (parseCustomFieldKey(column)) {
    const rounded = Math.round(raw);
    return Math.max(CUSTOM_FIELD_STORAGE_MIN, Math.min(CUSTOM_FIELD_STORAGE_MAX, rounded));
  }
  return clampColumnWidth(column, raw);
}

export function parseStoredColumnWidths(raw: string | null): ColumnWidthsMap {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const record = parsed as Record<string, unknown>;
    if (record.v !== COLUMN_WIDTHS_STORAGE_VERSION) return {};
    const rawWidths = record.widths;
    if (!rawWidths || typeof rawWidths !== 'object' || Array.isArray(rawWidths)) return {};

    const result: ColumnWidthsMap = {};
    for (const [key, value] of Object.entries(rawWidths as Record<string, unknown>)) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;
      const canonical = normalizeColumnKey(key);
      if (!canonical) continue;
      result[canonical] = clampStoredColumnWidth(canonical, value);
    }
    return result;
  } catch {
    return {};
  }
}

export function serializeStoredColumnWidths(widths: ColumnWidthsMap): string | null {
  const cleaned: ColumnWidthsMap = {};
  let count = 0;
  for (const [key, value] of Object.entries(widths)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;
    const canonical = normalizeColumnKey(key);
    if (!canonical) continue;
    cleaned[canonical] = clampStoredColumnWidth(canonical, value);
    count += 1;
  }
  if (count === 0) return null;
  return JSON.stringify({ v: COLUMN_WIDTHS_STORAGE_VERSION, widths: cleaned });
}
