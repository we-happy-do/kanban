import type { Actor, Id, Scope } from '@/shared/contracts';
import { TIMELINE_MAX_ITEMS, type TimelineEdge, type TimelineItem } from '@/shared/timeline-model';
import { db } from '../db';
import { resolveTimezone, todayInTimezone } from '../reporting/timezone';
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
    _parentNumber: number | null;
    _parentArchived: boolean;
    _childCompleted: number;
    _childTotal: number;
    _truncated: boolean;
    _edges: TimelineEdge[] | null;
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
    `with page as (
       select ${timelineSelect}
       from ${tableRowFrom}
       where ${query.where.join(' and ')}
       order by coalesce(w.start_date, w.due_date, '9999-12-31'::date) asc, w.number asc, w.id asc
       limit ${TIMELINE_MAX_ITEMS + 1}
     ),
     capped as (
       select p.*, row_number() over () as "_rn" from page p
     ),
     limited as (
       select * from capped where "_rn" <= ${TIMELINE_MAX_ITEMS}
     ),
     child_stats as (
       select c.parent_id as id,
              count(*) filter (where cs.category='completed')::int as completed,
              count(*)::int as total
       from work_items c
       join statuses cs on cs.project_id=c.project_id and cs.id=c.status_id
       where c.project_id=$1 and c.parent_id in (select id from limited) and c.archived_at is null
       group by c.parent_id
     ),
     edges as (
       select coalesce(json_agg(json_build_object(
         'id', l.id,
         'sourceId', l.source_id,
         'targetId', l.target_id
       ) order by l.created_at asc, l.id asc), '[]'::json) as list
       from work_item_links l
       where l.project_id=$1
         and l.link_type='blocks'
         and l.source_id in (select id from limited)
         and l.target_id in (select id from limited)
     )
     select l.*,
            pw.number as "_parentNumber",
            (pw.archived_at is not null) as "_parentArchived",
            coalesce(cs.completed, 0) as "_childCompleted",
            coalesce(cs.total, 0) as "_childTotal",
            (select count(*)::int > ${TIMELINE_MAX_ITEMS} from page) as "_truncated",
            case when l."_rn" = 1 then (select list from edges) else null end as "_edges"
     from limited l
     left join work_items pw on pw.project_id=$1 and pw.id=l."parentId"
     left join child_stats cs on cs.id=l.id
     order by l."_rn" asc`,
    query.params,
  );

  if (rows.length === 0) {
    return { items: [], edges: [], totalCount: 0, truncated: false, todayIso };
  }

  const truncated = Boolean(rows[0]?._truncated);
  const totalCount = rows[0]?.totalCount ?? 0;
  const edges = rows[0]?._edges ?? [];

  const items: TimelineItem[] = rows.map((row) => {
    const workItem = toWorkItem(row);
    const hasChildren = row._childTotal > 0;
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
      parentNumber: row._parentNumber ?? null,
      parentArchived: Boolean(row._parentArchived),
      childProgress: hasChildren ? { completed: row._childCompleted, total: row._childTotal } : null,
      hasActiveChildInScope: Boolean(row.hasActiveChildInScope),
      blockedByCount: Number(row.blockedByCount),
      version: workItem.version,
      createdAt: workItem.createdAt,
    };
  });

  return { items, edges, totalCount, truncated, todayIso };
}
