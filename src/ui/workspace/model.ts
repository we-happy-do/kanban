import type { Id } from '@/server/contracts';
import type { Filters, ViewConfig } from '@/server/views/queries';
import type { Iteration } from '@/server/work-items/types';

export type WorkspaceTab = 'table' | 'board' | 'stats' | 'changes';

export type ScopeRedirectQuery = {
  q?: string;
  qf?: string;
  view?: string;
  override?: ViewConfig;
  swimlanes?: boolean;
  type?: string;
  period?: string;
  unit?: string;
  from?: string;
  to?: string;
};

export function formatIterationRange(iteration: Pick<Iteration, 'startsOn' | 'endsOn'>): string {
  return `${iteration.startsOn} ~ ${iteration.endsOn}`;
}

export function countActiveFilters(filters: Filters): number {
  let count = 0;
  if (filters.statusIds && filters.statusIds.length > 0) count += 1;
  if (filters.assignees && filters.assignees.length > 0) count += 1;
  if (filters.types && filters.types.length > 0) count += 1;
  if (filters.priorities && filters.priorities.length > 0) count += 1;
  if (filters.customFields) {
    for (const optionIds of Object.values(filters.customFields)) {
      if (optionIds.length > 0) count += 1;
    }
  }
  return count;
}

export function resolveScopeRedirect(
  tab: WorkspaceTab,
  projectId: Id,
  scopeValue: string,
  preserved: ScopeRedirectQuery = {},
): string {
  const base = `/projects/${projectId}`;

  if (tab === 'stats') {
    if (scopeValue === 'backlog') return `${base}?scope=backlog`;
    const query = new URLSearchParams({ scope: scopeValue });
    if (preserved.type) query.set('type', preserved.type);
    if (preserved.period && preserved.period !== 'iteration') query.set('period', preserved.period);
    if (preserved.unit) query.set('unit', preserved.unit);
    return `${base}/stats?${query}`;
  }

  if (tab === 'changes') {
    const query = new URLSearchParams({ scope: scopeValue });
    if (preserved.type) query.set('type', preserved.type);
    if (preserved.from) query.set('from', preserved.from);
    if (preserved.to) query.set('to', preserved.to);
    return `${base}/changes?${query}`;
  }

  const query = new URLSearchParams({ scope: scopeValue });
  if (preserved.q) query.set('q', preserved.q);
  if (preserved.qf) query.set('qf', preserved.qf);
  if (preserved.view) query.set('view', preserved.view);
  if (preserved.override) query.set('config', JSON.stringify(preserved.override));
  if (tab === 'board') query.set('tab', 'board');
  if (preserved.swimlanes) query.set('lanes', '1');
  return `${base}?${query}`;
}
