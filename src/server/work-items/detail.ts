import { buildAttachmentUrl, isInlineImageMime, type WorkItemAttachment } from '@/shared/attachments';
import { DomainError, idSchema, type Actor, type Id, type Scope } from '@/shared/contracts';
import type { CustomFieldDef, CustomFieldValue, Iteration, Status, WorkItem } from '@/shared/work-item-types';
import { resolveLinkDirection, type WorkItemLinkItem, type WorkItemLinkType } from '@/shared/work-item-links';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { digestScope, makeCursor } from '../cursor';
import { db } from '../db';
import { requireProject, withProjectAccessScope, type ProjectMember, type ProjectRef } from '../projects/access';
import { loadProjectWorkspaceMeta } from '../projects/workspace-meta';
import type { RichItemEvent, WorkItemChecklistItem, WorkItemComment } from './comments';
import type { ItemEvent, ItemSnapshot } from './events';
import type { ChildItemSummary, ItemProgress, ParentCandidate } from './hierarchy';

export type ItemDetailSharedContext = {
  project: ProjectRef;
  statuses: Status[];
  members: ProjectMember[];
  iterations: Iteration[];
  workflow: ProjectWorkflowConfig;
  customFields: CustomFieldDef[];
  currentUserId: Id;
  isProjectAdmin: boolean;
};

export type ItemDetailDynamicPayload = Awaited<ReturnType<typeof loadItemDetailDynamic>>;
export type ItemDetailPayload = Awaited<ReturnType<typeof loadItemDetailPayload>>;

const COMMENT_PAGE_SIZE = 50;

const toScope = (iterationId: Id | null): Scope =>
  iterationId ? { kind: 'iteration', iterationId } : { kind: 'backlog' };

function toIso(value: string): string {
  return new Date(value).toISOString();
}

function toIsoOrNull(value: string | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}

type RawItemJson = Omit<WorkItem, 'scope' | 'archivedAt' | 'createdAt' | 'estimateDays'> & {
  estimateDays: string | number | null;
  iterationId: Id | null;
  archivedAt: string | null;
  createdAt: string;
};

type RawCommentJson = Omit<WorkItemComment, 'createdAt' | 'updatedAt'> & {
  createdAt: string;
  updatedAt: string;
};

type RawChecklistJson = Omit<WorkItemChecklistItem, 'createdAt'> & {
  createdAt: string;
};

type RawEventJson = Omit<ItemEvent, 'occurredAt'> & { occurredAt: string };

type RawParentJson = Omit<ParentCandidate, 'scope'> & {
  iterationId: Id | null;
  archived: boolean;
};

type RawChildJson = Omit<ChildItemSummary, 'scope' | 'archivedAt' | 'estimateDays'> & {
  estimateDays: string | number | null;
  iterationId: Id | null;
  archivedAt: string | null;
};

type RawAttachmentJson = Omit<WorkItemAttachment, 'url' | 'isImage' | 'createdAt'> & {
  createdAt: string;
};

type RawLinkJson = {
  id: Id;
  linkType: WorkItemLinkType;
  sourceId: Id;
  targetId: Id;
  createdAt: string;
  targetItemId: Id;
  targetNumber: number;
  targetShortNumber: string;
  targetTitle: string;
  targetType: WorkItemLinkItem['target']['type'];
  targetStatusId: Id;
  targetStatusName: string;
  targetStatusCategory: WorkItemLinkItem['target']['statusCategory'];
  targetStatusColor: WorkItemLinkItem['target']['statusColor'];
  targetIterationId: Id | null;
  targetIterationName: string | null;
  targetArchivedAt: string | null;
};

type DetailQueryRow = {
  item: RawItemJson;
  comments: RawCommentJson[];
  checklists: RawChecklistJson[];
  events: RawEventJson[];
  statusNames: Record<string, string>;
  memberNames: Record<string, string>;
  iterationNames: Record<string, string>;
  parent: RawParentJson | null;
  children: RawChildJson[];
  customFieldValues: Record<Id, CustomFieldValue>;
  attachments: RawAttachmentJson[];
  links: RawLinkJson[];
};

/**
 * Loads item-specific detail data (item, comments, checklists, activities, hierarchy,
 * custom field values, attachments, links) in a single consolidated PostgreSQL query,
 * skipping project-level metadata that the workspace page already has in memory.
 */
export async function loadItemDetailDynamic(
  actor: Extract<Actor, { kind: 'user' }>,
  projectId: Id,
  itemId: Id,
  options?: { includeComments?: boolean },
) {
  const includeComments = options?.includeComments ?? true;
  return withProjectAccessScope(async () => {
    await requireProject(actor, projectId, 'read');
    if (!idSchema.safeParse(itemId).success) throw new DomainError('not_found');

    const {
      rows: [row],
    } = await db.query<DetailQueryRow>(
      `with target as (
         select w.id, w.project_id as "projectId", w.number, w.title, w.description, w.type,
                w.status_id as "statusId", s.category as "statusCategory", w.assignee_id as "assigneeId",
                w.priority, w.start_date::text as "startDate", w.due_date::text as "dueDate",
                w.estimate_days as "estimateDays", w.iteration_id as "iterationId",
                w.parent_id as "parentId", w.external_key as "externalKey", w.external_url as "externalUrl",
                w.version, w.archived_at as "archivedAt", w.created_at as "createdAt"
         from work_items w
         join statuses s on s.project_id = w.project_id and s.id = w.status_id
         where w.project_id = $1 and w.id = $2
       )
       select
         to_jsonb(t) as item,
         coalesce((
           select jsonb_agg(sub.obj order by sub.created_at, sub.id)
           from (
             select c.created_at, c.id,
                    jsonb_build_object(
                      'id', c.id,
                      'projectId', c.project_id,
                      'itemId', c.item_id,
                      'author', jsonb_build_object('id', a.id, 'displayName', a.display_name),
                      'body', c.body,
                      'mentionedUserIds', c.mentioned_user_ids,
                      'createdAt', c.created_at,
                      'updatedAt', c.updated_at
                    ) as obj
             from work_item_comments c
             join accounts a on a.id = c.author_id
             where $4::boolean and c.project_id = $1 and c.item_id = $2 and c.deleted_at is null
             order by c.created_at, c.id
             limit $3
           ) sub
         ), '[]'::jsonb) as comments,
         coalesce((
           select jsonb_agg(
             jsonb_build_object(
               'id', ck.id,
               'projectId', ck.project_id,
               'itemId', ck.item_id,
               'title', ck.title,
               'completed', ck.completed,
               'position', ck.position,
               'createdAt', ck.created_at
             )
             order by ck.position, ck.id
           )
           from work_item_checklists ck
           where ck.project_id = $1 and ck.item_id = $2
         ), '[]'::jsonb) as checklists,
         coalesce((
           select jsonb_agg(
             jsonb_build_object(
               'id', e.id,
               'projectId', e.project_id,
               'itemId', e.item_id,
               'actorId', e.actor_id,
               'changeId', e.change_id,
               'kind', e.kind,
               'occurredAt', e.occurred_at,
               'before', e.before_snapshot,
               'after', e.after_snapshot
             )
             order by e.occurred_at desc, e.id desc
           )
           from work_item_events e
           where e.project_id = $1 and e.item_id = $2
         ), '[]'::jsonb) as events,
         coalesce((
           select jsonb_object_agg(s.id::text, s.name)
           from statuses s
           where s.project_id = $1
         ), '{}'::jsonb) as "statusNames",
         coalesce((
           select jsonb_object_agg(a.id::text, a.display_name)
           from project_members m
           join accounts a on a.id = m.user_id
           where m.project_id = $1
         ), '{}'::jsonb) as "memberNames",
         coalesce((
           select jsonb_object_agg(i.id::text, i.name)
           from iterations i
           where i.project_id = $1
         ), '{}'::jsonb) as "iterationNames",
         case when t."parentId" is not null then (
           select jsonb_build_object(
             'id', pw.id,
             'number', pw.number,
             'title', pw.title,
             'type', pw.type,
             'statusName', ps.name,
             'iterationId', pw.iteration_id,
             'archived', (pw.archived_at is not null)
           )
           from work_items pw
           join statuses ps on ps.project_id = pw.project_id and ps.id = pw.status_id
           where pw.project_id = $1 and pw.id = t."parentId"
         ) else null end as parent,
         coalesce((
           select jsonb_agg(
             jsonb_build_object(
               'id', cw.id,
               'number', cw.number,
               'title', cw.title,
               'type', cw.type,
               'statusId', cw.status_id,
               'statusName', cs.name,
               'statusCategory', cs.category,
               'statusColor', cs.color,
               'assigneeName', ca.display_name,
               'estimateDays', cw.estimate_days,
               'iterationId', cw.iteration_id,
               'archivedAt', cw.archived_at
             )
             order by (cw.archived_at is not null) asc, cw.number asc, cw.id asc
           )
           from work_items cw
           join statuses cs on cs.project_id = cw.project_id and cs.id = cw.status_id
           left join accounts ca on ca.id = cw.assignee_id
           where cw.project_id = $1 and cw.parent_id = $2
         ), '[]'::jsonb) as children,
         coalesce((
           select jsonb_object_agg(fv.field_id::text, fv.value_json)
           from work_item_field_values fv
           where fv.project_id = $1 and fv.item_id = $2
         ), '{}'::jsonb) as "customFieldValues",
         coalesce((
           select jsonb_agg(
             jsonb_build_object(
               'id', att.id,
               'projectId', att.project_id,
               'itemId', att.item_id,
               'uploadedBy', jsonb_build_object('id', u.id, 'displayName', u.display_name),
               'filename', att.filename,
               'mimeType', att.mime_type,
               'sizeBytes', att.size_bytes,
               'sha256', att.sha256,
               'createdAt', att.created_at
             )
             order by att.created_at asc, att.id asc
           )
           from work_item_attachments att
           join accounts u on u.id = att.uploaded_by
           where att.project_id = $1 and att.item_id = $2
         ), '[]'::jsonb) as attachments,
         coalesce((
           select jsonb_agg(
             jsonb_build_object(
               'id', l.id,
               'linkType', l.link_type,
               'sourceId', l.source_id,
               'targetId', l.target_id,
               'createdAt', l.created_at,
               'targetItemId', lw.id,
               'targetNumber', lw.number,
               'targetShortNumber', (lp.code || '-' || lw.number::text),
               'targetTitle', lw.title,
               'targetType', lw.type,
               'targetStatusId', lw.status_id,
               'targetStatusName', ls.name,
               'targetStatusCategory', ls.category,
               'targetStatusColor', ls.color,
               'targetIterationId', lw.iteration_id,
               'targetIterationName', li.name,
               'targetArchivedAt', lw.archived_at
             )
             order by l.created_at asc, l.id asc
           )
           from work_item_links l
           join projects lp on lp.id = l.project_id
           join work_items lw on lw.project_id = l.project_id
             and lw.id = case when l.source_id = $2 then l.target_id else l.source_id end
           join statuses ls on ls.project_id = lw.project_id and ls.id = lw.status_id
           left join iterations li on li.project_id = lw.project_id and li.id = lw.iteration_id
           where l.project_id = $1 and (l.source_id = $2 or l.target_id = $2)
         ), '[]'::jsonb) as links
       from target t`,
      [projectId, itemId, COMMENT_PAGE_SIZE + 1, includeComments],
    );

    if (!row) throw new DomainError('not_found');

    const { iterationId, archivedAt, createdAt, estimateDays, ...itemRest } = row.item;
    const item: WorkItem = {
      ...itemRest,
      estimateDays: estimateDays === null ? null : Number(estimateDays),
      scope: toScope(iterationId),
      archivedAt: toIsoOrNull(archivedAt),
      createdAt: toIso(createdAt),
    };

    const commentSlice = row.comments.slice(0, COMMENT_PAGE_SIZE).map<WorkItemComment>((c) => ({
      ...c,
      createdAt: toIso(c.createdAt),
      updatedAt: toIso(c.updatedAt),
    }));
    const lastComment = commentSlice.at(-1);
    const commentsNextCursor =
      lastComment && row.comments.length > COMMENT_PAGE_SIZE
        ? makeCursor(digestScope('comments', projectId, itemId), {
            createdAt: lastComment.createdAt,
            id: lastComment.id,
          })
        : null;

    const checklists: WorkItemChecklistItem[] = row.checklists.map((ck) => ({
      ...ck,
      createdAt: toIso(ck.createdAt),
    }));

    const statusNames = row.statusNames;
    const memberNames = row.memberNames;
    const iterationNames = row.iterationNames;
    const assigneeName = (snapshot: ItemSnapshot | null) =>
      snapshot?.assigneeId ? (memberNames[snapshot.assigneeId] ?? null) : null;
    const iterationName = (snapshot: ItemSnapshot | null) =>
      snapshot?.scope.kind === 'iteration' ? (iterationNames[snapshot.scope.iterationId] ?? null) : null;

    const activities: RichItemEvent[] = row.events.map((ev) => ({
      ...ev,
      occurredAt: toIso(ev.occurredAt),
      actorName: memberNames[ev.actorId] ?? '未知成员',
      beforeStatusName: ev.before ? (statusNames[ev.before.statusId] ?? '未知状态') : null,
      afterStatusName: statusNames[ev.after.statusId] ?? '未知状态',
      beforeAssigneeName: assigneeName(ev.before),
      afterAssigneeName: assigneeName(ev.after),
      beforeIterationName: iterationName(ev.before),
      afterIterationName: iterationName(ev.after),
    }));

    const parent = row.parent
      ? {
          id: row.parent.id,
          number: row.parent.number,
          title: row.parent.title,
          type: row.parent.type,
          statusName: row.parent.statusName,
          scope: toScope(row.parent.iterationId),
          archived: row.parent.archived,
        }
      : null;

    const children: ChildItemSummary[] = row.children.map((ch) => ({
      id: ch.id,
      number: ch.number,
      title: ch.title,
      type: ch.type,
      statusId: ch.statusId,
      statusName: ch.statusName,
      statusCategory: ch.statusCategory,
      statusColor: ch.statusColor,
      assigneeName: ch.assigneeName,
      estimateDays: ch.estimateDays === null ? null : Number(ch.estimateDays),
      scope: toScope(ch.iterationId),
      archivedAt: toIsoOrNull(ch.archivedAt),
    }));

    const activeChildren = children.filter((child) => !child.archivedAt);
    const estimateRolledUp = activeChildren.length > 0;
    const rolledUpEstimateDays =
      estimateRolledUp && activeChildren.some((child) => child.estimateDays !== null)
        ? Math.round(activeChildren.reduce((sum, child) => sum + (child.estimateDays ?? 0), 0) * 100) / 100
        : null;
    const effectiveItem = estimateRolledUp ? { ...item, estimateDays: rolledUpEstimateDays } : item;
    const childProgress: ItemProgress | null =
      activeChildren.length > 0
        ? {
            completed: activeChildren.filter((child) => child.statusCategory === 'completed').length,
            total: activeChildren.length,
          }
        : null;

    const attachments: WorkItemAttachment[] = row.attachments.map((att) => ({
      ...att,
      url: buildAttachmentUrl(att.projectId, att.id),
      isImage: isInlineImageMime(att.mimeType),
      createdAt: toIso(att.createdAt),
    }));

    const links: WorkItemLinkItem[] = row.links.map((l) => {
      const direction = resolveLinkDirection(itemId, l.sourceId, l.targetId, l.linkType);
      return {
        id: l.id,
        linkType: l.linkType,
        direction,
        target: {
          id: l.targetItemId,
          number: l.targetNumber,
          shortNumber: l.targetShortNumber,
          title: l.targetTitle,
          type: l.targetType,
          statusId: l.targetStatusId,
          statusName: l.targetStatusName,
          statusCategory: l.targetStatusCategory,
          statusColor: l.targetStatusColor,
          scope: toScope(l.targetIterationId),
          iterationName: l.targetIterationName,
          archivedAt: toIsoOrNull(l.targetArchivedAt),
        },
        createdAt: toIso(l.createdAt),
      };
    });

    return {
      item: effectiveItem,
      estimateRolledUp,
      comments: commentSlice,
      commentsNextCursor,
      checklists,
      activities,
      parent,
      children,
      childProgress,
      customFieldValues: row.customFieldValues ?? {},
      attachments,
      links,
    };
  });
}

export async function loadItemDetailPayload(
  actor: Extract<Actor, { kind: 'user' }>,
  projectId: Id,
  itemId: Id,
  sharedContext?: Omit<ItemDetailSharedContext, 'currentUserId' | 'isProjectAdmin'>,
  options?: { includeComments?: boolean },
) {
  return withProjectAccessScope(async () => {
    if (sharedContext) {
      const dynamic = await loadItemDetailDynamic(actor, projectId, itemId, options);
      return {
        ...dynamic,
        ...sharedContext,
        currentUserId: actor.userId,
        isProjectAdmin: sharedContext.members.some(
          (member) => member.id === actor.userId && member.active && member.role === 'admin',
        ),
      };
    }
    const [dynamic, meta] = await Promise.all([
      loadItemDetailDynamic(actor, projectId, itemId, options),
      loadProjectWorkspaceMeta(actor, projectId),
    ]);
    return {
      ...dynamic,
      project: meta.project,
      statuses: meta.statuses,
      members: meta.members,
      iterations: meta.iterations,
      currentUserId: actor.userId,
      isProjectAdmin: meta.isProjectAdmin,
      workflow: meta.workflow,
      customFields: meta.customFields,
    };
  });
}
