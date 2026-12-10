import type { Actor } from '@/shared/contracts';
import {
  boardQuickFilters,
  formatQuickFilters,
  normalizeQuickFilters,
  parseQuickFilters,
  quickFilterKeys,
  quickFilterSchema,
  type QuickFilterKey,
} from '@/shared/quick-filters';
import { blockedQuickFilterSql } from '../work-items/links';

export {
  boardQuickFilters,
  formatQuickFilters,
  normalizeQuickFilters,
  parseQuickFilters,
  quickFilterKeys,
  quickFilterSchema,
  type QuickFilterKey,
};

export function appendQuickFilterClauses(
  where: string[],
  parameter: (value: unknown) => string,
  actor: Actor,
  quickFilters: readonly QuickFilterKey[],
): void {
  for (const key of normalizeQuickFilters(quickFilters)) {
    if (key === 'mine') {
      if (actor.kind === 'user') where.push(`w.assignee_id=${parameter(actor.userId)}::uuid`);
      else where.push('false');
    } else if (key === 'open') {
      where.push("s.category<>'completed'");
    } else if (key === 'overdue') {
      where.push("w.due_date<current_date and s.category<>'completed'");
    } else if (key === 'high') {
      where.push("w.priority in ('high','urgent')");
    } else if (key === 'blocked') {
      where.push(blockedQuickFilterSql);
    }
  }
}
