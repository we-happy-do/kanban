import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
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
import { requireProject, withProjectWriteTx } from '../projects/access';
import { getItemDescriptionTemplateInTx } from '../projects/item-templates';
import { appendEvents, type EventKind } from './events';
import { applyCustomFieldPatchInTx } from './custom-fields';
import * as cfMutations from './custom-field-mutations';
import { assertParentLinkAllowed } from './hierarchy';
import { requireScope } from './settings';
import {
  bulkUpdateOperationSchema,
  bulkUpdateSchema,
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
    and m.exited_at is null and a.disabled_at is null`,
        [projectId, id],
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

export async function createItem(
  actor: Actor,
  projectId: Id,
  raw: Partial<WorkItemFields> & { title: string; scope: Scope; parentId?: Id | null; customFields?: CustomFieldPatch },
): Promise<WorkItem> {
  const input = parse(createItemSchema, raw);
  return withProjectWriteTx(actor, projectId, 'write', async (client) => {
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
    await client.query(
      `insert into work_items(id,project_id,number,title,description,type,status_id,assignee_id,priority,start_date,due_date,estimate_days,iteration_id,parent_id)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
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
      ],
    );
    const after = await readItem(client, projectId, id);
    const cfPatch = input.parentId
      ? await cfMutations.inheritParentRequiredCustomFieldsInTx(client, projectId, input.parentId, input.customFields)
      : input.customFields;
    if (cfPatch && Object.keys(cfPatch).length > 0) await applyCustomFieldPatchInTx(client, projectId, id, cfPatch);
    await cfMutations.assertAllRequiredFieldsPresentInTx(client, projectId, id, after);
    await appendEvents(client, actor, null, after, ['created']);
    return after;
  });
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

export async function editItem(
  actor: Actor,
  projectId: Id,
  id: Id,
  version: number,
  rawPatch: WorkItemEditPatch,
  options?: { enforceRequired?: boolean },
): Promise<WorkItem> {
  const patch = parse(editItemPatchSchema, rawPatch);
  return withProjectWriteTx(actor, projectId, 'write', async (client) => {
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
      description = set('description');
    assertDateOrder(startDate, dueDate);
    if (statusId !== before.statusId || type !== before.type) await enabledStatus(client, projectId, type, statusId);
    if (statusId !== before.statusId && type === before.type)
      await assertTransitions(client, projectId, [before], statusId);
    if (assigneeId && assigneeId !== before.assigneeId) await requireAssignee(client, projectId, assigneeId);
    if (parentId !== before.parentId && parentId !== null)
      await assertParentLinkAllowed(client, projectId, id, parentId);
    const customFieldsChanged = patch.customFields
      ? await applyCustomFieldPatchInTx(client, projectId, id, patch.customFields)
      : false;
    const nextBuiltin = { assigneeId, startDate, dueDate, estimateDays, description };
    if (options?.enforceRequired)
      await cfMutations.assertAllRequiredFieldsPresentInTx(client, projectId, id, nextBuiltin);
    if (!builtinChanged && !customFieldsChanged) return before;
    await client.query(
      `update work_items set title=$3,description=$4,type=$5,status_id=$6,assignee_id=$7,priority=$8,start_date=$9,due_date=$10,estimate_days=$11,parent_id=$12,version=version+1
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
      ],
    );
    const after = await readItem(client, projectId, id);
    const kinds: EventKind[] = [];
    if (statusId !== before.statusId) kinds.push('status');
    if (assigneeId !== before.assigneeId) kinds.push('assignee');
    if (type !== before.type) kinds.push('type');
    await appendEvents(client, actor, before, after, kinds);
    return after;
  });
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

export async function bulkUpdateItems(
  actor: Actor,
  projectId: Id,
  raw: { ids: Id[]; versions?: Record<Id, number>; operation: BulkUpdateOperation },
): Promise<{ updated: number }> {
  const { ids, versions, operation } = parse(bulkUpdateSchema, raw);
  return withProjectWriteTx(actor, projectId, 'write', async (client) => {
    if (operation.kind === 'assignee' && operation.assigneeId)
      await requireAssignee(client, projectId, operation.assigneeId);

    const { rows } = await client.query<WorkItemRow>(
      `select ${workItemSelect} from ${workItemFrom} where w.project_id=$1
        and w.id=any($2::uuid[]) order by w.id for update of w`,
      [projectId, ids],
    );
    if (rows.length !== ids.length) throw new DomainError('not_found');
    const items = rows.map(toWorkItem);
    if (items.some((w) => w.archivedAt)) throw new DomainError('conflict');
    if (versions && items.some((w) => !Object.hasOwn(versions, w.id) || w.version !== versions[w.id])) {
      throw new DomainError('conflict', '所选工作项已被其他人修改，请刷新后重试');
    }
    if (operation.kind === 'custom_field') {
      const changedIds = await cfMutations.applyBulkCustomFieldInTx(
        client,
        projectId,
        items.map((item) => item.id),
        operation,
      );
      if (changedIds.length === 0) return { updated: 0 };
      await client.query('update work_items set version=version+1 where project_id=$1 and id=any($2::uuid[])', [
        projectId,
        changedIds,
      ]);
      return { updated: changedIds.length };
    }
    if (operation.kind === 'assignee' && !operation.assigneeId) {
      if ((await cfMutations.readRequiredBuiltinFieldsInTx(client, projectId)).includes('assignee'))
        throw new DomainError('invalid', '必填字段「负责人」不能为空');
    }

    if (operation.kind === 'status') {
      const types = [...new Set(items.map((item) => item.type))];
      const target = await client.query(
        `select 1 from statuses where project_id=$1 and id=$2 and enabled
        and applicable_types @> $3::text[]`,
        [projectId, operation.statusId, types],
      );
      if (!target.rowCount) throw new DomainError('invalid', '请选择适用于全部所选工作项类型的启用状态');
      await assertTransitions(client, projectId, items, operation.statusId);
    }

    const changed = items.filter((item) => {
      switch (operation.kind) {
        case 'status':
          return item.statusId !== operation.statusId;
        case 'assignee':
          return item.assigneeId !== operation.assigneeId;
        case 'priority':
          return item.priority !== operation.priority;
        case 'archive':
          return true;
      }
    });
    if (changed.length === 0) return { updated: 0 };

    const changedIds = changed.map((item) => item.id);
    const colValue: Record<Exclude<BulkUpdateOperation['kind'], 'archive' | 'custom_field'>, [string, unknown]> = {
      status: ['status_id', operation.kind === 'status' ? operation.statusId : null],
      assignee: ['assignee_id', operation.kind === 'assignee' ? operation.assigneeId : null],
      priority: ['priority', operation.kind === 'priority' ? operation.priority : null],
    };
    if (operation.kind === 'archive') {
      await client.query(
        'update work_items set archived_at=clock_timestamp(),version=version+1 where project_id=$1 and id=any($2::uuid[])',
        [projectId, changedIds],
      );
    } else {
      const [col, val] = colValue[operation.kind];
      await client.query(
        `update work_items set ${col}=$3,version=version+1 where project_id=$1 and id=any($2::uuid[])`,
        [projectId, changedIds, val],
      );
    }

    const eventKind: EventKind | null =
      operation.kind === 'status' || operation.kind === 'assignee'
        ? operation.kind
        : operation.kind === 'archive'
          ? 'archived'
          : null;
    if (eventKind) {
      const { rows: afterRows } = await client.query<WorkItemRow>(
        `select ${workItemSelect} from ${workItemFrom} where w.project_id=$1 and w.id=any($2::uuid[]) order by w.id`,
        [projectId, changedIds],
      );
      const afterById = new Map(afterRows.map(toWorkItem).map((item) => [item.id, item]));
      const changeId = randomUUID(),
        time = new Date();
      for (const item of changed) {
        const after = afterById.get(item.id);
        if (!after) throw new DomainError('not_found');
        await appendEvents(client, actor, item, after, [eventKind], changeId, time);
      }
    }
    return { updated: changed.length };
  });
}
