'use client';

import type { ReactNode } from 'react';
import { parseSameProjectAttachmentUrl } from '@/shared/attachments';
import type { Id } from '@/shared/contracts';
import type { ProjectMember } from '@/server/projects/access';
import type { WorkItemComment } from '@/server/work-items/comments';
import { AttachmentInlineImage } from './safe-markdown';

type Mention = Pick<ProjectMember, 'id' | 'displayName'>;

const COMMENT_IMAGE_TOKEN_REGEX =
  /!\[((?:\\.|[^\]\\\n])*)\]\((\/projects\/[0-9a-fA-F-]{36}\/attachments\/[0-9a-fA-F-]{36})\)/g;

export function mentionPattern(mentions: Mention[]) {
  const names = [...new Set(mentions.map(({ displayName }) => `@${displayName}`))]
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return names.length ? new RegExp(`(${names.join('|')})(?=$|[\\s\\p{P}\\p{S}])`, 'gu') : null;
}

type CommentSegment = { kind: 'text'; text: string } | { kind: 'image'; src: string; alt: string };

function splitCommentSegments(body: string, projectId: Id): CommentSegment[] {
  const segments: CommentSegment[] = [];
  let textBuffer = '';
  let lastIndex = 0;

  const flushText = () => {
    if (!textBuffer) return;
    segments.push({ kind: 'text', text: textBuffer });
    textBuffer = '';
  };

  for (const match of body.matchAll(COMMENT_IMAGE_TOKEN_REGEX)) {
    const index = match.index ?? 0;
    textBuffer += body.slice(lastIndex, index);
    const [, rawAlt, url] = match;
    if (parseSameProjectAttachmentUrl(url, projectId) !== null) {
      flushText();
      segments.push({
        kind: 'image',
        src: url,
        alt: rawAlt.replace(/\\([\\[\]()])/g, '$1'),
      });
    } else {
      textBuffer += match[0];
    }
    lastIndex = index + match[0].length;
  }

  textBuffer += body.slice(lastIndex);
  flushText();
  return segments;
}

function renderTextWithMentions(text: string, pattern: RegExp | null, keyPrefix: string): ReactNode {
  if (!pattern) return text;
  return text.split(pattern).map((part, index) =>
    index % 2 ? (
      <span key={`${keyPrefix}-${index}`} className="item-comment-mention">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

export function CommentBody({
  projectId,
  comment,
  members,
  onPreviewImage,
}: {
  projectId: Id;
  comment: WorkItemComment;
  members: ProjectMember[];
  onPreviewImage?: (image: { src: string; alt: string }) => void;
}) {
  const pattern = mentionPattern(members.filter(({ id }) => comment.mentionedUserIds.includes(id)));
  const segments = splitCommentSegments(comment.body, projectId);

  return (
    <p className="item-comment-body">
      {segments.map((segment, index) =>
        segment.kind === 'image' ? (
          <AttachmentInlineImage
            key={`img-${index}`}
            src={segment.src}
            alt={segment.alt}
            compact
            onPreviewImage={onPreviewImage}
          />
        ) : (
          renderTextWithMentions(segment.text, pattern, `seg-${index}`)
        ),
      )}
    </p>
  );
}
