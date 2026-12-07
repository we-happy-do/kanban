'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import type { Id, Page } from '@/shared/contracts';
import type { ProjectMember } from '@/server/projects/access';
import type { RichItemEvent, WorkItemComment } from '@/server/work-items/comments';
import { LocalTime } from '@/ui/reporting/local-time';
import { typeLabels } from '@/ui/table/config';
import {
  createCommentAction,
  deleteCommentAction,
  loadMoreCommentsAction,
  updateCommentAction,
  type CollaborationResult,
} from './collaboration-actions';

type CommentInput = { body: string; mentionedUserIds: Id[] };
type Mention = Pick<ProjectMember, 'id' | 'displayName'>;

function mentionPattern(mentions: Mention[]) {
  const names = [...new Set(mentions.map(({ displayName }) => `@${displayName}`))]
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return names.length ? new RegExp(`(${names.join('|')})(?=$|[\\s\\p{P}\\p{S}])`, 'gu') : null;
}

type MentionRange = { id: Id; start: number; end: number };
type CommentDraft = { body: string; mentions: MentionRange[] };

function initialDraft(members: ProjectMember[], comment?: WorkItemComment): CommentDraft {
  if (!comment) return { body: '', mentions: [] };

  const idsByName = new Map<string, Id[]>();
  for (const id of comment.mentionedUserIds) {
    const member = members.find((member) => member.id === id);
    if (!member) continue;
    const name = '@' + member.displayName;
    idsByName.set(name, [...(idsByName.get(name) ?? []), id]);
  }
  const pattern = mentionPattern(members.filter((member) => comment.mentionedUserIds.includes(member.id)));
  const mentions: MentionRange[] = [];
  if (pattern) {
    for (const { 0: text, index } of comment.body.matchAll(pattern)) {
      const ids = idsByName.get(text);
      if (!ids?.length) continue;
      // The stored IDs are unique and ordered by their first occurrence.
      const id = ids.length > 1 ? ids.shift()! : ids[0];
      mentions.push({ id, start: index, end: index + text.length });
    }
  }
  return { body: comment.body, mentions };
}

function rebaseMentions(
  mentions: MentionRange[],
  body: string,
  start: number,
  end: number,
  insertedLength: number,
): MentionRange[] {
  const offset = insertedLength - (end - start);
  return mentions.flatMap((mention) => {
    if (mention.end > start && mention.start < end) return [];
    const next =
      mention.start >= end ? { ...mention, start: mention.start + offset, end: mention.end + offset } : mention;
    return next.end === body.length || /^[\s\p{P}\p{S}]/u.test(body.slice(next.end)) ? [next] : [];
  });
}

function updateDraft(draft: CommentDraft, body: string, cursor: number): CommentDraft {
  // The caret limits the unchanged prefix and suffix when equal mention text repeats.
  let start = 0;
  let oldEnd = draft.body.length;
  let newEnd = body.length;
  const prefixLimit = Math.min(cursor, oldEnd, newEnd);
  while (start < prefixLimit && draft.body[start] === body[start]) start++;
  while (newEnd > cursor && oldEnd > start && body[newEnd - 1] === draft.body[oldEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  return { body, mentions: rebaseMentions(draft.mentions, body, start, oldEnd, newEnd - start) };
}

function CommentBody({ comment, members }: { comment: WorkItemComment; members: ProjectMember[] }) {
  const pattern = mentionPattern(members.filter(({ id }) => comment.mentionedUserIds.includes(id)));
  return (
    <p className="item-comment-body">
      {pattern
        ? comment.body.split(pattern).map((part, index) =>
            index % 2 ? (
              <span key={index} className="item-comment-mention">
                {part}
              </span>
            ) : (
              part
            ),
          )
        : comment.body}
    </p>
  );
}

function CommentForm({
  members,
  initial,
  pending,
  onSubmit,
  onCancel,
}: {
  members: ProjectMember[];
  initial?: WorkItemComment;
  pending: boolean;
  onSubmit: (input: CommentInput) => void;
  onCancel?: () => void;
}) {
  const id = useId();
  const listId = `${id}-mentions`;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [{ body, mentions }, setDraft] = useState(() => initialDraft(members, initial));
  const [trigger, setTrigger] = useState<{ start: number; end: number; query: string } | null>(null);
  const [activeOption, setActiveOption] = useState(-1);
  const activeMembers = members.filter((member) => member.active);
  const candidates = trigger
    ? activeMembers.filter((member) => member.displayName.toLocaleLowerCase().includes(trigger.query)).slice(0, 8)
    : [];
  const optionId = (member: ProjectMember) => `${listId}-${member.id}`;

  function setTriggerAt(value: string, cursor: number) {
    const start = value.lastIndexOf('@', cursor - 1);
    const query = value.slice(start + 1, cursor);
    const next =
      start >= 0 && cursor > start && !query.includes('\n')
        ? { start, end: cursor, query: query.toLocaleLowerCase() }
        : null;
    setTrigger(next);
    setActiveOption(-1);
  }

  function candidateLabel(member: ProjectMember) {
    const peers = activeMembers.filter((peer) => peer.id !== member.id && peer.displayName === member.displayName);
    if (!peers.length) return member.displayName;
    let length = 8;
    while (peers.some((peer) => peer.id.slice(0, length) === member.id.slice(0, length))) length++;
    return member.displayName + '（成员 ' + member.id.slice(0, length) + '）';
  }

  function selectMention(member: ProjectMember) {
    if (!trigger) return;
    const { start } = trigger;
    const previous = mentions.find((mention) => mention.start === start);
    const end = Math.max(trigger.end, previous?.end ?? 0);
    const text = '@' + member.displayName;
    const insert = text + (body[end] === ' ' ? '' : ' ');
    const nextBody = body.slice(0, start) + insert + body.slice(end);
    const nextMentions = rebaseMentions(mentions, nextBody, start, end, insert.length);
    nextMentions.push({ id: member.id, start, end: start + text.length });
    setDraft({ body: nextBody, mentions: nextMentions });
    setTrigger(null);
    const cursor = start + text.length + 1;
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(cursor, cursor);
    });
  }

  function highlightOption(direction: 1 | -1) {
    const first = direction === 1 ? 0 : candidates.length - 1;
    const next = activeOption < 0 ? first : (activeOption + direction + candidates.length) % candidates.length;
    setActiveOption(next);
    const list = listRef.current;
    const option = list?.children[next];
    if (!list || !(option instanceof HTMLElement)) return;
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }

  return (
    <form
      className="item-comment-form"
      onSubmit={(event) => {
        event.preventDefault();
        const ordered = mentions.toSorted((a, b) => a.start - b.start);
        onSubmit({ body, mentionedUserIds: [...new Set(ordered.map(({ id }) => id))] });
      }}
    >
      <label className="app-label" htmlFor={id}>
        {initial ? '编辑评论' : '发表评论'}
      </label>
      <div className="item-comment-input">
        <textarea
          id={id}
          ref={inputRef}
          className="app-textarea"
          aria-autocomplete="list"
          aria-controls={candidates.length ? listId : undefined}
          aria-activedescendant={candidates[activeOption] ? optionId(candidates[activeOption]) : undefined}
          autoFocus={Boolean(initial)}
          placeholder="输入评论，使用 @ 提及项目成员"
          value={body}
          rows={3}
          maxLength={10_000}
          required
          disabled={pending}
          onChange={(event) => {
            const { value, selectionStart } = event.currentTarget;
            setDraft((draft) => updateDraft(draft, value, selectionStart));
            setTriggerAt(value, selectionStart);
          }}
          onClick={(event) => setTriggerAt(body, event.currentTarget.selectionStart)}
          onBlur={() => setTrigger(null)}
          onKeyDown={(event) => {
            if (!candidates.length || event.nativeEvent.isComposing) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              highlightOption(event.key === 'ArrowDown' ? 1 : -1);
            } else if (event.key === 'Enter' && candidates[activeOption]) {
              event.preventDefault();
              selectMention(candidates[activeOption]);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              setTrigger(null);
            } else if (
              event.key === 'ArrowLeft' ||
              event.key === 'ArrowRight' ||
              event.key === 'Home' ||
              event.key === 'End'
            ) {
              setTrigger(null);
            }
          }}
        />
        {candidates.length > 0 && (
          <ul ref={listRef} role="listbox" id={listId} aria-label="可提及的项目成员" className="item-mention-options">
            {candidates.map((member, index) => (
              <li
                key={member.id}
                id={optionId(member)}
                role="option"
                aria-selected={activeOption === index}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => selectMention(member)}
              >
                {candidateLabel(member)}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="item-collaboration-controls item-comment-form-actions">
        {onCancel && (
          <button type="button" className="ws-btn" disabled={pending} onClick={onCancel}>
            取消
          </button>
        )}
        <button type="submit" className="ws-btn ws-btn-primary" disabled={pending || !body.trim()}>
          {initial ? '保存评论' : '发表评论'}
        </button>
      </div>
    </form>
  );
}

function describeEvent(event: RichItemEvent) {
  const assignee = '未分配';
  const scopeName = (kind: 'backlog' | 'iteration' | undefined, name: string | null) =>
    kind === 'backlog' ? '待办池' : (name ?? '未知迭代');
  switch (event.kind) {
    case 'created':
      return '创建了工作项';
    case 'status':
      return `将状态从「${event.beforeStatusName ?? '未知状态'}」改为「${event.afterStatusName}」`;
    case 'assignee':
      return `将负责人从「${event.beforeAssigneeName ?? assignee}」改为「${event.afterAssigneeName ?? assignee}」`;
    case 'type':
      return `将类型从「${event.before ? typeLabels[event.before.type] : '未知类型'}」改为「${typeLabels[event.after.type]}」`;
    case 'moved':
      return `将工作项从「${scopeName(event.before?.scope.kind, event.beforeIterationName)}」移到「${scopeName(event.after.scope.kind, event.afterIterationName)}」`;
    case 'archived':
      return '归档了工作项';
    case 'restored':
      return `恢复了工作项，当前状态为「${event.afterStatusName}」`;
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
}: Props) {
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
        setError('未能刷新已加载评论，请刷新页面后重试。');
      }
    }

    void refreshLoadedPages();
    return () => {
      cancelled = true;
    };
  }, [comments, commentsNextCursor, itemId, more, projectId]);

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
        onSuccess(result.data);
      } catch {
        setError('操作失败，请重试。');
      }
    });
  }

  const filters: [Filter, string][] = [
    ['all', '全部'],
    ['comments', `评论 (${byId.size}${nextCursor ? '+' : ''})`],
    ['events', `操作记录 (${activities.length})`],
  ];

  return (
    <section className="app-card item-collaboration-card" aria-labelledby={headingId}>
      <div className="app-card-header">
        <h2 id={headingId} className="app-card-title">
          工作项动态
        </h2>
      </div>
      <div className="app-card-body item-collaboration-body">
        <div role="group" aria-label="动态筛选" className="item-activity-tabs">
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
                      <strong>{event.actorName}</strong> {describeEvent(event)}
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
                      members={members}
                      initial={comment}
                      pending={pending}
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
                      <CommentBody comment={comment} members={members} />
                      {canEdit(comment) && (
                        <div className="item-collaboration-controls">
                          <button
                            type="button"
                            className="ws-btn"
                            disabled={pending || activeEdit !== null}
                            title={activeEdit ? '请先保存或取消正在编辑的评论' : undefined}
                            onClick={() => setEditing(comment.id)}
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            className="ws-btn"
                            disabled={pending}
                            onClick={() =>
                              run(
                                () => deleteCommentAction(projectId, itemId, comment.id),
                                () => setChanges((current) => ({ ...current, [comment.id]: null })),
                              )
                            }
                          >
                            删除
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
          <p className="item-collaboration-empty">{filter === 'comments' ? '暂无评论' : '暂无操作记录'}</p>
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
            加载更多评论
          </button>
        )}
        {!readOnly && (
          <CommentForm
            key={composerVersion}
            members={members}
            pending={pending}
            onSubmit={(input) =>
              run(
                () => createCommentAction(projectId, itemId, input),
                (saved) => {
                  setChanges((current) => ({ ...current, [saved.id]: saved }));
                  if (filter === 'events') setFilter('all');
                  setComposerVersion((current) => current + 1);
                },
              )
            }
          />
        )}
      </div>
    </section>
  );
}
