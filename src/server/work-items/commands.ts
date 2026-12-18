import { randomUUID } from 'node:crypto';
import { DatabaseError, type PoolClient } from 'pg';
import { z } from 'zod';
import {
  type Actor,
  type Id,
  type ItemType,
  type Scope,
  DomainError,
  idSchema,
  parse,
  scopeSchema,
} from '@/shared/contracts';
import { db } from '../db';
import { LOCAL_ADMIN_LOGIN, requireProject, withProjectWriteTx } from '../projects/access';
import { getItemDescriptionTemplateInTx } from '../projects/item-templates';
import { appendEvents, type EventKind } from './events';
import { applyCustomFieldPatchInTx } from './custom-fields';
import * as cfMutations from './custom-field-mutations';
import { assertParentLinkAllowed } from './hierarchy';
import { requireScope } from './settings';
import {
  bulkUpdateOperationSchema,
  bulkUpdateVersionsSchema,
  createItemSchema,
  editItemPatchSchema,
  sameScope,
  scopeId,
  toWorkItem,
  versionSchema,
  workItemFrom,
  workItemSelect,
  type BulkUpdateOperation,
  type CustomFieldPatch,
  type WorkItem,
  type WorkItemEditPatch,
  type WorkItemFields,
  type WorkItemRow,
} from './types';

export { bulkUpdateOperationSchema, bulkUpdateVersionsSchema, type BulkUpdateOperation };

type Queryer = Pick<typeof db, 'query'>;
async function readItem(sql: Queryer, projectId: Id, id: Id, lock = false): Promise<WorkItem> {
  if (!idSchema.safeParse(id).success) throw new DomainError('not_found');
  const {
    rows: [row],
  } = await sql.query<WorkItemRow>(
    `select ${workItemSelect} from ${workItemFrom} where w.project_id=$1 and w.id=$2 ${lock ? 'for update of w' : ''}`,
    [projectId, id],
  );
  if (!row) throw new DomainError('not_found');
  return toWorkItem(row);
}

export async function getItem(actor: Actor, projectId: Id, id: Id): Promise<WorkItem> {
  await requireProject(actor, projectId, 'read');
  return readItem(db, projectId, id);
}

export async function listScopeItems(actor: Actor, projectId: Id, scope: Scope): Promise<WorkItem[]> {
  await requireProject(actor, projectId, 'read');
  await requireScope(projectId, scope);
  return (
    await db.query<WorkItemRow>(
      `select ${workItemSelect} from ${workItemFrom} where w.project_id=$1
    and w.iteration_id is not distinct from $2::uuid and w.archived_at is null order by w.number limit 50`,
      [projectId, scopeId(scope)],
    )
  ).rows.map(toWorkItem);
}

async function requireAssignee(client: PoolClient, projectId: Id, id: Id) {
  if (
    !(
      await client.query(
        `select 1 from project_members m join accounts a on a.id=m.user_id where m.project_id=$1 and m.user_id=$2
    and m.exited_at is null and a.disabled_at is null and a.login<>$3`,
        [projectId, id, LOCAL_ADMIN_LOGIN],
      )
    ).rowCount
  )
    throw new DomainError('invalid', '负责人必须是有效项目成员');
}

async function enabledStatus(client: PoolClient, projectId: Id, itemType: ItemType, id?: Id): Promise<Id> {
  const {
    rows: [row],
  } = await client.query<{ id: Id }>(
    `select id from statuses where project_id=$1 and enabled and $2=any(applicable_types)
      and id=coalesce($3::uuid, (select status_id from project_type_defaults where project_id=$1 and item_type=$2),
        (select id from statuses where project_id=$1 and is_default))`,
    [projectId, itemType, id],
  );
  if (!row) throw new DomainError('invalid', '请选择适用于该类型的启用状态');
  return row.id;
}

async function assertTransitions(client: PoolClient, projectId: Id, items: readonly WorkItem[], target: Id) {
  const {
    rows: [rejected],
  } = await client.query<{ targets: string[] }>(
    `with sources as (
    select distinct item_type,from_id from unnest($2::text[],$3::uuid[]) src(item_type,from_id)
    where from_id<>$4
  )
  select array_remove(array_agg(s.name order by s.position,s.id),null) as targets
  from sources src join project_workflow_rules r on r.project_id=$1 and r.item_type=src.item_type and r.enforce_transitions
  left join status_transitions e on e.project_id=r.project_id and e.item_type=r.item_type and e.from_status_id=src.from_id
  left join statuses s on s.project_id=r.project_id and s.id=e.to_status_id and s.enabled and r.item_type=any(s.applicable_types)
  group by src.item_type,src.from_id having count(*) filter (where s.id=$4)=0
  order by src.item_type,src.from_id limit 1`,
    [projectId, items.map((item) => item.type), items.map((item) => item.statusId), target],
  );
  if (rejected)
    throw new DomainError(
      'invalid',
      '当前流转规则不允许流转至此状态，允许的目标状态：' + (rejected.targets.join('、') || '无'),
    );
}

function assertDateOrder(startDate: string | null, dueDate: string | null) {
  if (startDate !== null && dueDate !== null && startDate > dueDate) {
    throw new DomainError('invalid', '计划开始日期不能晚于截止日期');
  }
}

function mapExternalKeyConflict(error: unknown): never {
  if (
    error instanceof DatabaseError &&
    error.code === '23505' &&
    error.constraint === 'work_items_project_external_key_uidx'
  ) {
    throw new DomainError('conflict', '该外部编号在当前项目中已存在');
  }
  throw error;
}

export type CreateItemInput = Partial<WorkItemFields> & {
  title: string;
  scope: Scope;
  parentId?: Id | null;
  customFields?: CustomFieldPatch;
};

export async function createItemInTx(
  client: PoolClient,
  actor: Actor,
  projectId: Id,
  raw: CreateItemInput,
): Promise<WorkItem> {
  const input = parse(createItemSchema, raw);
  await requireScope(projectId, input.scope, { sql: client, writable: true });
  assertDateOrder(input.startDate ?? null, input.dueDate ?? null);
  const itemType = input.type ?? 'task';
  const statusId = await enabledStatus(client, projectId, itemType, input.statusId);
  if (input.assigneeId) await requireAssignee(client, projectId, input.assigneeId);
  if (input.parentId) await assertParentLinkAllowed(client, projectId, null, input.parentId);
  const description =
    raw.description === undefined
      ? await getItemDescriptionTemplateInTx(client, projectId, itemType)
      : (input.description ?? '');
  const {
    rows: [counter],
  } = await client.query<{ last_number: number }>(
    `update project_counters set last_number=last_number+1
    where project_id=$1 returning last_number`,
    [projectId],
  );
  const id = randomUUID();
  await client
    .query(
      `insert into work_items(id,project_id,number,title,description,type,status_id,assignee_id,priority,start_date,due_date,estimate_days,iteration_id,parent_id,external_key,external_url)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [
        id,
        projectId,
        counter.last_number,
        input.title,
        description,
        itemType,
        statusId,
        input.assigneeId ?? null,
        input.priority ?? 'normal',
        input.startDate ?? null,
        input.dueDate ?? null,
        input.estimateDays ?? null,
        scopeId(input.scope),
        input.parentId ?? null,
        input.externalKey ?? null,
        input.externalUrl ?? null,
      ],
    )
    .catch(mapExternalKeyConflict);
  const after = await readItem(client, projectId, id);
  const cfPatch = input.parentId
    ? await cfMutations.inheritParentRequiredCustomFieldsInTx(client, projectId, input.parentId, input.customFields)
    : input.customFields;
  if (cfPatch && Object.keys(cfPatch).length > 0) await applyCustomFieldPatchInTx(client, projectId, id, cfPatch);
  await cfMutations.assertAllRequiredFieldsPresentInTx(client, projectId, id, after);
  await appendEvents(client, actor, null, after, ['created']);
  return after;
}

export async function createItem(actor: Actor, projectId: Id, raw: CreateItemInput): Promise<WorkItem> {
  return withProjectWriteTx(actor, projectId, 'write', (client) => createItemInTx(client, actor, projectId, raw));
}

async function readLockedVersionedItem(
  client: PoolClient,
  projectId: Id,
  id: Id,
  version: number,
  archived: boolean,
): Promise<WorkItem> {
  const before = await readItem(client, projectId, id, true);
  if (before.version !== parse(versionSchema, version) || !!before.archivedAt !== archived)
    throw new DomainError('conflict');
  return before;
}

export async function editItemInTx(
  client: PoolClient,
  actor: Actor,
  projectId: Id,
  id: Id,
  version: number,
  rawPatch: WorkItemEditPatch,
  options?: { enforceRequired?: boolean },
): Promise<WorkItem> {
  const patch = parse(editItemPatchSchema, rawPatch);
  const before = await readLockedVersionedItem(client, projectId, id, version, false);
  if (!options?.enforceRequired) {
    const req = await cfMutations.readRequiredBuiltinFieldsInTx(client, projectId);
    cfMutations.assertNoRequiredBuiltinCleared(req, patch);
  }
  const set = <K extends keyof WorkItemFields>(field: K): WorkItemFields[K] =>
    patch[field] === undefined ? before[field] : (patch[field] as WorkItemFields[K]);
  const parentId = patch.parentId === undefined ? before.parentId : patch.parentId;
  const builtinChanged =
    parentId !== before.parentId ||
    Object.keys(patch).some(
      (key) =>
        key !== 'parentId' &&
        key !== 'customFields' &&
        set(key as keyof WorkItemFields) !== before[key as keyof WorkItemFields],
    );
  const statusId = set('statusId'),
    assigneeId = set('assigneeId'),
    type = set('type'),
    startDate = set('startDate'),
    dueDate = set('dueDate'),
    estimateDays = set('estimateDays'),
    description = set('description'),
    externalKey = set('externalKey'),
    externalUrl = set('externalUrl');
  assertDateOrder(startDate, dueDate);
  if (patch.estimateDays !== undefined && estimateDays !== before.estimateDays) {
    const hasActiveChildren = await client.query(
      'select 1 from work_items where project_id=$1 and parent_id=$2 and archived_at is null limit 1',
      [projectId, id],
    );
    if (hasActiveChildren.rowCount) {
      throw new DomainError('conflict', '该工作项存在未归档子任务，预估人天由子任务自动汇总，不可直接修改');
    }
  }
  if (statusId !== before.statusId || type !== before.type) await enabledStatus(client, projectId, type, statusId);
  if (statusId !== before.statusId && type === before.type)
    await assertTransitions(client, projectId, [before], statusId);
  if (assigneeId && assigneeId !== before.assigneeId) await requireAssignee(client, projectId, assigneeId);
  if (parentId !== before.parentId && parentId !== null) await assertParentLinkAllowed(client, projectId, id, parentId);
  const customFieldsChanged = patch.customFields
    ? await applyCustomFieldPatchInTx(client, projectId, id, patch.customFields)
    : false;
  const nextBuiltin = { assigneeId, startDate, dueDate, estimateDays, description };
  if (options?.enforceRequired)
    await cfMutations.assertAllRequiredFieldsPresentInTx(client, projectId, id, nextBuiltin);
  if (!builtinChanged && !customFieldsChanged) return before;
  await client
    .query(
      `update work_items set title=$3,description=$4,type=$5,status_id=$6,assignee_id=$7,priority=$8,start_date=$9,due_date=$10,estimate_days=$11,parent_id=$12,external_key=$13,external_url=$14,version=version+1
      where project_id=$1 and id=$2`,
      [
        projectId,
        id,
        set('title'),
        description,
        type,
        statusId,
        assigneeId,
        set('priority'),
        startDate,
        dueDate,
        estimateDays,
        parentId,
        externalKey,
        externalUrl,
      ],
    )
    .catch(mapExternalKeyConflict);
  const after = await readItem(client, projectId, id);
  const kinds: EventKind[] = [];
  if (statusId !== before.statusId) kinds.push('status');
  if (assigneeId !== before.assigneeId) kinds.push('assignee');
  if (type !== before.type) kinds.push('type');
  await appendEvents(client, actor, before, after, kinds);
  return after;
}

export async function editItem(
  actor: Actor,
  projectId: Id,
  id: Id,
  version: number,
  rawPatch: WorkItemEditPatch,
  options?: { enforceRequired?: boolean },
): Promise<WorkItem> {
  return withProjectWriteTx(actor, projectId, 'write', (client) =>
    editItemInTx(client, actor, projectId, id, version, rawPatch, options),
  );
}

export async function archiveItem(actor: Actor, projectId: Id, id: Id, version: number): Promise<WorkItem> {
  return withProjectWriteTx(actor, projectId, 'write', async (client) => {
    const before = await readLockedVersionedItem(client, projectId, id, version, false);
    await client.query(
      'update work_items set archived_at=clock_timestamp(),version=version+1 where project_id=$1 and id=$2',
      [projectId, id],
    );
    const after = await readItem(client, projectId, id);
    await appendEvents(client, actor, before, after, ['archived']);
    return after;
  });
}

export async function restoreItem(
  actor: Actor,
  projectId: Id,
  id: Id,
  version: number,
  replacementStatusId?: Id,
): Promise<WorkItem> {
  return withProjectWriteTx(actor, projectId, 'write', async (client) => {
    const before = await readLockedVersionedItem(client, projectId, id, version, true);
    const statusId = await enabledStatus(
      client,
      projectId,
      before.type,
      replacementStatusId ? parse(idSchema, replacementStatusId) : before.statusId,
    );
    await client.query(
      'update work_items set archived_at=null,status_id=$3,version=version+1 where project_id=$1 and id=$2',
      [projectId, id, statusId],
    );
    const after = await readItem(client, projectId, id);
    await appendEvents(
      client,
      actor,
      before,
      after,
      statusId === before.statusId ? ['restored'] : ['restored', 'status'],
    );
    return after;
  });
}

const moveSchema = z
  .object({ ids: z.array(idSchema).min(1).max(1000), source: scopeSchema, target: scopeSchema })
  .refine((x) => !sameScope(x.source, x.target) && new Set(x.ids).size === x.ids.length);

export async function moveItemsInTx(
  client: PoolClient,
  actor: Actor,
  projectId: Id,
  {
    ids,
    source,
    target,
    versions,
    requireIncomplete = false,
  }: {
    ids: Id[];
    source: Scope;
    target: Scope;
    versions?: ReadonlyMap<Id, number>;
    requireIncomplete?: boolean;
  },
): Promise<{ moved: number }> {
  if (sameScope(source, target)) throw new DomainError('invalid');
  const { rows } = await client.query<WorkItemRow>(
    `select ${workItemSelect} from ${workItemFrom} where w.project_id=$1
    and w.id=any($2::uuid[]) order by w.id for update of w`,
    [projectId, ids],
  );
  if (rows.length !== ids.length) throw new DomainError('not_found');
  const items = rows.map(toWorkItem);
  if (
    items.some(
      (w) =>
        w.archivedAt ||
        !sameScope(w.scope, source) ||
        (versions && versions.get(w.id) !== w.version) ||
        (requireIncomplete && w.statusCategory === 'completed'),
    )
  ) {
    throw new DomainError('conflict');
  }
  await client.query(
    'update work_items set iteration_id=$3,version=version+1 where project_id=$1 and id=any($2::uuid[])',
    [projectId, ids, scopeId(target)],
  );
  const changeId = randomUUID(),
    time = new Date();
  for (const item of items)
    await appendEvents(client, actor, item, { ...item, scope: target }, ['moved'], changeId, time);
  return { moved: items.length };
}

export async function moveItems(
  actor: Actor,
  projectId: Id,
  raw: { ids: Id[]; source: Scope; target: Scope },
): Promise<{ moved: number }> {
  const { ids, source, target } = parse(moveSchema, raw);
  return withProjectWriteTx(actor, projectId, 'write', async (client) => {
    await requireScope(projectId, source, { sql: client });
    await requireScope(projectId, target, { sql: client, writable: true });
    return moveItemsInTx(client, actor, projectId, { ids, source, target });
  });
}

export { bulkReparentItems, bulkUpdateItems } from './bulk-commands';
