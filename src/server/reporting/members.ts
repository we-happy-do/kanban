import { z } from 'zod';
import { idSchema, parse, typeFilterSchema, type Actor, type Id, type Page, type TypeFilter } from '../contracts';
import { db } from '../db';
import { toWorkItem, workItemFrom, workItemSelect, type WorkItem, type WorkItemRow } from '../work-items/types';
import { digestScope, makeCursor, parseCursor } from '../cursor';
import { reportingPageSize, requireReportScope } from './queries';
import type { MemberRow, MemberStats } from './types';

const scopeFor = (iterationId: Id) => ({ kind: 'iteration' as const, iterationId });
const active = 'm.exited_at is null and a.disabled_at is null';
export async function getIterationMemberStats(
  actor: Actor,
  projectId: Id,
  iterationId: Id,
  requested: TypeFilter = 'task',
): Promise<MemberStats> {
  const scope = scopeFor(iterationId);
  await requireReportScope(actor, projectId, scope);
  const type = parse(typeFilterSchema, requested);
  const { rows } = await db.query<Omit<MemberRow, 'rate'>>(
    `with totals as (
    select w.assignee_id,count(*)::int as total,count(*) filter (where s.category='completed')::int as completed
    from ${workItemFrom} where w.project_id=$1 and w.iteration_id=$2 and w.archived_at is null and ($3='all' or w.type=$3)
    group by w.assignee_id
  ), people as (
    select a.id as "assigneeId",a.display_name as "displayName",${active} as active,
       coalesce(t.total,0) as total,coalesce(t.completed,0) as completed
    from project_members m join accounts a on a.id=m.user_id left join totals t on t.assignee_id=a.id
    where m.project_id=$1 and ((${active}) or t.total>0)
    union all
    select null,'未分配',true,total,completed from totals where assignee_id is null
  ) select * from people order by ("assigneeId" is null),active desc,"displayName","assigneeId"`,
    [projectId, iterationId, type],
  );
  return {
    projectId,
    scope,
    type,
    members: rows.map((row) => ({ ...row, rate: row.total ? row.completed / row.total : null })),
  };
}

const memberInput = z.object({
  type: typeFilterSchema,
  assigneeId: idSchema.nullable(),
  completedOnly: z.boolean(),
  cursor: z.string().optional(),
});
const anchor = z.object({ number: z.number().int().min(1).max(2147483647), id: idSchema });
export async function listMemberItems(
  actor: Actor,
  projectId: Id,
  iterationId: Id,
  raw: { type: TypeFilter; assigneeId: Id | null; completedOnly: boolean; cursor?: string },
): Promise<Page<WorkItem>> {
  await requireReportScope(actor, projectId, scopeFor(iterationId));
  const { type, assigneeId, completedOnly, cursor } = parse(memberInput, raw);
  const context = digestScope('member', projectId, iterationId, type, assigneeId, completedOnly);
  const previous = parseCursor(cursor, context, anchor);
  const params = [
    projectId,
    iterationId,
    type,
    assigneeId,
    completedOnly,
    ...(previous ? [previous.number, previous.id] : []),
  ];
  const { rows } = await db.query<WorkItemRow>(
    `select ${workItemSelect} from ${workItemFrom} where w.project_id=$1 and w.iteration_id=$2
    and w.archived_at is null and ($3='all' or w.type=$3) and w.assignee_id is not distinct from $4::uuid
    and (not $5::boolean or s.category='completed') ${previous ? 'and (w.number,w.id)>($6::int,$7::uuid)' : ''}
    order by w.number,w.id limit ${reportingPageSize + 1}`,
    params,
  );
  const items = rows.slice(0, reportingPageSize).map(toWorkItem);
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      last && rows.length > reportingPageSize ? makeCursor(context, { number: last.number, id: last.id }) : null,
  };
}
