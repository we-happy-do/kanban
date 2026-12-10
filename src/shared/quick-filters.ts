import { z } from 'zod';

export const quickFilterKeys = ['mine', 'open', 'overdue', 'high', 'blocked'] as const;
export type QuickFilterKey = (typeof quickFilterKeys)[number];
export const quickFilterSchema = z.array(z.enum(quickFilterKeys)).max(16);

export function normalizeQuickFilters(keys: readonly QuickFilterKey[]): QuickFilterKey[] {
  const active = new Set(keys);
  return quickFilterKeys.filter((key) => active.has(key));
}

export function parseQuickFilters(raw?: string): QuickFilterKey[] {
  if (typeof raw !== 'string' || !raw) return [];
  const tokens = new Set(
    raw
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean),
  );
  return quickFilterKeys.filter((key) => tokens.has(key));
}

export function formatQuickFilters(keys: readonly QuickFilterKey[]): string | null {
  const ordered = normalizeQuickFilters(keys);
  return ordered.length > 0 ? ordered.join(',') : null;
}

export function boardQuickFilters(keys: readonly QuickFilterKey[]): QuickFilterKey[] {
  const active = new Set(keys);
  return quickFilterKeys.filter((key) => key !== 'open' && active.has(key));
}
