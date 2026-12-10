import type { Actor, Id, Scope } from '@/shared/contracts';
import { TIMELINE_MAX_ITEMS, type TimelineEdge, type TimelineItem } from '@/shared/timeline-model';
import { db } from '../db';
import { resolveTimezone, todayInTimezone } from '../reporting/timezone';
import { loadHierarchySummaries } from '../work-items/hierarchy';
import { listBlocksEdgesAmongItems } from '../work-items/links';
import { toWorkItem, type WorkItemRow } from '../work-items/types';
import { matchingSql, tableRowFrom, tableRowSelect, type Filters } from './queries';
import type { QuickFilterKey } from './quick-filters';

export type TimelineQueryResult = {
  items: TimelineItem[];
  edges: TimelineEdge[];
  totalCount: number;
  truncated: boolean;
  todayIso: string;
};

type TimelineDbRow = WorkItemRow &
  Pick<
    TimelineItem,
    'statusName' | 'statusColor' | 'assigneeName' | 'assigneeActive' | 'blockedByCount' | 'hasActiveChildInScope'
  > & {
    statusPosition: number;
    totalCount: number;
  };

const timelineSelect = `${tableRowSelect},
  exists (
    select 1 from work_items c
    where c.project_id = w.project_id
      and c.parent_id = w.id
      and c.archived_at is null
      and c.iteration_id is not distinct from w.iteration_id
  ) as "hasActiveChildInScope",
  count(*) over()::int as "totalCount"`;

/**
 * Queries up to `TIMELINE_MAX_ITEMS` active items in `scope`, together with hierarchy summaries and in-scope `blocks` edges.
 */
export async function queryTimeline(
  actor: Actor,
  projectId: Id,
  scope: Scope,
  input: {
    filters: Filters;
    search?: string;
    quickFilters?: readonly QuickFilterKey[];
  },
): Promise<TimelineQueryResult> {
  const query = await matchingSql(actor, projectId, scope, {
    filters: input.filters,
    search: input.search,
    quickFilters: input.quickFilters,
    archived: false,
  });
  const todayIso = todayInTimezone(resolveTimezone());

  const { rows } = await db.query<TimelineDbRow>(
    `select ${timelineSelect}
     from ${tableRowFrom}
     where ${query.where.join(' and ')}
     order by coalesce(w.start_date, w.due_date, '9999-12-31'::date) asc, w.number asc, w.id asc
     limit ${TIMELINE_MAX_ITEMS + 1}`,
    query.params,
  );

  const truncated = rows.length > TIMELINE_MAX_ITEMS;
  const pageRows = truncated ? rows.slice(0, TIMELINE_MAX_ITEMS) : rows;
  const totalCount = rows[0]?.totalCount ?? 0;

  if (pageRows.length === 0) {
    return { items: [], edges: [], totalCount: 0, truncated: false, todayIso };
  }

  const pageIds = pageRows.map((row) => row.id);
  const [summaries, edges] = await Promise.all([
    loadHierarchySummaries(actor, projectId, pageIds),
    listBlocksEdgesAmongItems(actor, projectId, pageIds),
  ]);

  const items: TimelineItem[] = pageRows.map((row) => {
    const workItem = toWorkItem(row);
    const summary = summaries.get(workItem.id);
    return {
      id: workItem.id,
      projectId: workItem.projectId,
      number: workItem.number,
      title: workItem.title,
      type: workItem.type,
      statusId: workItem.statusId,
      statusName: row.statusName,
      statusCategory: workItem.statusCategory,
      statusColor: row.statusColor,
      assigneeId: workItem.assigneeId,
      assigneeName: row.assigneeName,
      assigneeActive: row.assigneeActive,
      priority: workItem.priority,
      startDate: workItem.startDate,
      dueDate: workItem.dueDate,
      estimateDays: workItem.estimateDays,
      scope: workItem.scope,
      parentId: workItem.parentId,
      parentNumber: summary?.parentNumber ?? null,
      parentArchived: summary?.parentArchived ?? false,
      childProgress: summary?.childProgress ?? null,
      hasActiveChildInScope: Boolean(row.hasActiveChildInScope),
      blockedByCount: Number(row.blockedByCount),
      version: workItem.version,
      createdAt: workItem.createdAt,
    };
  });

  return { items, edges, totalCount, truncated, todayIso };
}
