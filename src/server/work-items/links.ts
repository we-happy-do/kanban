import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  DomainError,
  idSchema,
  parse,
  postgresText,
  type Actor,
  type Id,
  type ItemType,
  type Page,
  type Scope,
  type StatusCategory,
  type StatusColor,
} from '@/shared/contracts';
import {
  LINK_MAX_PER_ITEM,
  createWorkItemLinkSchema,
  deleteWorkItemLinkSchema,
  normalizeLinkEdge,
  resolveLinkDirection,
  workItemLinkDirectionSchema,
  type CreateWorkItemLinkInput,
  type LinkCandidate,
  type WorkItemLinkDirection,
  type WorkItemLinkItem,
  type WorkItemLinkType,
} from '@/shared/work-item-links';
import { digestScope, makeCursor, parseCursor } from '../cursor';
import { db } from '../db';
import { requireProject, withProjectWriteTx } from '../projects/access';

type Queryer = Pick<typeof db, 'query'>;

const activeBlockerSubqueryBody = `from work_item_links l
  join work_items bw on bw.project_id = l.project_id and bw.id = l.source_id
  join statuses bs on bs.project_id = bw.project_id and bs.id = bw.status_id
  where l.project_id = w.project_id
    and l.target_id = w.id
    and l.link_type = 'blocks'
    and bw.archived_at is null
    and bs.category <> 'completed'`;

/**
 * Scalar subquery selecting `"blockedByCount"` for queries aliasing `work_items w` and `statuses s`.
 */
export const blockedByCountSelectSql = `case
  when w.archived_at is not null or s.category = 'completed' then 0
  else (select count(*)::int ${activeBlockerSubqueryBody})
end as "blockedByCount"`;

/**
 * Boolean SQL filter clause matching unarchived, uncompleted items with at least one active uncompleted blocker.
 */
export const blockedQuickFilterSql = `(w.archived_at is null and s.category <> 'completed' and exists (select 1 ${activeBlockerSubqueryBody}))`;

const toScope = (iterationId: Id | null): Scope =>
  iterationId ? { kind: 'iteration', iterationId } : { kind: 'backlog' };

const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');

type LinkRow = {
  id: Id;
  linkType: WorkItemLinkType;
  sourceId: Id;
  targetId: Id;
  createdAt: Date;
  targetItemId: Id;
  targetNumber: number;
  targetShortNumber: string;
  targetTitle: string;
  targetType: ItemType;
  targetStatusId: Id;
  targetStatusName: string;
  targetStatusCategory: StatusCategory;
  targetStatusColor: StatusColor | null;
  targetIterationId: Id | null;
  targetIterationName: string | null;
  targetArchivedAt: Date | null;
};

async function requireItemExists(sql: Queryer, projectId: Id, itemId: Id): Promise<void> {
  if (!idSchema.safeParse(itemId).success) throw new DomainError('not_found');
  const { rowCount } = await sql.query('select 1 from work_items where project_id = $1 and id = $2', [
    projectId,
    itemId,
  ]);
  if (!rowCount) throw new DomainError('not_found');
}

async function queryLinksForItem(sql: Queryer, projectId: Id, itemId: Id, linkId?: Id): Promise<WorkItemLinkItem[]> {
  const params: unknown[] = [projectId, itemId];
  const linkFilter = linkId ? `and l.id = $${params.push(linkId)}` : '';
  const { rows } = await sql.query<LinkRow>(
    `select l.id,
            l.link_type as "linkType",
            l.source_id as "sourceId",
            l.target_id as "targetId",
            l.created_at as "createdAt",
            w.id as "targetItemId",
            w.number as "targetNumber",
            (p.code || '-' || w.number::text) as "targetShortNumber",
            w.title as "targetTitle",
            w.type as "targetType",
            w.status_id as "targetStatusId",
            s.name as "targetStatusName",
            s.category as "targetStatusCategory",
            s.color as "targetStatusColor",
            w.iteration_id as "targetIterationId",
            i.name as "targetIterationName",
            w.archived_at as "targetArchivedAt"
     from work_item_links l
     join projects p on p.id = l.project_id
     join work_items w on w.project_id = l.project_id
       and w.id = case when l.source_id = $2 then l.target_id else l.source_id end
     join statuses s on s.project_id = w.project_id and s.id = w.status_id
     left join iterations i on i.project_id = w.project_id and i.id = w.iteration_id
     where l.project_id = $1
       and (l.source_id = $2 or l.target_id = $2)
       ${linkFilter}
     order by
       case
         when l.link_type = 'blocks' and l.target_id = $2 then 1
         when l.link_type = 'blocks' and l.source_id = $2 then 2
         else 3
       end asc,
       w.number asc,
       l.id asc`,
    params,
  );

  return rows.map((row) => ({
    id: row.id,
    linkType: row.linkType,
    direction: resolveLinkDirection(itemId, row.sourceId, row.targetId, row.linkType),
    target: {
      id: row.targetItemId,
      number: row.targetNumber,
      shortNumber: row.targetShortNumber,
      title: row.targetTitle,
      type: row.targetType,
      statusId: row.targetStatusId,
      statusName: row.targetStatusName,
      statusCategory: row.targetStatusCategory,
      statusColor: row.targetStatusColor,
      scope: toScope(row.targetIterationId),
      iterationName: row.targetIterationName,
      archivedAt: row.targetArchivedAt?.toISOString() ?? null,
    },
    createdAt: row.createdAt.toISOString(),
  }));
}

/**
 * Lists all work item links for `itemId` (including links on or pointing to archived items)
 * ordered by direction (`blocked_by`, `blocks`, `relates_to`), `target.number`, `id`.
 */
export async function listItemLinks(actor: Actor, projectId: Id, itemId: Id): Promise<WorkItemLinkItem[]> {
  await requireProject(actor, projectId, 'read');
  await requireItemExists(db, projectId, itemId);
  return queryLinksForItem(db, projectId, itemId);
}

/**
 * Batch loads active uncompleted blocker counts for the given item IDs in a project.
 */
export async function loadBlockedByCounts(
  actor: Actor,
  projectId: Id,
  itemIds: readonly Id[],
): Promise<Map<Id, number>> {
  await requireProject(actor, projectId, 'read');
  const uniqueIds = [...new Set(itemIds)];
  if (uniqueIds.length === 0) return new Map();
  const validIds = parse(z.array(idSchema), uniqueIds);

  const { rows } = await db.query<{ id: Id; blockedByCount: number }>(
    `select w.id, ${blockedByCountSelectSql}
     from work_items w
     join statuses s on s.project_id = w.project_id and s.id = w.status_id
     where w.project_id = $1 and w.id = any($2::uuid[])`,
    [projectId, validIds],
  );

  return new Map(rows.map((row) => [row.id, row.blockedByCount]));
}

/**
 * Lists all `blocks` edges whose both endpoints are in `itemIds`.
 */
export async function listBlocksEdgesAmongItems(
  actor: Actor,
  projectId: Id,
  itemIds: readonly Id[],
): Promise<Array<{ id: Id; sourceId: Id; targetId: Id }>> {
  await requireProject(actor, projectId, 'read');
  const uniqueIds = [...new Set(itemIds)];
  if (uniqueIds.length === 0) return [];
  const validIds = parse(z.array(idSchema), uniqueIds);
  if (validIds.length < 2) return [];

  const { rows } = await db.query<{ id: Id; sourceId: Id; targetId: Id }>(
    `select id, source_id as "sourceId", target_id as "targetId"
     from work_item_links
     where project_id = $1
       and link_type = 'blocks'
       and source_id = any($2::uuid[])
       and target_id = any($2::uuid[])
     order by source_id asc, target_id asc, id asc`,
    [projectId, validIds],
  );
  return rows;
}

const linkCandidatesQuerySchema = z.object({
  itemId: idSchema,
  direction: workItemLinkDirectionSchema,
  search: postgresText.max(200).optional(),
  cursor: z.string().optional(),
});

const candidateCursorSchema = z.object({
  number: z.number().int().min(1),
  id: idSchema,
});

const CANDIDATE_PAGE_SIZE = 20;

/**
 * Lists cursor-paginated unarchived candidate items for linking with `itemId` in `direction`.
 */
export async function listLinkCandidates(
  actor: Actor,
  projectId: Id,
  raw: { itemId: Id; direction: WorkItemLinkDirection; search?: string; cursor?: string },
): Promise<Page<LinkCandidate>> {
  await requireProject(actor, projectId, 'read');
  const input = parse(linkCandidatesQuerySchema, raw);
  await requireItemExists(db, projectId, input.itemId);

  const search = input.search?.trim() ?? '';
  const context = digestScope('link-candidates', projectId, input.itemId, input.direction, search);
  const cursor = parseCursor(input.cursor, context, candidateCursorSchema);
  const pattern = search ? `%${escapeLike(search)}%` : null;
  const canonicalType: WorkItemLinkType = input.direction === 'blocked_by' ? 'blocks' : input.direction;

  const { rows } = await db.query<Omit<LinkCandidate, 'scope'> & { iterationId: Id | null }>(
    `select w.id,
            w.number,
            (p.code || '-' || w.number::text) as "shortNumber",
            w.title,
            w.type,
            w.status_id as "statusId",
            s.name as "statusName",
            s.category as "statusCategory",
            s.color as "statusColor",
            w.iteration_id as "iterationId",
            i.name as "iterationName"
     from work_items w
     join projects p on p.id = w.project_id
     join statuses s on s.project_id = w.project_id and s.id = w.status_id
     left join iterations i on i.project_id = w.project_id and i.id = w.iteration_id
     where w.project_id = $1
       and w.archived_at is null
       and w.id <> $2::uuid
       and not exists (
         select 1 from work_item_links l
         where l.project_id = $1
           and l.link_type = $3
           and l.source_id = $2::uuid
           and l.target_id = w.id
       )
       and not exists (
         select 1 from work_item_links l
         where l.project_id = $1
           and l.link_type = $3
           and l.source_id = w.id
           and l.target_id = $2::uuid
       )
       and ($4::text is null or w.title ilike $4 escape '\\' or (p.code || '-' || w.number::text) ilike $4 escape '\\')
       and ($5::int is null or (w.number, w.id) > ($5::int, $6::uuid))
     order by w.number asc, w.id asc
     limit $7`,
    [
      projectId,
      input.itemId,
      canonicalType,
      pattern,
      cursor?.number ?? null,
      cursor?.id ?? null,
      CANDIDATE_PAGE_SIZE + 1,
    ],
  );

  const hasMore = rows.length > CANDIDATE_PAGE_SIZE;
  const slice = hasMore ? rows.slice(0, CANDIDATE_PAGE_SIZE) : rows;
  const last = slice.at(-1);
  return {
    items: slice.map(({ iterationId, ...row }) => ({
      ...row,
      scope: toScope(iterationId),
    })),
    nextCursor: hasMore && last ? makeCursor(context, { number: last.number, id: last.id }) : null,
  };
}

async function assertNoBlocksCycle(client: PoolClient, projectId: Id, sourceId: Id, targetId: Id): Promise<void> {
  // UNION deduplicates visited nodes across diamond DAG paths in O(V + E) while traversing all project blocks edges (including archived items).
  const { rowCount } = await client.query(
    `with recursive reachable(node_id) as (
       select $2::uuid
       union
       select l.target_id
       from reachable r
       join work_item_links l
         on l.project_id = $1
        and l.link_type = 'blocks'
        and l.source_id = r.node_id
     )
     select 1 from reachable where node_id = $3::uuid limit 1`,
    [projectId, targetId, sourceId],
  );
  if (rowCount) {
    throw new DomainError('conflict', '创建该前置依赖会形成循环依赖，请检查链路');
  }
}

/**
 * Creates a link between two active work items in the same project, enforcing limits, duplicates, and DAG acyclicity.
 */
export async function createWorkItemLink(
  actor: Actor,
  projectId: Id,
  raw: CreateWorkItemLinkInput,
): Promise<WorkItemLinkItem> {
  const input = parse(createWorkItemLinkSchema, raw);
  return withProjectWriteTx(actor, projectId, 'write', async (client) => {
    if (actor.kind !== 'user') throw new DomainError('forbidden');
    if (input.itemId.toLowerCase() === input.targetItemId.toLowerCase()) {
      throw new DomainError('invalid', '工作项不能关联自身');
    }

    const { rows: lockedItems } = await client.query<{ id: Id; archivedAt: Date | null }>(
      `select id, archived_at as "archivedAt"
       from work_items
       where project_id = $1 and id = any($2::uuid[])
       order by id asc
       for update`,
      [projectId, [input.itemId, input.targetItemId]],
    );
    if (lockedItems.length !== 2) {
      throw new DomainError('not_found');
    }
    if (lockedItems.some((row) => row.archivedAt !== null)) {
      throw new DomainError('conflict', '已归档工作项不能新增关联');
    }

    const {
      rows: [counts],
    } = await client.query<{ itemCount: number; targetCount: number }>(
      `select
         ((select count(*)::int from work_item_links where project_id = $1 and source_id = $2) +
          (select count(*)::int from work_item_links where project_id = $1 and target_id = $2)) as "itemCount",
         ((select count(*)::int from work_item_links where project_id = $1 and source_id = $3) +
          (select count(*)::int from work_item_links where project_id = $1 and target_id = $3)) as "targetCount"`,
      [projectId, input.itemId, input.targetItemId],
    );
    if (counts.itemCount >= LINK_MAX_PER_ITEM || counts.targetCount >= LINK_MAX_PER_ITEM) {
      throw new DomainError('conflict', `单个工作项最多建立 ${LINK_MAX_PER_ITEM} 条关联`);
    }

    const edge = normalizeLinkEdge(input.itemId, input.targetItemId, input.direction);
    const {
      rows: [existing],
    } = await client.query<{ sourceId: Id }>(
      `select source_id as "sourceId"
       from work_item_links
       where project_id = $1
         and link_type = $2
         and ((source_id = $3 and target_id = $4) or (source_id = $4 and target_id = $3))
       limit 1`,
      [projectId, edge.linkType, edge.sourceId, edge.targetId],
    );
    if (existing) {
      if (edge.linkType === 'blocks' && existing.sourceId.toLowerCase() === edge.targetId.toLowerCase()) {
        throw new DomainError('conflict', '两项之间已存在反向前置依赖，不能形成循环');
      }
      throw new DomainError('conflict', '已存在相同关联');
    }

    if (edge.linkType === 'blocks') {
      await assertNoBlocksCycle(client, projectId, edge.sourceId, edge.targetId);
    }

    const linkId = randomUUID();
    await client.query(
      `insert into work_item_links (id, project_id, source_id, target_id, link_type, created_by)
       values ($1, $2, $3, $4, $5, $6)`,
      [linkId, projectId, edge.sourceId, edge.targetId, edge.linkType, actor.userId],
    );

    const [created] = await queryLinksForItem(client, projectId, input.itemId, linkId);
    if (!created) throw new DomainError('not_found');
    return created;
  });
}

/**
 * Deletes an existing link from an active acting item `itemId` (allowing cleanup of archived targets).
 */
export async function deleteWorkItemLink(actor: Actor, projectId: Id, raw: { itemId: Id; linkId: Id }): Promise<void> {
  const input = parse(deleteWorkItemLinkSchema, raw);
  return withProjectWriteTx(actor, projectId, 'write', async (client) => {
    const {
      rows: [actingItem],
    } = await client.query<{ archivedAt: Date | null }>(
      'select archived_at as "archivedAt" from work_items where project_id = $1 and id = $2 for update',
      [projectId, input.itemId],
    );
    if (!actingItem) throw new DomainError('not_found');
    if (actingItem.archivedAt !== null) {
      throw new DomainError('conflict', '已归档工作项不能移除关联');
    }

    const deleted = await client.query(
      `delete from work_item_links
       where project_id = $1
         and id = $2
         and (source_id = $3 or target_id = $3)`,
      [projectId, input.linkId, input.itemId],
    );
    if (!deleted.rowCount) {
      throw new DomainError('not_found');
    }
  });
}
