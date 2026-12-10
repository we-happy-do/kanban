import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { DomainError, idSchema, parse, type Actor, type Id, type Scope } from '@/shared/contracts';
import { LOCAL_ADMIN_LOGIN, withProjectWriteTx } from '../projects/access';
import * as cfMutations from './custom-field-mutations';
import { applyCustomFieldPatchInTx } from './custom-fields';
import { appendEvents, type EventKind } from './events';
import { requireScope } from './settings';
import {
  bulkUpdateOperationSchema,
  bulkUpdateSchema,
  bulkUpdateVersionsSchema,
  sameScope,
  scopeId,
  toWorkItem,
  workItemFrom,
  workItemSelect,
  type BulkUpdateOperation,
  type WorkItem,
  type WorkItemRow,
} from './types';

export { bulkUpdateOperationSchema, bulkUpdateVersionsSchema, type BulkUpdateOperation };

const bulkReparentSchema = z
  .object({
    ids: z.array(idSchema).min(1).max(1000),
    versions: bulkUpdateVersionsSchema.optional(),
    parentId: idSchema.nullable(),
    syncScopeWithParent: z.boolean().optional(),
  })
  .refine(
    (x) =>
      new Set(x.ids).size === x.ids.length &&
      (!x.versions ||
        (Object.keys(x.versions).length === x.ids.length && x.ids.every((id) => Object.hasOwn(x.versions!, id)))),
  );

async function requireAssigneeInTx(client: PoolClient, projectId: Id, id: Id) {
  const { rowCount } = await client.query(
    `select 1 from project_members m join accounts a on a.id=m.user_id
     where m.project_id=$1 and m.user_id=$2 and m.exited_at is null and a.disabled_at is null and a.login<>$3`,
    [projectId, id, LOCAL_ADMIN_LOGIN],
  );
  if (!rowCount) throw new DomainError('invalid', '负责人必须是有效项目成员');
}

async function assertTransitionsInTx(client: PoolClient, projectId: Id, items: readonly WorkItem[], target: Id) {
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
  if (rejected) {
    throw new DomainError(
      'invalid',
      '当前流转规则不允许流转至此状态，允许的目标状态：' + (rejected.targets.join('、') || '无'),
    );
  }
}

async function lockActiveItems(
  client: PoolClient,
  projectId: Id,
  ids: readonly Id[],
  versions?: Record<Id, number>,
): Promise<WorkItem[]> {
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
  return items;
}

async function loadAfterMap(client: PoolClient, projectId: Id, ids: readonly Id[]): Promise<Map<Id, WorkItem>> {
  const { rows } = await client.query<WorkItemRow>(
    `select ${workItemSelect} from ${workItemFrom} where w.project_id=$1 and w.id=any($2::uuid[]) order by w.id`,
    [projectId, ids],
  );
  return new Map(rows.map(toWorkItem).map((item) => [item.id, item]));
}

export async function bulkUpdateItems(
  actor: Actor,
  projectId: Id,
  raw: { ids: Id[]; versions?: Record<Id, number>; operation: BulkUpdateOperation },
): Promise<{ updated: number }> {
  const { ids, versions, operation } = parse(bulkUpdateSchema, raw);
  return withProjectWriteTx(actor, projectId, 'write', async (client) => {
    if (operation.kind === 'assignee' && operation.assigneeId) {
      await requireAssigneeInTx(client, projectId, operation.assigneeId);
    }
    const items = await lockActiveItems(client, projectId, ids, versions);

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

    if (
      (operation.kind === 'assignee' && !operation.assigneeId) ||
      (operation.kind === 'startDate' && operation.startDate === null) ||
      (operation.kind === 'dueDate' && operation.dueDate === null) ||
      (operation.kind === 'estimateDays' && operation.estimateDays === null)
    ) {
      const required = await cfMutations.readRequiredBuiltinFieldsInTx(client, projectId);
      const labelMap = {
        assignee: '负责人',
        startDate: '计划开始日期',
        dueDate: '截止日期',
        estimateDays: '预估人天',
      } as const;
      const key = operation.kind === 'assignee' ? 'assignee' : operation.kind;
      if (required.includes(key as (typeof required)[number])) {
        throw new DomainError('invalid', `必填字段「${labelMap[key]}」不能为空`);
      }
    }

    if (operation.kind === 'status') {
      const types = [...new Set(items.map((item) => item.type))];
      const target = await client.query(
        `select 1 from statuses where project_id=$1 and id=$2 and enabled and applicable_types @> $3::text[]`,
        [projectId, operation.statusId, types],
      );
      if (!target.rowCount) throw new DomainError('invalid', '请选择适用于全部所选工作项类型的启用状态');
      await assertTransitionsInTx(client, projectId, items, operation.statusId);
    }

    if (operation.kind === 'type') {
      const toChange = items.filter((item) => item.type !== operation.type);
      if (toChange.length === 0) return { updated: 0 };
      const statusIds = [...new Set(toChange.map((item) => item.statusId))];
      const { rows: compatRows } = await client.query<{ id: Id }>(
        `select id from statuses where project_id=$1 and id=any($2::uuid[]) and enabled and $3=any(applicable_types)`,
        [projectId, statusIds, operation.type],
      );
      const compatSet = new Set(compatRows.map((r) => r.id));
      const needsRemap = toChange.filter((item) => !compatSet.has(item.statusId));
      if (needsRemap.length > 0) {
        if (!operation.statusId) {
          throw new DomainError('invalid', '部分所选工作项的当前状态不适用于目标类型，请指定目标状态');
        }
        const validTarget = await client.query(
          `select 1 from statuses where project_id=$1 and id=$2 and enabled and $3=any(applicable_types)`,
          [projectId, operation.statusId, operation.type],
        );
        if (!validTarget.rowCount) throw new DomainError('invalid', '请选择适用于目标类型的启用状态');
      }
      const remapIds = needsRemap.map((item) => item.id);
      const changeIds = toChange.map((item) => item.id);
      await client.query(
        `update work_items
         set type=$3,
             status_id=case when id=any($4::uuid[]) then $5::uuid else status_id end,
             version=version+1
         where project_id=$1 and id=any($2::uuid[])`,
        [projectId, changeIds, operation.type, remapIds, operation.statusId ?? null],
      );
      const afterById = await loadAfterMap(client, projectId, changeIds);
      const changeId = randomUUID();
      const time = new Date();
      for (const item of toChange) {
        const after = afterById.get(item.id);
        if (!after) throw new DomainError('not_found');
        const kinds: EventKind[] = after.statusId !== item.statusId ? ['type', 'status'] : ['type'];
        await appendEvents(client, actor, item, after, kinds, changeId, time);
      }
      return { updated: toChange.length };
    }

    if (operation.kind === 'startDate') {
      const invalid = items.find(
        (item) => operation.startDate !== null && item.dueDate !== null && operation.startDate > item.dueDate,
      );
      if (invalid) {
        throw new DomainError('invalid', `计划开始日期不能晚于 #${invalid.number} 的截止日期（${invalid.dueDate}）`);
      }
    }

    if (operation.kind === 'dueDate') {
      const invalid = items.find(
        (item) => operation.dueDate !== null && item.startDate !== null && item.startDate > operation.dueDate,
      );
      if (invalid) {
        throw new DomainError('invalid', `截止日期不能早于 #${invalid.number} 的计划开始日期（${invalid.startDate}）`);
      }
    }

    if (operation.kind === 'estimateDays') {
      const { rows: parentRows } = await client.query<{ parentId: Id }>(
        `select distinct parent_id as "parentId"
         from work_items
         where project_id=$1 and parent_id=any($2::uuid[]) and archived_at is null`,
        [projectId, ids],
      );
      if (parentRows.length > 0) {
        throw new DomainError(
          'conflict',
          '所选包含存在未归档子任务的父工作项，其预估人天由子任务自动汇总，不可直接修改',
        );
      }
    }

    if (operation.kind === 'customField') {
      let updated = 0;
      for (const item of items) {
        const changed = await applyCustomFieldPatchInTx(client, projectId, item.id, {
          [operation.fieldId]: operation.value,
        });
        if (changed) {
          await client.query('update work_items set version=version+1 where project_id=$1 and id=$2', [
            projectId,
            item.id,
          ]);
          updated += 1;
        }
      }
      return { updated };
    }

    const changed = items.filter((item) => {
      switch (operation.kind) {
        case 'status':
          return item.statusId !== operation.statusId;
        case 'assignee':
          return item.assigneeId !== operation.assigneeId;
        case 'priority':
          return item.priority !== operation.priority;
        case 'startDate':
          return item.startDate !== operation.startDate;
        case 'dueDate':
          return item.dueDate !== operation.dueDate;
        case 'estimateDays':
          return item.estimateDays !== operation.estimateDays;
        case 'archive':
          return true;
      }
    });
    if (changed.length === 0) return { updated: 0 };

    const changedIds = changed.map((item) => item.id);
    switch (operation.kind) {
      case 'status':
        await client.query(
          'update work_items set status_id=$3,version=version+1 where project_id=$1 and id=any($2::uuid[])',
          [projectId, changedIds, operation.statusId],
        );
        break;
      case 'assignee':
        await client.query(
          'update work_items set assignee_id=$3,version=version+1 where project_id=$1 and id=any($2::uuid[])',
          [projectId, changedIds, operation.assigneeId],
        );
        break;
      case 'priority':
        await client.query(
          'update work_items set priority=$3,version=version+1 where project_id=$1 and id=any($2::uuid[])',
          [projectId, changedIds, operation.priority],
        );
        break;
      case 'startDate':
        await client.query(
          'update work_items set start_date=$3,version=version+1 where project_id=$1 and id=any($2::uuid[])',
          [projectId, changedIds, operation.startDate],
        );
        break;
      case 'dueDate':
        await client.query(
          'update work_items set due_date=$3,version=version+1 where project_id=$1 and id=any($2::uuid[])',
          [projectId, changedIds, operation.dueDate],
        );
        break;
      case 'estimateDays':
        await client.query(
          'update work_items set estimate_days=$3,version=version+1 where project_id=$1 and id=any($2::uuid[])',
          [projectId, changedIds, operation.estimateDays],
        );
        break;
      case 'archive':
        await client.query(
          'update work_items set archived_at=clock_timestamp(),version=version+1 where project_id=$1 and id=any($2::uuid[])',
          [projectId, changedIds],
        );
        break;
    }

    const eventKind: EventKind | null =
      operation.kind === 'status'
        ? 'status'
        : operation.kind === 'assignee'
          ? 'assignee'
          : operation.kind === 'archive'
            ? 'archived'
            : null;
    if (eventKind) {
      const afterById = await loadAfterMap(client, projectId, changedIds);
      const changeId = randomUUID();
      const time = new Date();
      for (const item of changed) {
        const after = afterById.get(item.id);
        if (!after) throw new DomainError('not_found');
        await appendEvents(client, actor, item, after, [eventKind], changeId, time);
      }
    }
    return { updated: changed.length };
  });
}

export async function bulkReparentItems(
  actor: Actor,
  projectId: Id,
  raw: { ids: Id[]; versions?: Record<Id, number>; parentId: Id | null; syncScopeWithParent?: boolean },
): Promise<{ updated: number; moved: number }> {
  const { ids, versions, parentId, syncScopeWithParent = false } = parse(bulkReparentSchema, raw);
  return withProjectWriteTx(actor, projectId, 'write', async (client) => {
    let targetScope: Scope | null = null;
    if (parentId !== null) {
      if (ids.includes(parentId)) {
        throw new DomainError('conflict', '不能将工作项迁移到自身名下');
      }
      const {
        rows: [parent],
      } = await client.query<{ id: Id; parentId: Id | null; archivedAt: Date | null; iterationId: Id | null }>(
        `select id, parent_id as "parentId", archived_at as "archivedAt", iteration_id as "iterationId"
         from work_items where project_id=$1 and id=$2 for update`,
        [projectId, parentId],
      );
      if (!parent) throw new DomainError('not_found');
      if (parent.parentId !== null) {
        throw new DomainError('conflict', '仅支持两层层级，不能将子工作项设为父工作项');
      }
      if (parent.archivedAt !== null) {
        throw new DomainError('conflict', '不能关联已归档的父工作项');
      }
      const existingChildren = await client.query(
        'select 1 from work_items where project_id=$1 and parent_id=any($2::uuid[]) limit 1',
        [projectId, ids],
      );
      if (existingChildren.rowCount) {
        throw new DomainError('conflict', '所选包含已有子工作项（含已归档）的父工作项，无法迁移为子任务');
      }
      if (syncScopeWithParent) {
        targetScope = parent.iterationId ? { kind: 'iteration', iterationId: parent.iterationId } : { kind: 'backlog' };
        await requireScope(projectId, targetScope, { sql: client, writable: true });
      }
    }

    const items = await lockActiveItems(client, projectId, ids, versions);
    const changed = items.filter(
      (item) => item.parentId !== parentId || (targetScope !== null && !sameScope(item.scope, targetScope)),
    );
    if (changed.length === 0) return { updated: 0, moved: 0 };

    const changedIds = changed.map((item) => item.id);
    if (targetScope !== null) {
      await client.query(
        'update work_items set parent_id=$3,iteration_id=$4,version=version+1 where project_id=$1 and id=any($2::uuid[])',
        [projectId, changedIds, parentId, scopeId(targetScope)],
      );
    } else {
      await client.query(
        'update work_items set parent_id=$3,version=version+1 where project_id=$1 and id=any($2::uuid[])',
        [projectId, changedIds, parentId],
      );
    }

    const movedItems = targetScope !== null ? changed.filter((item) => !sameScope(item.scope, targetScope)) : [];
    if (movedItems.length > 0 && targetScope !== null) {
      const changeId = randomUUID();
      const time = new Date();
      for (const item of movedItems) {
        await appendEvents(client, actor, item, { ...item, parentId, scope: targetScope }, ['moved'], changeId, time);
      }
    }
    return { updated: changed.length, moved: movedItems.length };
  });
}
