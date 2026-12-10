import { z } from 'zod';
import { idSchema, prioritySchema, type Actor, type Id, type Scope } from '@/shared/contracts';
import { digestScope, makeCursor, parseCursor } from '../cursor';
import { db } from '../db';
import { loadItemFieldValues } from '../work-items/custom-fields';
import { loadHierarchySummaries } from '../work-items/hierarchy';
import { blockedByCountSelectSql } from '../work-items/links';
import { listStatuses } from '../work-items/settings';
import { scopeId } from '../work-items/types';
import { boardFilters, buildBoard, type BoardCard, type BoardResult } from '@/shared/board-model';
import { matchingSql, priorityRank, prioritySql, tableRowFrom, type Filters } from './queries';
import { boardQuickFilters, type QuickFilterKey } from './quick-filters';
export { canDrop } from '@/shared/board-model';

const pageSize = 100;
const postgresYear = (date: string) => !date.startsWith('0000-');
const anchorSchema = z.object({
  priority: prioritySchema,
  dueDate: z.iso.date().refine(postgresYear).nullable(),
  createdAt: z.iso.datetime({ precision: 3 }).refine(postgresYear),
  id: idSchema,
});
const sortKeys = [`-(${prioritySql})`, "coalesce(w.due_date,'infinity'::date)", 'w.created_at', 'w.id'];
const cardSelect = `w.id,w.number,w.title,w.type,w.status_id as "statusId",w.assignee_id as "assigneeId",a.display_name as "assigneeName",
  case when a.id is not null then m.exited_at is null and a.disabled_at is null end as "assigneeActive",
  w.priority,w.start_date::text as "startDate",w.due_date::text as "dueDate",w.estimate_days as "estimateDays",w.created_at as "createdAt",w.version,${blockedByCountSelectSql}`;
type BoardRow = Omit<
  BoardCard,
  'createdAt' | 'childProgress' | 'customFields' | 'estimateDays' | 'estimateRolledUp'
> & {
  estimateDays: string | number | null;
  createdAt: Date;
};

export async function queryBoard(
  actor: Actor,
  projectId: Id,
  scope: Scope,
  input: {
    filters: Filters;
    search?: string;
    quickFilters?: readonly QuickFilterKey[];
    swimlanes: boolean;
    cursor?: string;
  },
): Promise<BoardResult & { nextCursor: string | null }> {
  const [statuses, query] = await Promise.all([
    listStatuses(actor, projectId),
    matchingSql(actor, projectId, scope, {
      filters: boardFilters(input.filters),
      search: input.search,
      quickFilters: boardQuickFilters(input.quickFilters ?? []),
    }),
  ]);
  const context = digestScope(
    'board',
    projectId,
    scopeId(scope),
    query.filters,
    query.search,
    query.quickFilters,
    input.swimlanes,
  );
  const previous = parseCursor(input.cursor, context, anchorSchema);
  query.where.push('s.enabled');
  if (previous) {
    const rank = query.parameter(-priorityRank[previous.priority]);
    const due = query.parameter(previous.dueDate ?? 'infinity');
    const created = query.parameter(previous.createdAt);
    const id = query.parameter(previous.id);
    query.where.push(`(${sortKeys.join(',')}) > (${rank}::int,${due}::date,${created}::timestamptz,${id}::uuid)`);
  }
  const { rows } = await db.query<BoardRow>(
    `select ${cardSelect} from ${tableRowFrom}
    where ${query.where.join(' and ')} order by ${sortKeys.join(',')} limit ${pageSize + 1}`,
    query.params,
  );
  const pageRows = rows.slice(0, pageSize);
  const pageIds = pageRows.map((row) => row.id);
  const [summaries, fieldValues] = await Promise.all([
    loadHierarchySummaries(actor, projectId, pageIds),
    loadItemFieldValues(actor, projectId, pageIds),
  ]);
  const items = pageRows.map((row) => {
    const summary = summaries.get(row.id);
    const estimateRolledUp = Boolean(summary?.hasActiveChildren);
    const ownEstimate = row.estimateDays === null ? null : Number(row.estimateDays);
    return {
      ...row,
      estimateDays: estimateRolledUp ? (summary?.activeChildEstimateSum ?? null) : ownEstimate,
      estimateRolledUp,
      createdAt: row.createdAt.toISOString(),
      childProgress: summary?.childProgress ?? null,
      customFields: fieldValues.get(row.id) ?? {},
    };
  });
  const last = items.at(-1);
  const nextCursor =
    last && rows.length > pageSize
      ? makeCursor(context, {
          priority: last.priority,
          dueDate: last.dueDate,
          createdAt: last.createdAt,
          id: last.id,
        })
      : null;
  return { ...buildBoard(statuses, items, input.swimlanes, query.filters.types), nextCursor };
}
