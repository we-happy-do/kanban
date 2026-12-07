import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { ProjectWorkflowConfig } from '../../ui/workspace/workflow-helpers';
import {
  DomainError,
  idSchema,
  itemTypeSchema,
  parse,
  statusCategorySchema,
  type Actor,
  type Id,
  type ItemType,
} from '@/shared/contracts';
import { db, transaction } from '../db';
import { lockProject, requireProject } from '../projects/access';

const typeDefaultsFrom = `from unnest($2::text[]) as types(item_type)
  left join project_type_defaults d on d.project_id=$1 and d.item_type=types.item_type
  left join statuses legacy on legacy.project_id=$1 and legacy.is_default`;

export async function assertWorkflowInvariants(client: PoolClient, projectId: Id): Promise<void> {
  const missing = await client.query(
    `select 1 from unnest($2::text[]) as types(item_type)
    cross join unnest($3::text[]) as categories(category)
    where not exists (select 1 from statuses s where s.project_id=$1 and s.enabled
      and s.category=categories.category and types.item_type=any(s.applicable_types)) limit 1`,
    [projectId, itemTypeSchema.options, statusCategorySchema.options],
  );
  if (missing.rowCount) throw new DomainError('conflict', '每个类型的每种语义分类须至少保留一个启用状态');
  const invalid = await client.query(
    `select 1 ${typeDefaultsFrom}
    left join statuses s on s.project_id=$1 and s.id=coalesce(d.status_id,legacy.id)
    where s.id is null or not s.enabled or s.category<>'unstarted' or not types.item_type=any(s.applicable_types)
    or (types.item_type='task' and not s.is_default) limit 1`,
    [projectId, itemTypeSchema.options],
  );
  if (invalid.rowCount) throw new DomainError('conflict', '每个类型须保留适用且启用的默认未开始状态');
}

export async function getProjectWorkflowConfig(actor: Actor, projectId: Id): Promise<ProjectWorkflowConfig> {
  await requireProject(actor, projectId, 'read');
  return readProjectWorkflowConfig(db, projectId);
}
export async function readProjectWorkflowConfig(
  sql: Pick<typeof db, 'query'>,
  projectId: Id,
): Promise<ProjectWorkflowConfig> {
  const {
    rows: [config],
  } = await sql.query<ProjectWorkflowConfig>(
    `select
    jsonb_object_agg(types.item_type,coalesce(d.status_id,legacy.id)) as "typeDefaults",
    jsonb_object_agg(types.item_type,coalesce(r.enforce_transitions,false)) as rules,
    (select coalesce(jsonb_agg(jsonb_build_object('itemType',e.item_type,'fromStatusId',e.from_status_id,'toStatusId',e.to_status_id)
      order by e.item_type,f.position,t.position,f.id,t.id),'[]'::jsonb)
      from status_transitions e
      join statuses f on f.project_id=e.project_id and f.id=e.from_status_id and f.enabled and e.item_type=any(f.applicable_types)
      join statuses t on t.project_id=e.project_id and t.id=e.to_status_id and t.enabled and e.item_type=any(t.applicable_types)
      where e.project_id=$1) as transitions
    ${typeDefaultsFrom}
    left join project_workflow_rules r on r.project_id=$1 and r.item_type=types.item_type`,
    [projectId, itemTypeSchema.options],
  );
  return config;
}

export async function setTypeDefaultStatus(
  actor: Actor,
  projectId: Id,
  itemType: ItemType,
  statusId: Id,
): Promise<void> {
  parse(itemTypeSchema, itemType);
  parse(idSchema, statusId);
  await transaction(async (client) => {
    await lockProject(client, actor, projectId, 'admin');
    const {
      rows: [s],
    } = await client.query<{ usable: boolean }>(
      `select enabled and category='unstarted' and $3=any(applicable_types) as usable
      from statuses where project_id=$1 and id=$2`,
      [projectId, statusId, itemType],
    );
    if (!s) throw new DomainError('not_found');
    if (!s.usable) throw new DomainError('invalid', '请选择适用且启用的未开始状态');
    if (itemType === 'task') {
      // 固化仍依赖旧默认值的类型，再切换兼容标记。
      await client.query(
        `insert into project_type_defaults(project_id,item_type,status_id)
        select $1,types.item_type,legacy.id ${typeDefaultsFrom}
        where d.status_id is null and legacy.id is not null`,
        [projectId, itemTypeSchema.options],
      );
      await client.query('update statuses set is_default=false where project_id=$1 and is_default', [projectId]);
      await client.query('update statuses set is_default=true where project_id=$1 and id=$2', [projectId, statusId]);
    }
    await client.query(
      `insert into project_type_defaults(project_id,item_type,status_id) values($1,$2,$3)
      on conflict(project_id,item_type) do update set status_id=excluded.status_id`,
      [projectId, itemType, statusId],
    );
    await assertWorkflowInvariants(client, projectId);
  });
}

const rulesSchema = z.object({
  enforceTransitions: z.boolean(),
  transitions: z.array(z.object({ fromStatusId: idSchema, toStatusId: idSchema })),
});
export async function saveWorkflowRules(
  actor: Actor,
  projectId: Id,
  itemType: ItemType,
  raw: z.infer<typeof rulesSchema>,
): Promise<void> {
  parse(itemTypeSchema, itemType);
  const input = parse(rulesSchema, raw);
  await transaction(async (client) => {
    await lockProject(client, actor, projectId, 'admin');
    const ids = [...new Set(input.transitions.flatMap((e) => [e.fromStatusId, e.toStatusId]))];
    const valid = await client.query(
      `select id from statuses where project_id=$1 and enabled and $2=any(applicable_types) and id=any($3::uuid[])`,
      [projectId, itemType, ids],
    );
    if (valid.rowCount !== ids.length) throw new DomainError('invalid', '流转规则仅可包含适用且启用的状态');
    await client.query(
      `insert into project_workflow_rules(project_id,item_type,enforce_transitions) values($1,$2,$3)
      on conflict(project_id,item_type) do update set enforce_transitions=excluded.enforce_transitions`,
      [projectId, itemType, input.enforceTransitions],
    );
    await client.query('delete from status_transitions where project_id=$1 and item_type=$2', [projectId, itemType]);
    await client.query(
      `insert into status_transitions(project_id,item_type,from_status_id,to_status_id)
      select distinct $1::uuid,$2::text,f,t from unnest($3::uuid[],$4::uuid[]) edge(f,t)`,
      [projectId, itemType, input.transitions.map((e) => e.fromStatusId), input.transitions.map((e) => e.toStatusId)],
    );
  });
}
