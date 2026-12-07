import { z } from 'zod';
import {
  idSchema,
  parse,
  typeFilterSchema,
  type Actor,
  type DateRange,
  type Id,
  type Page,
  type Scope,
  type TypeFilter,
} from '@/shared/contracts';
import { db } from '../db';
import { eventSelect, toEvent, type EventRow } from '../work-items/events';
import { scopeId } from '../work-items/types';
import { digestScope, makeCursor, parseCursor } from '../cursor';
import { parseRange, reportingPageSize, requireReportScope } from './queries';
import {
  categories,
  changeCategorySchema,
  type Change,
  type ChangeCategory,
  type ChangeCount,
  type ChangeSummary,
} from './types';

const beforeScope = "(e.before_snapshot->'scope'->>'iterationId')::uuid";
const afterScope = "(e.after_snapshot->'scope'->>'iterationId')::uuid";
const beforeMatch = `${beforeScope} is not distinct from $2::uuid`;
const afterMatch = `${afterScope} is not distinct from $2::uuid`;
const wasDone = "(e.before_snapshot->>'statusCategory'='completed')";
const isDone = "(e.after_snapshot->>'statusCategory'='completed')";
// Classification and scope/type matching are shared by summary and detail queries.
const classified = `with events as (
  select ${eventSelect},
    case when kind='created' then 'created'
         when kind='moved' and ${beforeMatch} then 'moved_out'
         when kind='moved' then 'moved_in'
         when kind='status' and ${isDone} and not ${wasDone} then 'completed'
         when kind='status' and ${wasDone} and not ${isDone} then 'reopened'
    end as category,
    (kind='created' and ${isDone}) as "createdCompleted"
  from work_item_events e where e.project_id=$1 and e.occurred_at >= $3::timestamptz and e.occurred_at < $4::timestamptz
    and (${afterMatch} or (kind='moved' and ${beforeMatch}))
    and ($5='all' or (case when kind='moved' and ${beforeMatch} then e.before_snapshot else e.after_snapshot end)->>'type'=$5)
)`;

const historyAnchor = z.object({ occurredAt: z.iso.datetime({ offset: true }), id: idSchema });
export async function listChanges(
  actor: Actor,
  projectId: Id,
  scope: Scope,
  input: DateRange & { type?: TypeFilter; category?: ChangeCategory; cursor?: string },
): Promise<Page<Change>> {
  await requireReportScope(actor, projectId, scope);
  const { from, to } = parseRange(input);
  const type = parse(typeFilterSchema, input.type ?? 'all');
  const category = parse(changeCategorySchema.optional(), input.category);
  const context = digestScope('changes', projectId, scopeId(scope), from, to, type, category ?? null);
  const previous = parseCursor(input.cursor, context, historyAnchor);
  const params: unknown[] = [projectId, scopeId(scope), from, to, type, category ?? null];
  if (previous) params.push(previous.occurredAt, previous.id);
  const { rows } = await db.query<EventRow & Omit<Change, keyof EventRow>>(
    `${classified}
    select e.*,a.display_name as "actorName",b.display_name as "beforeAssigneeName",c.display_name as "afterAssigneeName",
       json_build_object('id',w.id,'number',w.number,'title',w.title) as item
    from events e join work_items w on w.project_id=e."projectId" and w.id=e."itemId"
    join accounts a on a.id=e."actorId"
    left join accounts b on b.id=(e."before"->>'assigneeId')::uuid
    left join accounts c on c.id=(e."after"->>'assigneeId')::uuid
    where ($6::text is null or e.category=$6 or ($6='created_completed' and e."createdCompleted"))
    ${previous ? 'and (e."occurredAt",e.id)<($7::timestamptz,$8::uuid)' : ''}
    order by e."occurredAt" desc,e.id desc limit ${reportingPageSize + 1}`,
    params,
  );
  const items = rows.slice(0, reportingPageSize).map((row) => toEvent(row) as Change);
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      last && rows.length > reportingPageSize
        ? makeCursor(context, { occurredAt: last.occurredAt, id: last.id })
        : null,
  };
}

export async function getIterationChangeSummary(
  actor: Actor,
  projectId: Id,
  iterationId: Id,
  input: DateRange & { type?: TypeFilter },
): Promise<ChangeSummary> {
  const scope = { kind: 'iteration' as const, iterationId };
  await requireReportScope(actor, projectId, scope);
  const { from, to } = parseRange(input);
  const type = parse(typeFilterSchema, input.type ?? 'task');
  const { rows } = await db.query<ChangeCount & { category: ChangeCategory }>(
    `${classified}
    select keys.category,count(e.id)::int as "eventCount",count(distinct e."itemId")::int as "distinctItemCount"
    from unnest($6::text[]) as keys(category)
    left join events e on e.category=keys.category or (keys.category='created_completed' and e."createdCompleted") group by keys.category`,
    [projectId, iterationId, from, to, type, categories],
  );
  const byCategory = new Map(rows.map(({ category, ...rest }) => [category, rest]));
  const counts = Object.fromEntries(categories.map((c) => [c, byCategory.get(c)!])) as ChangeSummary['counts'];
  return { projectId, scope, from, to, type, counts };
}
