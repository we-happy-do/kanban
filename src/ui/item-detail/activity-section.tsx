'use client';

import { useId, useRef, useState, useTransition } from 'react';
import type { Id, Page } from '@/server/contracts';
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
  const [body, setBody] = useState(initial?.body ?? '');
  const [mentions, setMentions] = useState(() => members.filter(({ id }) => initial?.mentionedUserIds.includes(id)));
  const [trigger, setTrigger] = useState<{ start: number; end: number; query: string } | null>(null);
  const [activeOption, setActiveOption] = useState(-1);
  const candidates = trigger
    ? members
        .filter((member) => member.active && member.displayName.toLocaleLowerCase().includes(trigger.query))
        .slice(0, 8)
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

  function selectMention(member: ProjectMember) {
    if (!trigger) return;
    const insert = `@${member.displayName} `;
    setBody(body.slice(0, trigger.start) + insert + body.slice(trigger.end));
    setMentions((current) => [...current.filter(({ id }) => id !== member.id), member]);
    setTrigger(null);
    const cursor = trigger.start + insert.length;
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(cursor, cursor);
    });
  }

  return (
    <form
      className="item-comment-form"
      onSubmit={(event) => {
        event.preventDefault();
        const pattern = mentionPattern(mentions);
        const handles = new Set(pattern ? Array.from(body.matchAll(pattern), ([handle]) => handle) : []);
        onSubmit({
          body,
          mentionedUserIds: mentions.filter(({ displayName }) => handles.has(`@${displayName}`)).map(({ id }) => id),
        });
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
            setBody(value);
            setTriggerAt(value, selectionStart);
          }}
          onClick={(event) => setTriggerAt(body, event.currentTarget.selectionStart)}
          onBlur={() => setTrigger(null)}
          onKeyDown={(event) => {
            if (!candidates.length || event.nativeEvent.isComposing) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const step = event.key === 'ArrowDown' ? 1 : -1;
              setActiveOption((index) =>
                index < 0
                  ? step === 1
                    ? 0
                    : candidates.length - 1
                  : (index + step + candidates.length) % candidates.length,
              );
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
          <ul role="listbox" id={listId} aria-label="可提及的项目成员" className="item-mention-options">
            {candidates.map((member, index) => (
              <li
                key={member.id}
                id={optionId(member)}
                role="option"
                aria-selected={activeOption === index}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => selectMention(member)}
              >
                {member.displayName}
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
  const [more, setMore] = useState<Page<WorkItemComment>>();
  const [changes, setChanges] = useState<Record<Id, WorkItemComment | null>>({});
  const [editing, setEditing] = useState<Id | null>(null);
  const [composerVersion, setComposerVersion] = useState(0);
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  const byId = new Map((more?.items ?? []).map((comment) => [comment.id, comment]));
  for (const comment of comments) byId.set(comment.id, comment);
  for (const [id, comment] of Object.entries(changes)) {
    if (comment === null) byId.delete(id);
    else if ((byId.get(id)?.updatedAt ?? '') <= comment.updatedAt) byId.set(id, comment);
  }
  const nextCursor = more ? more.nextCursor : commentsNextCursor;
  const entries: TimelineEntry[] = [];
  if (filter !== 'events') {
    for (const comment of byId.values()) entries.push({ kind: 'comment', date: comment.createdAt, comment });
  }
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
    ['comments', `评论 (${byId.size})`],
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
          <ol className="item-timeline">
            {entries.map((entry) => {
              if (entry.kind === 'event') {
                const { event } = entry;
                return (
                  <li key={`event-${event.id}`} className="item-timeline-event">
                    <p>
                      <strong>{event.actorName}</strong> {describeEvent(event)}
                    </p>
                    <LocalTime value={event.occurredAt} />
                  </li>
                );
              }

              const { comment } = entry;
              const canEdit = !readOnly && (comment.author.id === currentUserId || isProjectAdmin);
              return (
                <li key={`comment-${comment.id}`} className="item-timeline-comment">
                  <div className="item-comment-meta">
                    <strong>{comment.author.displayName}</strong>
                    <LocalTime value={comment.createdAt} />
                  </div>
                  {canEdit && editing === comment.id ? (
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
                      {canEdit && (
                        <div className="item-collaboration-controls">
                          <button
                            type="button"
                            className="ws-btn"
                            disabled={pending}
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
        ) : (
          <p className="item-collaboration-empty">{filter === 'comments' ? '暂无评论' : '暂无操作记录'}</p>
        )}
        {nextCursor && filter !== 'events' && (
          <button
            type="button"
            className="ws-btn item-load-comments"
            disabled={pending}
            onClick={() =>
              run(
                () => loadMoreCommentsAction(projectId, itemId, nextCursor),
                (page) =>
                  setMore((current) => ({
                    items: [...(current?.items ?? []), ...page.items],
                    nextCursor: page.nextCursor,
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
