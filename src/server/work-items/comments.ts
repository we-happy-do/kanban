import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { DomainError, idSchema, parse, postgresText, type Actor, type Id, type Page } from '@/shared/contracts';
import { digestScope, makeCursor, parseCursor } from '../cursor';
import { db, transaction } from '../db';
import { listProjectMembers, lockProject, requireProject } from '../projects/access';
import { listItemEvents, type ItemEvent, type ItemSnapshot } from './events';
import type { ItemProgress } from './hierarchy';
import { listIterations, listStatuses } from './settings';

export type WorkItemComment = {
  id: Id;
  projectId: Id;
  itemId: Id;
  author: { id: Id; displayName: string };
  body: string;
  mentionedUserIds: Id[];
  createdAt: string;
  updatedAt: string;
};

export type WorkItemChecklistItem = {
  id: Id;
  projectId: Id;
  itemId: Id;
  title: string;
  completed: boolean;
  position: number;
  createdAt: string;
};

export type RichItemEvent = ItemEvent & {
  actorName: string;
  beforeStatusName: string | null;
  afterStatusName: string;
  beforeAssigneeName: string | null;
  afterAssigneeName: string | null;
  beforeIterationName: string | null;
  afterIterationName: string | null;
};

type CommentInput = { body: string; mentionedUserIds?: Id[] };
type ChecklistPatch = { title?: string; completed?: boolean };
type CommentRow = Omit<WorkItemComment, 'createdAt' | 'updatedAt'> & { createdAt: Date; updatedAt: Date };
type ChecklistRow = Omit<WorkItemChecklistItem, 'createdAt'> & { createdAt: Date };

const commentSchema = z.object({
  body: postgresText.max(10000).refine((body) => body.trim().length > 0),
  mentionedUserIds: z.array(idSchema).default([]),
});
const checklistTitle = postgresText.trim().min(1).max(240);
const checklistPatch = z.object({ title: checklistTitle.optional(), completed: z.boolean().optional() });
const checklistDirection = z.enum(['up', 'down']);
const commentAnchor = z.object({
  createdAt: z.iso.datetime({ precision: 3 }).refine((date) => !date.startsWith('0000-')),
  id: idSchema,
});
const commentPageSize = 50;
const commentColumns = `c.id,c.project_id as "projectId",c.item_id as "itemId",
  json_build_object('id',a.id,'displayName',a.display_name) as author,c.body,c.mentioned_user_ids as "mentionedUserIds",
  c.created_at as "createdAt",c.updated_at as "updatedAt"`;
const checklistColumns = `id,project_id as "projectId",item_id as "itemId",title,completed,position,created_at as "createdAt"`;

const toComment = (row: CommentRow): WorkItemComment => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});
const toChecklist = (row: ChecklistRow): WorkItemChecklistItem => ({ ...row, createdAt: row.createdAt.toISOString() });

async function requireItem(sql: Pick<typeof db, 'query'>, projectId: Id, itemId: Id, writable = false) {
  if (!idSchema.safeParse(itemId).success) throw new DomainError('not_found');
  const {
    rows: [item],
  } = await sql.query<{ archived_at: Date | null }>(
    'select archived_at from work_items where project_id=$1 and id=$2',
    [projectId, itemId],
  );
  if (!item) throw new DomainError('not_found');
  if (writable && item.archived_at) throw new DomainError('conflict');
}

async function writeForItem<T>(actor: Actor, projectId: Id, itemId: Id, write: (client: PoolClient) => Promise<T>) {
  return transaction(async (client) => {
    await lockProject(client, actor, projectId, 'write');
    await requireItem(client, projectId, itemId, true);
    return write(client);
  });
}

async function activeMentions(client: PoolClient, projectId: Id, userIds: Id[]): Promise<Id[]> {
  if (!userIds.length) return [];
  const { rows } = await client.query<{ id: Id }>(
    `select m.user_id as id from project_members m join accounts a on a.id=m.user_id
    where m.project_id=$1 and m.user_id=any($2::uuid[]) and m.exited_at is null and a.disabled_at is null
    order by array_position($2::uuid[],m.user_id)`,
    [projectId, userIds],
  );
  return rows.map(({ id }) => id);
}

async function requireCommentEditor(client: PoolClient, actor: Actor, projectId: Id, itemId: Id, commentId: Id) {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  const {
    rows: [comment],
  } = await client.query<{ author_id: Id }>(
    'select author_id from work_item_comments where project_id=$1 and item_id=$2 and id=$3 and deleted_at is null',
    [projectId, itemId, parse(idSchema, commentId)],
  );
  if (!comment) throw new DomainError('not_found');
  if (comment.author_id !== actor.userId) await requireProject(actor, projectId, 'admin', client);
}

export async function listItemComments(
  actor: Actor,
  projectId: Id,
  itemId: Id,
  input: { cursor?: string; limit?: number } = {},
): Promise<Page<WorkItemComment>> {
  await requireProject(actor, projectId, 'read');
  if (actor.kind === 'token' && !actor.allowComments) throw new DomainError('forbidden');
  await requireItem(db, projectId, itemId);
  const limit = parse(z.int().min(1).max(commentPageSize), input.limit ?? commentPageSize);
  const context = digestScope('comments', projectId, itemId);
  const anchor = parseCursor(input.cursor, context, commentAnchor);
  const params: unknown[] = [projectId, itemId, limit + 1];
  if (anchor) params.push(anchor.createdAt, anchor.id);
  const { rows } = await db.query<CommentRow>(
    `select ${commentColumns} from work_item_comments c join accounts a on a.id=c.author_id
    where c.project_id=$1 and c.item_id=$2 and c.deleted_at is null
    ${anchor ? 'and (c.created_at,c.id)>($4::timestamptz,$5::uuid)' : ''}
    order by c.created_at,c.id limit $3`,
    params,
  );
  const items = rows.slice(0, limit).map(toComment);
  const last = items.at(-1);
  return {
    items,
    nextCursor: last && rows.length > limit ? makeCursor(context, { createdAt: last.createdAt, id: last.id }) : null,
  };
}

export async function createComment(
  actor: Actor,
  projectId: Id,
  itemId: Id,
  raw: CommentInput,
): Promise<WorkItemComment> {
  const { body, mentionedUserIds } = parse(commentSchema, raw);
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  return writeForItem(actor, projectId, itemId, async (client) => {
    const mentions = await activeMentions(client, projectId, mentionedUserIds);
    const {
      rows: [comment],
    } = await client.query<CommentRow>(
      `with c as (
        insert into work_item_comments(id,project_id,item_id,author_id,body,mentioned_user_ids,created_at,updated_at)
        values ($1,$2,$3,$4,$5,$6,statement_timestamp(),statement_timestamp()) returning *
      )
      select ${commentColumns} from c join accounts a on a.id=c.author_id`,
      [randomUUID(), projectId, itemId, actor.userId, body, mentions],
    );
    return toComment(comment);
  });
}

export async function updateComment(
  actor: Actor,
  projectId: Id,
  itemId: Id,
  commentId: Id,
  raw: CommentInput,
): Promise<WorkItemComment> {
  const { body, mentionedUserIds } = parse(commentSchema, raw);
  return writeForItem(actor, projectId, itemId, async (client) => {
    await requireCommentEditor(client, actor, projectId, itemId, commentId);
    const mentions = await activeMentions(client, projectId, mentionedUserIds);
    const {
      rows: [comment],
    } = await client.query<CommentRow>(
      `with c as (
        update work_item_comments set body=$4,mentioned_user_ids=$5,
          updated_at=greatest(clock_timestamp(),updated_at+interval '1 millisecond')
        where project_id=$1 and item_id=$2 and id=$3 returning *
      )
      select ${commentColumns} from c join accounts a on a.id=c.author_id`,
      [projectId, itemId, commentId, body, mentions],
    );
    return toComment(comment);
  });
}

export async function deleteComment(actor: Actor, projectId: Id, itemId: Id, commentId: Id): Promise<void> {
  return writeForItem(actor, projectId, itemId, async (client) => {
    await requireCommentEditor(client, actor, projectId, itemId, commentId);
    await client.query(
      'update work_item_comments set deleted_at=clock_timestamp() where project_id=$1 and item_id=$2 and id=$3',
      [projectId, itemId, commentId],
    );
  });
}

export async function listItemChecklists(actor: Actor, projectId: Id, itemId: Id): Promise<WorkItemChecklistItem[]> {
  await requireProject(actor, projectId, 'read');
  await requireItem(db, projectId, itemId);
  const { rows } = await db.query<ChecklistRow>(
    `select ${checklistColumns} from work_item_checklists where project_id=$1 and item_id=$2 order by position,id`,
    [projectId, itemId],
  );
  return rows.map(toChecklist);
}

export async function loadChecklistProgress(
  actor: Actor,
  projectId: Id,
  itemIds: readonly Id[],
): Promise<Map<Id, ItemProgress>> {
  await requireProject(actor, projectId, 'read');
  const uniqueIds = [...new Set(itemIds)];
  if (uniqueIds.length === 0) return new Map();
  const validIds = parse(z.array(idSchema), uniqueIds);

  const { rows } = await db.query<{ itemId: Id; completed: number; total: number }>(
    `select item_id as "itemId",
            count(*) filter (where completed)::int as completed,
            count(*)::int as total
     from work_item_checklists
     where project_id=$1 and item_id=any($2::uuid[])
     group by item_id`,
    [projectId, validIds],
  );

  const map = new Map<Id, ItemProgress>();
  for (const row of rows) {
    map.set(row.itemId, { completed: row.completed, total: row.total });
  }
  return map;
}

export async function addChecklistItem(
  actor: Actor,
  projectId: Id,
  itemId: Id,
  raw: { title: string },
): Promise<WorkItemChecklistItem> {
  const title = parse(checklistTitle, raw.title);
  return writeForItem(actor, projectId, itemId, async (client) => {
    const {
      rows: [checklist],
    } = await client.query<ChecklistRow>(
      `insert into work_item_checklists(project_id,item_id,id,title,position)
      select $1,$2,$3,$4,coalesce(max(position),0)+1 from work_item_checklists where project_id=$1 and item_id=$2
      returning ${checklistColumns}`,
      [projectId, itemId, randomUUID(), title],
    );
    return toChecklist(checklist);
  });
}

export async function updateChecklistItem(
  actor: Actor,
  projectId: Id,
  itemId: Id,
  checklistId: Id,
  raw: ChecklistPatch,
): Promise<WorkItemChecklistItem> {
  const { title, completed } = parse(checklistPatch, raw);
  return writeForItem(actor, projectId, itemId, async (client) => {
    const {
      rows: [checklist],
    } = await client.query<ChecklistRow>(
      `update work_item_checklists set title=coalesce($4,title),completed=coalesce($5,completed)
      where project_id=$1 and item_id=$2 and id=$3 returning ${checklistColumns}`,
      [projectId, itemId, parse(idSchema, checklistId), title ?? null, completed ?? null],
    );
    if (!checklist) throw new DomainError('not_found');
    return toChecklist(checklist);
  });
}

export async function reorderChecklistItem(
  actor: Actor,
  projectId: Id,
  itemId: Id,
  checklistId: Id,
  direction: 'up' | 'down',
): Promise<void> {
  const offset = parse(checklistDirection, direction) === 'up' ? -1 : 1;
  return writeForItem(actor, projectId, itemId, async (client) => {
    const { rows } = await client.query<Pick<ChecklistRow, 'id' | 'position'>>(
      'select id,position from work_item_checklists where project_id=$1 and item_id=$2 order by position,id',
      [projectId, itemId],
    );
    const id = parse(idSchema, checklistId).toLowerCase();
    const index = rows.findIndex((row) => row.id === id);
    if (index < 0) throw new DomainError('not_found');
    const neighbor = rows[index + offset];
    if (neighbor)
      await client.query(
        `update work_item_checklists set position=case when id=$3 then $4::int else $5::int end
        where project_id=$1 and item_id=$2 and id in ($3,$6)`,
        [projectId, itemId, id, neighbor.position, rows[index].position, neighbor.id],
      );
  });
}

export async function reorderChecklists(
  actor: Actor,
  projectId: Id,
  itemId: Id,
  orderedIds: readonly Id[],
): Promise<WorkItemChecklistItem[]> {
  const normalizedIds = parse(z.array(idSchema), [...orderedIds]).map((id) => id.toLowerCase());
  return writeForItem(actor, projectId, itemId, async (client) => {
    const { rows: existing } = await client.query<{ id: Id }>(
      'select id from work_item_checklists where project_id=$1 and item_id=$2 order by position,id',
      [projectId, itemId],
    );
    const existingSet = new Set(existing.map((row) => row.id));
    const uniqueIds = new Set(normalizedIds);
    if (
      normalizedIds.length !== existing.length ||
      uniqueIds.size !== existing.length ||
      normalizedIds.some((id) => !existingSet.has(id))
    ) {
      throw new DomainError('invalid', '检查项排序列表必须包含当前工作项的全部检查项且不能重复');
    }
    if (normalizedIds.length > 0) {
      await client.query(
        `update work_item_checklists as c
        set position=ord.pos::int
        from unnest($3::uuid[]) with ordinality as ord(id,pos)
        where c.project_id=$1 and c.item_id=$2 and c.id=ord.id`,
        [projectId, itemId, normalizedIds],
      );
    }
    const { rows } = await client.query<ChecklistRow>(
      `select ${checklistColumns} from work_item_checklists where project_id=$1 and item_id=$2 order by position,id`,
      [projectId, itemId],
    );
    return rows.map(toChecklist);
  });
}

export async function deleteChecklistItem(actor: Actor, projectId: Id, itemId: Id, checklistId: Id): Promise<void> {
  return writeForItem(actor, projectId, itemId, async (client) => {
    const { rowCount } = await client.query(
      'delete from work_item_checklists where project_id=$1 and item_id=$2 and id=$3',
      [projectId, itemId, parse(idSchema, checklistId)],
    );
    if (!rowCount) throw new DomainError('not_found');
  });
}

export async function listRichItemEvents(actor: Actor, projectId: Id, itemId: Id): Promise<RichItemEvent[]> {
  const events = await listItemEvents(actor, projectId, itemId);
  if (!events.length) {
    await requireItem(db, projectId, itemId);
    return [];
  }
  const [statuses, members, iterations] = await Promise.all([
    listStatuses(actor, projectId),
    listProjectMembers(actor, projectId),
    listIterations(actor, projectId),
  ]);
  const statusNames = new Map(statuses.map(({ id, name }) => [id, name]));
  const memberNames = new Map(members.map(({ id, displayName }) => [id, displayName]));
  const iterationNames = new Map(iterations.map(({ id, name }) => [id, name]));
  const assigneeName = (snapshot: ItemSnapshot | null) =>
    snapshot?.assigneeId ? (memberNames.get(snapshot.assigneeId) ?? null) : null;
  const iterationName = (snapshot: ItemSnapshot | null) =>
    snapshot?.scope.kind === 'iteration' ? (iterationNames.get(snapshot.scope.iterationId) ?? null) : null;
  return events.map((event) => ({
    ...event,
    actorName: memberNames.get(event.actorId) ?? '未知成员',
    beforeStatusName: event.before ? (statusNames.get(event.before.statusId) ?? '未知状态') : null,
    afterStatusName: statusNames.get(event.after.statusId) ?? '未知状态',
    beforeAssigneeName: assigneeName(event.before),
    afterAssigneeName: assigneeName(event.after),
    beforeIterationName: iterationName(event.before),
    afterIterationName: iterationName(event.after),
  }));
}
