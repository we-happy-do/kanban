import { z } from 'zod';
import {
  DomainError,
  idSchema,
  itemTypeSchema,
  parse,
  type Actor,
  type Id,
  type ItemType,
  type Priority,
  type Scope,
  type StatusCategory,
  type StatusColor,
} from '@/shared/contracts';
import { db } from '../db';
import { listVisibleProjects, withProjectWriteTx, type ProjectRef } from '../projects/access';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { isIsoDate } from '@/shared/my-task-dates';
import { appendEvents } from './events';
import { blockedByCountSelectSql } from './links';
import {
  toWorkItem,
  versionSchema,
  workItemFrom,
  workItemSelect,
  type Status,
  type WorkItem,
  type WorkItemRow,
} from './types';
import { typeDefaultsFrom } from './workflow-invariants';

export type MyTasksCategory = 'open' | 'unstarted' | 'started' | 'completed';
export type MyTasksOrder = 'project' | 'dueDate';

export type MyTasksSummary = {
  pendingCount: number;
  inProgressCount: number;
  dueSoonOrOverdueCount: number;
  overdueCount: number;
  dueByDay: number[];
};

export type MyTaskItem = {
  id: Id;
  projectId: Id;
  projectCode: string;
  projectName: string;
  number: number;
  title: string;
  type: ItemType;
  statusId: Id;
  statusName: string;
  statusCategory: StatusCategory;
  statusColor: StatusColor | null;
  priority: Priority;
  dueDate: string | null;
  scope: Scope;
  iterationName: string | null;
  version: number;
  blockedByCount: number;
};

export type MyTasksResult = {
  today: string;
  projects: ProjectRef[];
  summary: MyTasksSummary;
  items: MyTaskItem[];
  statusesByProject: Record<Id, Status[]>;
  workflowsByProject: Record<Id, ProjectWorkflowConfig>;
};

const listMyTasksSchema = z.object({
  projectId: z.string().optional(),
  category: z.enum(['open', 'unstarted', 'started', 'completed']).optional(),
  overdueOnly: z.boolean().optional(),
  dueOn: z.iso.date().refine(isIsoDate).optional(),
  search: z.string().max(240).optional(),
  order: z.enum(['project', 'dueDate']).optional(),
});

type MyTaskRowDb = {
  id: Id;
  projectId: Id;
  projectCode: string;
  projectName: string;
  number: number;
  title: string;
  type: ItemType;
  statusId: Id;
  statusName: string;
  statusCategory: StatusCategory;
  statusColor: StatusColor | null;
  priority: Priority;
  dueDate: string | null;
  iterationId: Id | null;
  iterationName: string | null;
  version: number;
  blockedByCount: number;
};

const baseFrom = `
  from work_items w
  join projects p on p.id = w.project_id
  join project_members m on m.project_id = w.project_id and m.user_id = $1 and m.exited_at is null
  join accounts a on a.id = m.user_id and a.disabled_at is null and a.password_hash is not null
  join statuses s on s.project_id = w.project_id and s.id = w.status_id
  left join iterations i on i.project_id = w.project_id and i.id = w.iteration_id
`;

const baseWhere = [
  'w.assignee_id = $1',
  'p.archived_at is null',
  'w.archived_at is null',
  '(w.iteration_id is null or i.archived_at is null)',
];

export async function listMyWorkItems(
  actor: Actor,
  raw?: {
    projectId?: Id;
    category?: MyTasksCategory;
    overdueOnly?: boolean;
    dueOn?: string;
    search?: string;
    order?: MyTasksOrder;
  },
): Promise<MyTasksResult> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  const input = parse(listMyTasksSchema, raw ?? {});

  let scopedProjectId: Id | undefined;
  if (input.projectId !== undefined && input.projectId !== '') {
    if (!idSchema.safeParse(input.projectId).success) throw new DomainError('not_found');
    scopedProjectId = input.projectId;
  }

  const baseParams: unknown[] = [actor.userId];
  const scopeWhere = [...baseWhere];
  if (scopedProjectId) {
    baseParams.push(scopedProjectId);
    scopeWhere.push(`w.project_id = $${baseParams.length}`);
  }

  const listParams = [...baseParams];
  const listWhere = [...scopeWhere];
  const category: MyTasksCategory = input.category ?? 'open';
  if (category === 'open') {
    listWhere.push("s.category <> 'completed'");
  } else {
    listParams.push(category);
    listWhere.push(`s.category = $${listParams.length}`);
  }

  if (input.overdueOnly) {
    listWhere.push("s.category <> 'completed' and w.due_date is not null and w.due_date < current_date");
  }

  if (input.dueOn) {
    listParams.push(input.dueOn);
    listWhere.push(`s.category <> 'completed' and w.due_date = $${listParams.length}::date`);
  }

  const trimmedSearch = input.search?.trim() ?? '';
  if (trimmedSearch) {
    listParams.push(`%${trimmedSearch.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const paramRef = `$${listParams.length}`;
    listWhere.push(`(w.title ilike ${paramRef} or (p.code || '-' || w.number::text) ilike ${paramRef})`);
  }

  const orderBy =
    input.order === 'dueDate'
      ? `w.due_date asc nulls last, case w.priority when 'urgent' then 4 when 'high' then 3 when 'normal' then 2 else 1 end desc, p.code asc, w.number asc`
      : `p.code asc, w.due_date asc nulls last, w.number asc`;

  const [projects, summaryRes, itemsRes] = await Promise.all([
    listVisibleProjects(actor),
    db.query<MyTasksSummary & { today: string }>(
      `with biz as (select current_date as today)
       select
         biz.today::text as "today",
         coalesce(agg."pendingCount", 0)::int as "pendingCount",
         coalesce(agg."inProgressCount", 0)::int as "inProgressCount",
         coalesce(agg."dueSoonOrOverdueCount", 0)::int as "dueSoonOrOverdueCount",
         coalesce(agg."overdueCount", 0)::int as "overdueCount",
         coalesce(agg."dueByDay", array[0, 0, 0, 0, 0, 0, 0]) as "dueByDay"
       from biz
       left join lateral (
         select
           count(*) filter (where s.category = 'unstarted')::int as "pendingCount",
           count(*) filter (where s.category = 'started')::int as "inProgressCount",
           count(*) filter (where s.category <> 'completed' and w.due_date is not null and w.due_date <= biz.today + 3)::int as "dueSoonOrOverdueCount",
           count(*) filter (where s.category <> 'completed' and w.due_date is not null and w.due_date < biz.today)::int as "overdueCount",
           array[
             count(*) filter (where s.category <> 'completed' and w.due_date = biz.today)::int,
             count(*) filter (where s.category <> 'completed' and w.due_date = biz.today + 1)::int,
             count(*) filter (where s.category <> 'completed' and w.due_date = biz.today + 2)::int,
             count(*) filter (where s.category <> 'completed' and w.due_date = biz.today + 3)::int,
             count(*) filter (where s.category <> 'completed' and w.due_date = biz.today + 4)::int,
             count(*) filter (where s.category <> 'completed' and w.due_date = biz.today + 5)::int,
             count(*) filter (where s.category <> 'completed' and w.due_date = biz.today + 6)::int
           ] as "dueByDay"
         ${baseFrom}
         where ${scopeWhere.join(' and ')}
       ) agg on true`,
      baseParams,
    ),
    db.query<MyTaskRowDb>(
      `select
         w.id,
         w.project_id as "projectId",
         p.code as "projectCode",
         p.name as "projectName",
         w.number,
         w.title,
         w.type,
         w.status_id as "statusId",
         s.name as "statusName",
         s.category as "statusCategory",
         s.color as "statusColor",
         w.priority,
         w.due_date::text as "dueDate",
         w.iteration_id as "iterationId",
         i.name as "iterationName",
         w.version,
         ${blockedByCountSelectSql}
       ${baseFrom}
       where ${listWhere.join(' and ')}
       order by ${orderBy}`,
      listParams,
    ),
  ]);

  if (scopedProjectId && !projects.some((p) => p.id === scopedProjectId)) {
    throw new DomainError('not_found');
  }

  const summaryRow = summaryRes.rows[0];
  if (!summaryRow) throw new DomainError('invalid');
  const today = summaryRow.today;
  const summary: MyTasksSummary = {
    pendingCount: summaryRow.pendingCount,
    inProgressCount: summaryRow.inProgressCount,
    dueSoonOrOverdueCount: summaryRow.dueSoonOrOverdueCount,
    overdueCount: summaryRow.overdueCount,
    dueByDay: summaryRow.dueByDay,
  };

  const items: MyTaskItem[] = itemsRes.rows.map(({ iterationId, ...row }) => ({
    ...row,
    scope: iterationId ? { kind: 'iteration', iterationId } : { kind: 'backlog' },
  }));

  const projectIds = [...new Set(items.map((item) => item.projectId))];
  const statusesByProject: Record<Id, Status[]> = {};
  const workflowsByProject: Record<Id, ProjectWorkflowConfig> = {};
  if (projectIds.length > 0) {
    const { rows: metaRows } = await db.query<{
      projectId: Id;
      statuses: Status[];
      workflow: ProjectWorkflowConfig;
    }>(
      `select
         pid as "projectId",
         coalesce((
           select jsonb_agg(
             jsonb_build_object(
               'id', s.id, 'name', s.name, 'category', s.category, 'color', s.color,
               'position', s.position, 'enabled', s.enabled, 'isDefault', s.is_default,
               'applicableTypes', s.applicable_types
             )
             order by s.position, s.id
           )
           from statuses s where s.project_id = pid
         ), '[]'::jsonb) as statuses,
         (
           select jsonb_build_object(
             'typeDefaults', jsonb_object_agg(types.item_type, coalesce(d.status_id, legacy.id)),
             'rules', jsonb_object_agg(types.item_type, coalesce(r.enforce_transitions, false)),
             'transitions', coalesce((
               select jsonb_agg(
                 jsonb_build_object('itemType', e.item_type, 'fromStatusId', e.from_status_id, 'toStatusId', e.to_status_id)
                 order by e.item_type, f.position, t.position, f.id, t.id
               )
               from status_transitions e
               join statuses f on f.project_id = e.project_id and f.id = e.from_status_id and f.enabled and e.item_type = any(f.applicable_types)
               join statuses t on t.project_id = e.project_id and t.id = e.to_status_id and t.enabled and e.item_type = any(t.applicable_types)
               where e.project_id = pid
             ), '[]'::jsonb)
           )
           ${typeDefaultsFrom.replaceAll('$1', 'pid')}
           left join project_workflow_rules r on r.project_id = pid and r.item_type = types.item_type
         ) as workflow
       from unnest($1::uuid[]) as pid`,
      [projectIds, itemTypeSchema.options],
    );
    for (const row of metaRows) {
      statusesByProject[row.projectId] = row.statuses;
      workflowsByProject[row.projectId] = row.workflow;
    }
  }

  return {
    today,
    projects,
    summary,
    items,
    statusesByProject,
    workflowsByProject,
  };
}

export async function updateMyTaskStatus(
  actor: Actor,
  projectId: Id,
  itemId: Id,
  version: number,
  statusId: Id,
): Promise<WorkItem> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  if (!idSchema.safeParse(itemId).success) throw new DomainError('not_found');
  const parsedVersion = parse(versionSchema, version);
  const parsedStatusId = parse(idSchema, statusId);

  return withProjectWriteTx(actor, projectId, 'write', async (client) => {
    const {
      rows: [row],
    } = await client.query<WorkItemRow & { iterationArchivedAt: Date | null }>(
      `select ${workItemSelect}, i.archived_at as "iterationArchivedAt"
       from ${workItemFrom}
       left join iterations i on i.project_id = w.project_id and i.id = w.iteration_id
       where w.project_id = $1 and w.id = $2
       for update of w`,
      [projectId, itemId],
    );
    if (!row) throw new DomainError('not_found');

    const { iterationArchivedAt, ...workItemRow } = row;
    const before = toWorkItem(workItemRow);

    if (
      before.version !== parsedVersion ||
      before.archivedAt !== null ||
      before.assigneeId !== actor.userId ||
      (workItemRow.iterationId !== null && iterationArchivedAt !== null)
    ) {
      throw new DomainError('conflict');
    }

    if (parsedStatusId === before.statusId) return before;

    const {
      rows: [targetStatus],
    } = await client.query<{ id: Id }>(
      `select id from statuses where project_id = $1 and id = $2 and enabled and $3 = any(applicable_types)`,
      [projectId, parsedStatusId, before.type],
    );
    if (!targetStatus) throw new DomainError('invalid', '请选择适用于该类型的启用状态');

    const {
      rows: [rejected],
    } = await client.query<{ targets: string[] }>(
      `select array_remove(array_agg(s.name order by s.position, s.id), null) as targets
       from project_workflow_rules r
       left join status_transitions e
         on e.project_id = r.project_id and e.item_type = r.item_type and e.from_status_id = $3
       left join statuses s
         on s.project_id = r.project_id and s.id = e.to_status_id and s.enabled and r.item_type = any(s.applicable_types)
       where r.project_id = $1 and r.item_type = $2 and r.enforce_transitions
       group by r.project_id, r.item_type
       having count(*) filter (where s.id = $4) = 0`,
      [projectId, before.type, before.statusId, parsedStatusId],
    );
    if (rejected) {
      throw new DomainError(
        'invalid',
        '当前流转规则不允许流转至此状态，允许的目标状态：' + (rejected.targets.join('、') || '无'),
      );
    }

    await client.query(
      'update work_items set status_id = $3, version = version + 1 where project_id = $1 and id = $2',
      [projectId, itemId, parsedStatusId],
    );

    const {
      rows: [afterRow],
    } = await client.query<WorkItemRow>(
      `select ${workItemSelect} from ${workItemFrom} where w.project_id = $1 and w.id = $2`,
      [projectId, itemId],
    );
    if (!afterRow) throw new DomainError('not_found');
    const after = toWorkItem(afterRow);
    await appendEvents(client, actor, before, after, ['status']);
    return after;
  });
}
