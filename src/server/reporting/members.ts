import { z } from 'zod';
import { idSchema, parse, typeFilterSchema, type Actor, type Id, type Page, type TypeFilter } from '@/shared/contracts';
import { db } from '../db';
import { LOCAL_ADMIN_LOGIN } from '../projects/access';
import { toWorkItem, workItemFrom, workItemSelect, type WorkItem, type WorkItemRow } from '../work-items/types';
import { digestScope, makeCursor, parseCursor } from '../cursor';
import { reportingPageSize, requireReportScope } from './queries';
import type { MemberStats } from './types';

const scopeFor = (iterationId: Id) => ({ kind: 'iteration' as const, iterationId });
const active = 'm.exited_at is null and a.disabled_at is null';
const round2 = (value: number) => Math.round(value * 100) / 100;

type MemberStatsRow = {
  assigneeId: Id | null;
  displayName: string;
  active: boolean;
  total: number;
  completed: number;
  estimateTotal: number;
  estimateCompleted: number;
};

export async function getIterationMemberStats(
  actor: Actor,
  projectId: Id,
  iterationId: Id,
  requested: TypeFilter = 'task',
): Promise<MemberStats> {
  const scope = scopeFor(iterationId);
  await requireReportScope(actor, projectId, scope);
  const type = parse(typeFilterSchema, requested);
  const { rows } = await db.query<MemberStatsRow>(
    `with scoped as (
      select w.id,w.parent_id,w.assignee_id,s.category,w.estimate_days
      from ${workItemFrom}
      where w.project_id=$1 and w.iteration_id=$2 and w.archived_at is null and ($3='all' or w.type=$3)
    ), parents_with_children as (
      select distinct parent_id from scoped where parent_id is not null
    ), totals as (
      select sc.assignee_id,
        count(*)::int as total,
        count(*) filter (where sc.category='completed')::int as completed,
        coalesce(sum(case when pwc.parent_id is null then sc.estimate_days else 0 end),0)::float8 as "estimateTotal",
        coalesce(sum(case when pwc.parent_id is null and sc.category='completed' then sc.estimate_days else 0 end),0)::float8 as "estimateCompleted"
      from scoped sc
      left join parents_with_children pwc on pwc.parent_id=sc.id
      group by sc.assignee_id
    ), people as (
      select a.id as "assigneeId",a.display_name as "displayName",${active} as active,
         coalesce(t.total,0) as total,coalesce(t.completed,0) as completed,
         coalesce(t."estimateTotal",0)::float8 as "estimateTotal",
         coalesce(t."estimateCompleted",0)::float8 as "estimateCompleted"
      from project_members m join accounts a on a.id=m.user_id left join totals t on t.assignee_id=a.id
      where m.project_id=$1 and ((${active} and a.login<>$4) or t.total>0)
      union all
      select null,'未分配',true,total,completed,"estimateTotal","estimateCompleted" from totals where assignee_id is null
    ) select * from people order by ("assigneeId" is null),active desc,"displayName","assigneeId"`,
    [projectId, iterationId, type, LOCAL_ADMIN_LOGIN],
  );
  return {
    projectId,
    scope,
    type,
    members: rows.map((row) => {
      const estTotal = round2(Number(row.estimateTotal));
      const estCompleted = round2(Number(row.estimateCompleted));
      return {
        assigneeId: row.assigneeId,
        displayName: row.displayName,
        active: row.active,
        total: row.total,
        completed: row.completed,
        open: row.total - row.completed,
        rate: row.total ? row.completed / row.total : null,
        estimateDays: {
          total: estTotal,
          completed: estCompleted,
          open: round2(estTotal - estCompleted),
        },
      };
    }),
  };
}

export type MemberItemsFilter = 'all' | 'completed' | 'open';
const memberFilterSchema = z.enum(['all', 'completed', 'open']);
const memberInput = z.object({
  type: typeFilterSchema,
  assigneeId: idSchema.nullable(),
  completedOnly: z.boolean().optional(),
  filter: memberFilterSchema.optional(),
  cursor: z.string().optional(),
});
const anchor = z.object({ number: z.number().int().min(1).max(2147483647), id: idSchema });
export async function listMemberItems(
  actor: Actor,
  projectId: Id,
  iterationId: Id,
  raw: {
    type: TypeFilter;
    assigneeId: Id | null;
    completedOnly?: boolean;
    filter?: MemberItemsFilter;
    cursor?: string;
  },
): Promise<Page<WorkItem>> {
  await requireReportScope(actor, projectId, scopeFor(iterationId));
  const { type, assigneeId, completedOnly, filter, cursor } = parse(memberInput, raw);
  const effectiveFilter: MemberItemsFilter = filter ?? (completedOnly ? 'completed' : 'all');
  const context = digestScope('member', projectId, iterationId, type, assigneeId, effectiveFilter);
  const previous = parseCursor(cursor, context, anchor);
  const params = [
    projectId,
    iterationId,
    type,
    assigneeId,
    effectiveFilter,
    ...(previous ? [previous.number, previous.id] : []),
  ];
  const { rows } = await db.query<WorkItemRow>(
    `select ${workItemSelect} from ${workItemFrom} where w.project_id=$1 and w.iteration_id=$2
    and w.archived_at is null and ($3='all' or w.type=$3) and w.assignee_id is not distinct from $4::uuid
    and ($5='all' or ($5='completed' and s.category='completed') or ($5='open' and s.category<>'completed'))
    ${previous ? 'and (w.number,w.id)>($6::int,$7::uuid)' : ''}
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
