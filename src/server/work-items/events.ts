import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { type Actor, type Id, DomainError, idSchema, parse } from '@/shared/contracts';
import { db } from '../db';
import { requireProject } from '../projects/access';
import type { WorkItem } from './types';

export type EventKind = 'created' | 'status' | 'assignee' | 'type' | 'moved' | 'archived' | 'restored';
export type ItemSnapshot = Pick<
  WorkItem,
  'scope' | 'assigneeId' | 'type' | 'statusId' | 'statusCategory' | 'archivedAt'
>;
export type ItemEvent = {
  id: Id;
  projectId: Id;
  itemId: Id;
  actorId: Id;
  changeId: Id;
  kind: EventKind;
  occurredAt: string;
  before: ItemSnapshot | null;
  after: ItemSnapshot;
};
export const eventSelect = `e.id,e.project_id as "projectId",e.item_id as "itemId",e.actor_id as "actorId",e.change_id as "changeId",
 e.kind,e.occurred_at as "occurredAt",e.before_snapshot as "before",e.after_snapshot as "after"`;
export type EventRow = Omit<ItemEvent, 'occurredAt'> & { occurredAt: Date };
export const toEvent = (row: EventRow): ItemEvent => ({ ...row, occurredAt: row.occurredAt.toISOString() });

function snapshot({ scope, assigneeId, type, statusId, statusCategory, archivedAt }: WorkItem): ItemSnapshot {
  return { scope, assigneeId, type, statusId, statusCategory, archivedAt };
}

export async function appendEvents(
  client: PoolClient,
  actor: Actor,
  before: WorkItem | null,
  after: WorkItem,
  kinds: EventKind[],
  changeId = randomUUID(),
  occurredAt = new Date(),
) {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  for (const kind of kinds)
    await client.query(
      `insert into work_item_events(id,project_id,item_id,actor_id,change_id,kind,occurred_at,before_snapshot,after_snapshot)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        randomUUID(),
        after.projectId,
        after.id,
        actor.userId,
        changeId,
        kind,
        occurredAt,
        before && snapshot(before),
        snapshot(after),
      ],
    );
}

export async function listItemEvents(actor: Actor, projectId: Id, id: Id): Promise<ItemEvent[]> {
  await requireProject(actor, projectId, 'read');
  return (
    await db.query<EventRow>(
      `select ${eventSelect} from work_item_events e where e.project_id=$1 and e.item_id=$2
    order by e.occurred_at desc,e.id desc`,
      [projectId, parse(idSchema, id)],
    )
  ).rows.map(toEvent);
}
