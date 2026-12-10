import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  DomainError,
  idSchema,
  parse,
  type Actor,
  type Id,
  type ItemType,
  type Page,
  type Scope,
  type StatusCategory,
  type StatusColor,
} from '@/shared/contracts';
import type { ItemProgress } from '@/shared/work-item-types';
import { digestScope, makeCursor, parseCursor } from '../cursor';
import { db } from '../db';
import { requireProject } from '../projects/access';

export type { ItemProgress };

export type HierarchySummary = {
  parentId: Id | null;
  parentNumber: number | null;
  parentTitle: string | null;
  parentArchived: boolean;
  childProgress: ItemProgress | null;
  hasActiveChildren: boolean;
  activeChildEstimateSum: number | null;
};

export type ParentCandidate = {
  id: Id;
  number: number;
  title: string;
  type: ItemType;
  statusName: string;
  scope: Scope;
};

export type ChildItemSummary = {
  id: Id;
  number: number;
  title: string;
  type: ItemType;
  statusId: Id;
  statusName: string;
  statusCategory: StatusCategory;
  statusColor: StatusColor | null;
  assigneeName: string | null;
  estimateDays: number | null;
  scope: Scope;
  archivedAt: string | null;
};

const toScope = (iterationId: Id | null): Scope =>
  iterationId ? { kind: 'iteration', iterationId } : { kind: 'backlog' };

const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');

/**
 * Validates that linking `childId` (or a new item when `childId` is null) under `parentId`
 * preserves the two-level hierarchy invariant. Caller must already hold the project lock.
 */
export async function assertParentLinkAllowed(
  client: PoolClient,
  projectId: Id,
  childId: Id | null,
  parentId: Id,
): Promise<void> {
  if (childId !== null && childId === parentId) {
    throw new DomainError('conflict', '工作项不能将自身设为父工作项');
  }
  const {
    rows: [parent],
  } = await client.query<{ id: Id; parentId: Id | null; archivedAt: Date | null }>(
    `select id, parent_id as "parentId", archived_at as "archivedAt"
     from work_items
     where project_id=$1 and id=$2
     for update`,
    [projectId, parentId],
  );
  if (!parent) throw new DomainError('not_found');
  if (parent.parentId !== null) {
    throw new DomainError('conflict', '仅支持两层层级，不能将子工作项设为父工作项');
  }
  if (parent.archivedAt !== null) {
    throw new DomainError('conflict', '不能关联已归档的父工作项');
  }
  if (childId !== null) {
    const existingChildren = await client.query(
      'select 1 from work_items where project_id=$1 and parent_id=$2 limit 1',
      [projectId, childId],
    );
    if (existingChildren.rowCount) {
      throw new DomainError('conflict', '已有子工作项（含已归档）的工作项不能再关联父工作项');
    }
  }
}

const candidateQuerySchema = z.object({
  excludeItemId: idSchema.optional(),
  search: z.string().max(200).optional(),
  cursor: z.string().optional(),
});

const candidateCursorSchema = z.object({
  number: z.number().int().min(1),
  id: idSchema,
});

const CANDIDATE_PAGE_SIZE = 20;

export async function listParentCandidates(
  actor: Actor,
  projectId: Id,
  raw?: { excludeItemId?: Id; search?: string; cursor?: string },
): Promise<Page<ParentCandidate>> {
  await requireProject(actor, projectId, 'read');
  const input = parse(candidateQuerySchema, raw ?? {});
  const search = input.search?.trim() ?? '';
  const context = digestScope('parent-candidates', projectId, input.excludeItemId ?? null, search);
  const cursor = parseCursor(input.cursor, context, candidateCursorSchema);
  const pattern = search ? `%${escapeLike(search)}%` : null;

  const { rows } = await db.query<{
    id: Id;
    number: number;
    title: string;
    type: ItemType;
    statusName: string;
    iterationId: Id | null;
  }>(
    `select w.id, w.number, w.title, w.type, s.name as "statusName", w.iteration_id as "iterationId"
     from work_items w
     join projects p on p.id=w.project_id
     join statuses s on s.project_id=w.project_id and s.id=w.status_id
     where w.project_id=$1
       and w.parent_id is null
       and w.archived_at is null
       and ($2::uuid is null or w.id <> $2::uuid)
       and ($3::text is null or w.title ilike $3 escape '\\' or (p.code || '-' || w.number::text) ilike $3 escape '\\')
       and ($4::int is null or (w.number, w.id) > ($4::int, $5::uuid))
     order by w.number asc, w.id asc
     limit $6`,
    [
      projectId,
      input.excludeItemId ?? null,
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

/** Loads hierarchy summaries without repeating `requireProject` (caller must already verify read access). */
export async function loadHierarchySummariesRaw(
  projectId: Id,
  itemIds: readonly Id[],
): Promise<Map<Id, HierarchySummary>> {
  const uniqueIds = [...new Set(itemIds)];
  if (uniqueIds.length === 0) return new Map();
  const validIds = parse(z.array(idSchema), uniqueIds);

  const { rows } = await db.query<{
    id: Id;
    parentId: Id | null;
    parentNumber: number | null;
    parentTitle: string | null;
    parentArchived: boolean;
    completed: number;
    total: number;
    estimateSum: string | number | null;
  }>(
    `with target as (
       select w.id, w.parent_id
       from work_items w
       where w.project_id=$1 and w.id=any($2::uuid[])
     ),
     child_stats as (
       select c.parent_id as id,
              count(*) filter (where c.archived_at is null)::int as total,
              count(*) filter (where c.archived_at is null and s.category='completed')::int as completed,
              sum(c.estimate_days) filter (where c.archived_at is null)::float8 as "estimateSum"
       from work_items c
       join statuses s on s.project_id=c.project_id and s.id=c.status_id
       where c.project_id=$1 and c.parent_id=any($2::uuid[])
       group by c.parent_id
     )
     select t.id,
            t.parent_id as "parentId",
            p.number as "parentNumber",
            p.title as "parentTitle",
            (p.archived_at is not null) as "parentArchived",
            coalesce(cs.completed, 0)::int as completed,
            coalesce(cs.total, 0)::int as total,
            cs."estimateSum" as "estimateSum"
     from target t
     left join work_items p on p.project_id=$1 and p.id=t.parent_id
     left join child_stats cs on cs.id=t.id`,
    [projectId, validIds],
  );

  const map = new Map<Id, HierarchySummary>();
  for (const row of rows) {
    const hasActiveChildren = row.total > 0;
    const rawSum = row.estimateSum === null ? null : Number(row.estimateSum);
    map.set(row.id, {
      parentId: row.parentId,
      parentNumber: row.parentNumber,
      parentTitle: row.parentTitle,
      parentArchived: row.parentId !== null && Boolean(row.parentArchived),
      childProgress: hasActiveChildren ? { completed: row.completed, total: row.total } : null,
      hasActiveChildren,
      activeChildEstimateSum: hasActiveChildren && rawSum !== null ? Math.round(rawSum * 100) / 100 : null,
    });
  }
  return map;
}

export async function loadHierarchySummaries(
  actor: Actor,
  projectId: Id,
  itemIds: readonly Id[],
): Promise<Map<Id, HierarchySummary>> {
  await requireProject(actor, projectId, 'read');
  return loadHierarchySummariesRaw(projectId, itemIds);
}

export async function listItemChildren(actor: Actor, projectId: Id, itemId: Id): Promise<ChildItemSummary[]> {
  await requireProject(actor, projectId, 'read');
  const validId = parse(idSchema, itemId);

  const { rows } = await db.query<{
    id: Id;
    number: number;
    title: string;
    type: ItemType;
    statusId: Id;
    statusName: string;
    statusCategory: StatusCategory;
    statusColor: StatusColor | null;
    assigneeName: string | null;
    estimateDays: string | number | null;
    iterationId: Id | null;
    archivedAt: Date | null;
  }>(
    `select w.id,
            w.number,
            w.title,
            w.type,
            w.status_id as "statusId",
            s.name as "statusName",
            s.category as "statusCategory",
            s.color as "statusColor",
            a.display_name as "assigneeName",
            w.estimate_days as "estimateDays",
            w.iteration_id as "iterationId",
            w.archived_at as "archivedAt"
     from work_items w
     join statuses s on s.project_id=w.project_id and s.id=w.status_id
     left join accounts a on a.id=w.assignee_id
     where w.project_id=$1 and w.parent_id=$2
     order by (w.archived_at is not null) asc, w.number asc, w.id asc`,
    [projectId, validId],
  );

  return rows.map(({ iterationId, archivedAt, estimateDays, ...row }) => ({
    ...row,
    estimateDays: estimateDays === null ? null : Number(estimateDays),
    scope: toScope(iterationId),
    archivedAt: archivedAt?.toISOString() ?? null,
  }));
}

export async function getItemParent(
  actor: Actor,
  projectId: Id,
  parentId: Id,
): Promise<(ParentCandidate & { archived: boolean }) | null> {
  await requireProject(actor, projectId, 'read');
  const validId = parse(idSchema, parentId);
  const {
    rows: [row],
  } = await db.query<{
    id: Id;
    number: number;
    title: string;
    type: ItemType;
    statusName: string;
    iterationId: Id | null;
    archived: boolean;
  }>(
    `select w.id,
            w.number,
            w.title,
            w.type,
            s.name as "statusName",
            w.iteration_id as "iterationId",
            (w.archived_at is not null) as archived
     from work_items w
     join statuses s on s.project_id=w.project_id and s.id=w.status_id
     where w.project_id=$1 and w.id=$2`,
    [projectId, validId],
  );
  if (!row) return null;
  const { iterationId, ...rest } = row;
  return { ...rest, scope: toScope(iterationId) };
}
