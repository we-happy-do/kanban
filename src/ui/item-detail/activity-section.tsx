'use client';

import { statusLabel } from '@/shared/i18n/status';
import { useEffect, useId, useState, useTransition } from 'react';
import type { WorkItemAttachment } from '@/shared/attachments';
import type { Id, Page } from '@/shared/contracts';
import type { ProjectMember } from '@/server/projects/access';
import type { RichItemEvent, WorkItemComment } from '@/server/work-items/comments';
import { LocalTime } from '@/ui/reporting/local-time';
import { useLocale } from '@/ui/i18n/locale-context';
import { getTypeLabelsT } from '@/ui/table/config';
import type { DetailT } from './detail-i18n';
import { invalidateItemDetailCache } from './detail-prefetch';
import {
  createCommentAction,
  deleteCommentAction,
  loadMoreCommentsAction,
  updateCommentAction,
  type CollaborationResult,
} from '@/actions/collaboration';
import type { LightboxImage } from './attachment-lightbox';
import { CommentBody } from './comment-body';
import { CommentForm } from './comment-form';

function describeEvent(event: RichItemEvent, t: DetailT) {
  const typeLabels = getTypeLabelsT(t);
  const assignee = t('dtl.act.unassigned');
  const scopeName = (kind: 'backlog' | 'iteration' | undefined, name: string | null) =>
    kind === 'backlog' ? t('dtl.scope.backlog') : (name ?? t('dtl.act.unknownIteration'));
  switch (event.kind) {
    case 'created':
      return t('dtl.act.created');
    case 'status':
      return t('dtl.act.status', {
        from: event.beforeStatusName ? statusLabel(event.beforeStatusName, t) : t('dtl.act.unknownStatus'),
        to: statusLabel(event.afterStatusName, t),
      });
    case 'assignee':
      return t('dtl.act.assignee', {
        from: event.beforeAssigneeName ?? assignee,
        to: event.afterAssigneeName ?? assignee,
      });
    case 'type':
      return t('dtl.act.type', {
        from: event.before ? typeLabels[event.before.type] : t('dtl.act.unknownType'),
        to: typeLabels[event.after.type],
      });
    case 'moved':
      return t('dtl.act.moved', {
        from: scopeName(event.before?.scope.kind, event.beforeIterationName),
        to: scopeName(event.after.scope.kind, event.afterIterationName),
      });
    case 'archived':
      return t('dtl.act.archived');
    case 'restored':
      return t('dtl.act.restored', { status: statusLabel(event.afterStatusName, t) });
  }
}

type Filter = 'all' | 'comments' | 'events';
type LoadedCommentPages = Page<WorkItemComment> & { firstPage: WorkItemComment[]; count: number };

function coversComment(page: Page<WorkItemComment>, comment: WorkItemComment) {
  const last = page.items.at(-1);
  return (
    !page.nextCursor ||
    (last && (comment.createdAt < last.createdAt || (comment.createdAt === last.createdAt && comment.id <= last.id)))
  );
}
type TimelineEntry =
  { kind: 'comment'; date: string; comment: WorkItemComment } | { kind: 'event'; date: string; event: RichItemEvent };

type Props = {
  projectId: Id;
  itemId: Id;
  comments: WorkItemComment[];
  commentsNextCursor: string | null;
  activities: RichItemEvent[];
  members: ProjectMember[];
  currentUserId: Id;
  isProjectAdmin: boolean;
  readOnly: boolean;
  onAttachmentUploaded?: (attachment: WorkItemAttachment) => void;
  onPreviewImage?: (image: LightboxImage) => void;
  onCommentCountDelta?: (delta: 1 | -1) => void;
};

export function ActivitySection({
  projectId,
  itemId,
  comments,
  commentsNextCursor,
  activities,
  members,
  currentUserId,
  isProjectAdmin,
  readOnly,
  onAttachmentUploaded,
  onPreviewImage,
  onCommentCountDelta,
}: Props) {
  const { t } = useLocale();
  const headingId = useId();
  const [filter, setFilter] = useState<Filter>('all');
  const [more, setMore] = useState<LoadedCommentPages>();
  const [changes, setChanges] = useState<Record<Id, WorkItemComment | null>>({});
  const [firstPage, setFirstPage] = useState({ comments, removedIds: new Set<Id>() });
  const [editing, setEditing] = useState<Id | null>(null);
  const [composerVersion, setComposerVersion] = useState(0);
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  const refreshing = Boolean(more && more.firstPage !== comments);
  useEffect(() => {
    if (!more || more.firstPage === comments) return;
    let cancelled = false;
    const previous = more;

    async function refreshLoadedPages() {
      let cursor = commentsNextCursor;
      const items: WorkItemComment[] = [];
      try {
        for (let index = 0; cursor && index < previous.count; index++) {
          const result = await loadMoreCommentsAction(projectId, itemId, cursor);
          if (cancelled) return;
          if (!result.ok) throw new Error(result.error);
          items.push(...result.data.items);
          cursor = result.data.nextCursor;
        }
        if (cancelled) return;
        const refreshed = { items: [...comments, ...items], nextCursor: cursor };
        const ids = new Set(refreshed.items.map(({ id }) => id));
        setChanges((current) => {
          const removed = previous.items.filter(
            (comment) =>
              Object.hasOwn(current, comment.id) && !ids.has(comment.id) && coversComment(refreshed, comment),
          );
          if (removed.length === 0) return current;
          const next = { ...current };
          for (const { id } of removed) delete next[id];
          return next;
        });
        setMore({ items, nextCursor: cursor, firstPage: comments, count: previous.count });
      } catch {
        if (cancelled) return;
        setMore({ ...previous, firstPage: comments });
        setError(t('dtl.act.refreshFailed'));
      }
    }

    void refreshLoadedPages();
    return () => {
      cancelled = true;
    };
  }, [comments, commentsNextCursor, itemId, more, projectId, t]);

  let removedIds = firstPage.removedIds;
  if (firstPage.comments !== comments) {
    removedIds = new Set(removedIds);
    const visibleIds = new Set(comments.map(({ id }) => id));
    const page = { items: comments, nextCursor: commentsNextCursor };
    for (const comment of firstPage.comments) {
      // A missing row past the new cursor may have shifted to the next page.
      if (coversComment(page, comment) && !visibleIds.has(comment.id)) removedIds.add(comment.id);
    }
    for (const id of visibleIds) removedIds.delete(id);
    setFirstPage({ comments, removedIds });
  }

  const byId = new Map((more?.items ?? []).map((comment) => [comment.id, comment]));
  for (const comment of comments) byId.set(comment.id, comment);
  for (const [id, comment] of Object.entries(changes)) {
    if (comment === null) byId.delete(id);
    else if ((byId.get(id)?.updatedAt ?? '') <= comment.updatedAt) byId.set(id, comment);
  }
  for (const id of removedIds) byId.delete(id);

  const canEdit = (comment: WorkItemComment) => !readOnly && (comment.author.id === currentUserId || isProjectAdmin);
  const editedComment = editing ? byId.get(editing) : undefined;
  const activeEdit = editedComment && canEdit(editedComment) ? editedComment.id : null;
  if (editing !== activeEdit) setEditing(activeEdit);

  const nextCursor = more ? more.nextCursor : commentsNextCursor;
  const entries: TimelineEntry[] = [];
  for (const comment of byId.values()) {
    if (filter !== 'events' || activeEdit === comment.id) {
      entries.push({ kind: 'comment', date: comment.createdAt, comment });
    }
  }
  const hasVisibleEntries = (filter !== 'events' && byId.size > 0) || (filter !== 'comments' && activities.length > 0);
  if (filter !== 'comments') {
    for (const event of activities) entries.push({ kind: 'event', date: event.occurredAt, event });
  }
  const entryId = (entry: TimelineEntry) => (entry.kind === 'comment' ? entry.comment.id : entry.event.id);
  entries.sort((a, b) => a.date.localeCompare(b.date) || entryId(a).localeCompare(entryId(b)));

  function run<T>(action: () => Promise<CollaborationResult<T>>, onSuccess: (data: T) => void) {
    setError('');
    startTransition(async () => {
      try {
        const result = await action();
        if (!result.ok) {
          setError(result.error);
          return;
        }
        invalidateItemDetailCache(projectId, itemId);
        onSuccess(result.data);
      } catch {
        setError(t('dtl.act.actionFailed'));
      }
    });
  }

  const filters: [Filter, string][] = [
    ['all', t('dtl.act.filterAll')],
    ['comments', t('dtl.act.filterComments', { count: byId.size, more: nextCursor ? '+' : '' })],
    ['events', t('dtl.act.filterEvents', { count: activities.length })],
  ];

  return (
    <section className="app-card item-collaboration-card" aria-labelledby={headingId}>
      <div className="app-card-header">
        <h2 id={headingId} className="app-card-title">
          {t('dtl.act.heading')}
        </h2>
      </div>
      <div className="app-card-body item-collaboration-body">
        <div role="group" aria-label={t('dtl.act.filterAria')} className="item-activity-tabs">
          {filters.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {label}
            </button>
          ))}
        </div>

        {error && (
          <p role="alert" className="ws-alert">
            {error}
          </p>
        )}
        {entries.length ? (
          <ol className="item-timeline" hidden={!hasVisibleEntries}>
            {entries.map((entry) => {
              if (entry.kind === 'event') {
                const { event } = entry;
                return (
                  <li key={`event-${event.id}`} className="item-timeline-event">
                    <p>
                      <strong>{event.actorName}</strong> {describeEvent(event, t)}
                    </p>
                    <LocalTime value={event.occurredAt} mode="relative" />
                  </li>
                );
              }

              const { comment } = entry;
              return (
                <li key={`comment-${comment.id}`} className="item-timeline-comment" hidden={filter === 'events'}>
                  <div className="item-comment-meta">
                    <strong>{comment.author.displayName}</strong>
                    <LocalTime value={comment.createdAt} mode="relative" />
                  </div>
                  {activeEdit === comment.id ? (
                    <CommentForm
                      projectId={projectId}
                      itemId={itemId}
                      members={members}
                      initial={comment}
                      pending={pending}
                      onAttachmentUploaded={onAttachmentUploaded}
                      onCancel={() => setEditing(null)}
                      onSubmit={(input) =>
                        run(
                          () => updateCommentAction(projectId, itemId, comment.id, input),
                          (saved) => {
                            setChanges((current) => ({ ...current, [saved.id]: saved }));
                            setEditing(null);
                          },
                        )
                      }
                    />
                  ) : (
                    <>
                      <CommentBody
                        projectId={projectId}
                        comment={comment}
                        members={members}
                        onPreviewImage={onPreviewImage}
                      />
                      {canEdit(comment) && (
                        <div className="item-collaboration-controls">
                          <button
                            type="button"
                            className="ws-btn"
                            disabled={pending || activeEdit !== null}
                            title={activeEdit ? t('dtl.act.editBlocked') : undefined}
                            onClick={() => setEditing(comment.id)}
                          >
                            {t('dtl.edit')}
                          </button>
                          <button
                            type="button"
                            className="ws-btn"
                            disabled={pending}
                            onClick={() =>
                              run(
                                () => deleteCommentAction(projectId, itemId, comment.id),
                                () => {
                                  setChanges((current) => ({ ...current, [comment.id]: null }));
                                  onCommentCountDelta?.(-1);
                                },
                              )
                            }
                          >
                            {t('dtl.delete')}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ol>
        ) : null}
        {!hasVisibleEntries && (
          <p className="item-collaboration-empty">
            {filter === 'comments' ? t('dtl.act.noComments') : t('dtl.act.noEvents')}
          </p>
        )}
        {nextCursor && filter !== 'events' && (
          <button
            type="button"
            className="ws-btn item-load-comments"
            disabled={pending || refreshing}
            onClick={() =>
              run(
                () => loadMoreCommentsAction(projectId, itemId, nextCursor),
                (page) =>
                  setMore((current) => ({
                    items: [...(current?.items ?? []), ...page.items],
                    nextCursor: page.nextCursor,
                    firstPage: comments,
                    count: (current?.count ?? 0) + 1,
                  })),
              )
            }
          >
            {t('dtl.act.loadMore')}
          </button>
        )}
        {!readOnly && (
          <CommentForm
            key={composerVersion}
            projectId={projectId}
            itemId={itemId}
            members={members}
            pending={pending}
            onAttachmentUploaded={onAttachmentUploaded}
            onSubmit={(input) =>
              run(
                () => createCommentAction(projectId, itemId, input),
                (saved) => {
                  setChanges((current) => ({ ...current, [saved.id]: saved }));
                  if (filter === 'events') setFilter('all');
                  setComposerVersion((current) => current + 1);
                  onCommentCountDelta?.(1);
                },
              )
            }
          />
        )}
      </div>
    </section>
  );
}
