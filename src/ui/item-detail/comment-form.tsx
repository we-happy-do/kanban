'use client';

import { ImagePlus } from 'lucide-react';
import { useId, useRef, useState, type ChangeEvent } from 'react';
import { formatMarkdownImageInsert, type WorkItemAttachment } from '@/shared/attachments';
import type { Id } from '@/shared/contracts';
import type { ProjectMember } from '@/server/projects/access';
import type { WorkItemComment } from '@/server/work-items/comments';
import { useLocale } from '@/ui/i18n/locale-context';
import { extractClipboardImages, insertTextAtSelection, uploadItemAttachment } from './attachment-upload';
import { mentionPattern } from './comment-body';
import { detailCommentSource, useDetailEditState } from './detail-navigation';

export type CommentInput = { body: string; mentionedUserIds: Id[] };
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

/**
 * Comment composer supporting @mentions, clipboard image paste, and inline image upload button.
 */
export function CommentForm({
  projectId,
  itemId,
  members,
  initial,
  pending,
  onSubmit,
  onCancel,
  onAttachmentUploaded,
}: {
  projectId: Id;
  itemId: Id;
  members: ProjectMember[];
  initial?: WorkItemComment;
  pending: boolean;
  onSubmit: (input: CommentInput) => void;
  onCancel?: () => void;
  onAttachmentUploaded?: (attachment: WorkItemAttachment) => void;
}) {
  const { t } = useLocale();
  const id = useId();
  const listId = `${id}-mentions`;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const uploadQueueRef = useRef(Promise.resolve());
  const [submitted, setSubmitted] = useState(false);
  const [prevPending, setPrevPending] = useState(pending);
  const [submitFailed, setSubmitFailed] = useState(false);
  const [baseline] = useState(() => initialDraft(members, initial));
  const [{ body, mentions }, setDraft] = useState<CommentDraft>(baseline);
  const [trigger, setTrigger] = useState<{ start: number; end: number; query: string } | null>(null);
  const [activeOption, setActiveOption] = useState(-1);
  const [activeUploads, setActiveUploads] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const uploadingImage = activeUploads > 0;
  if (prevPending !== pending) {
    setPrevPending(pending);
    if (pending) setSubmitFailed(false);
    else if (submitted) {
      setSubmitted(false);
      setSubmitFailed(true);
    }
  }
  const isDraftDirty =
    uploadingImage ||
    body !== baseline.body ||
    mentions.length !== baseline.mentions.length ||
    mentions.some(
      (mention, index) =>
        mention.id !== baseline.mentions[index]?.id ||
        mention.start !== baseline.mentions[index]?.start ||
        mention.end !== baseline.mentions[index]?.end,
    );
  const isSaving = pending && submitted;
  useDetailEditState(
    detailCommentSource(projectId, itemId, initial?.id),
    isSaving ? 'saving' : isDraftDirty ? 'dirty' : 'clean',
    submitFailed,
  );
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
    return t('dtl.cmt.memberLabel', { name: member.displayName, id: member.id.slice(0, length) });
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

  function uploadCommentImages(files: File[]) {
    if (pending || files.length === 0) return;
    setUploadError('');
    setActiveUploads((count) => count + 1);
    const task = uploadQueueRef.current.then(async () => {
      const snippets: string[] = [];
      const errors: string[] = [];
      try {
        for (const file of files) {
          const result = await uploadItemAttachment(projectId, itemId, file, t);
          if (!result.ok) {
            errors.push(
              files.length === 1 ? result.error : t('dtl.fileError', { name: file.name, error: result.error }),
            );
            continue;
          }
          onAttachmentUploaded?.(result.attachment);
          snippets.push(formatMarkdownImageInsert(result.attachment.filename, result.attachment.url));
        }
        if (snippets.length > 0) {
          const insertText = snippets.join(' ');
          const el = inputRef.current;
          const rawStart = el?.selectionStart;
          const rawEnd = el?.selectionEnd;
          let nextCursor = 0;
          setDraft((current) => {
            const safeStart = Math.min(rawStart ?? current.body.length, current.body.length);
            const safeEnd = Math.min(Math.max(safeStart, rawEnd ?? safeStart), current.body.length);
            const inserted = insertTextAtSelection(current.body, insertText, safeStart, safeEnd);
            nextCursor = inserted.cursor;
            return updateDraft(current, inserted.value, inserted.cursor);
          });
          setTrigger(null);
          requestAnimationFrame(() => {
            inputRef.current?.focus();
            inputRef.current?.setSelectionRange(nextCursor, nextCursor);
          });
        }
        if (errors.length > 0) {
          setUploadError(errors.join(t('dtl.errorSeparator')));
        }
      } finally {
        setActiveUploads((count) => Math.max(0, count - 1));
      }
    });
    uploadQueueRef.current = task.catch(() => {});
  }

  function handleImageSelect(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.currentTarget.files ? Array.from(event.currentTarget.files) : [];
    event.currentTarget.value = '';
    if (uploadingImage) return;
    void uploadCommentImages(selected);
  }

  return (
    <form
      className="item-comment-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending || uploadingImage) return;
        setSubmitted(true);
        const ordered = mentions.toSorted((a, b) => a.start - b.start);
        onSubmit({ body, mentionedUserIds: [...new Set(ordered.map(({ id }) => id))] });
      }}
    >
      <label className="app-label" htmlFor={id}>
        {initial ? t('dtl.cmt.edit') : t('dtl.cmt.post')}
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
          placeholder={t('dtl.cmt.placeholder')}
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
          onPaste={(event) => {
            const images = extractClipboardImages(event.clipboardData);
            if (images.length === 0) return;
            event.preventDefault();
            void uploadCommentImages(images);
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
              event.stopPropagation();
              event.nativeEvent.stopImmediatePropagation();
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
          <ul
            ref={listRef}
            role="listbox"
            id={listId}
            aria-label={t('dtl.cmt.mentionsAria')}
            className="item-mention-options"
          >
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
      {uploadingImage && (
        <span aria-live="polite" className="text-xs font-medium text-[var(--ws-primary)]">
          {t('dtl.desc.uploading')}
        </span>
      )}
      {uploadError && (
        <p role="alert" className="ws-alert m-0">
          {uploadError}
        </p>
      )}
      <div className="item-collaboration-controls item-comment-form-actions">
        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          aria-label={t('dtl.cmt.pickImageAria')}
          disabled={pending || uploadingImage}
          onChange={handleImageSelect}
        />
        <button
          type="button"
          className="ws-btn mr-auto"
          disabled={pending || uploadingImage}
          onClick={() => imageInputRef.current?.click()}
        >
          <ImagePlus className="size-3.5" aria-hidden="true" />
          {t('dtl.cmt.insertImage')}
        </button>
        {onCancel && (
          <button type="button" className="ws-btn" disabled={pending || uploadingImage} onClick={onCancel}>
            {t('dtl.cancel')}
          </button>
        )}
        <button type="submit" className="ws-btn ws-btn-primary" disabled={pending || uploadingImage || !body.trim()}>
          {initial ? t('dtl.cmt.save') : t('dtl.cmt.post')}
        </button>
      </div>
    </form>
  );
}
