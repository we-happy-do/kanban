import type { Id } from '@/shared/contracts';

export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_MAX_COUNT_PER_ITEM = 30;
export const ATTACHMENT_MAX_FILENAME_LENGTH = 200;

export type WorkItemAttachment = {
  id: Id;
  projectId: Id;
  itemId: Id;
  uploadedBy: { id: Id; displayName: string };
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  url: string;
  isImage: boolean;
  createdAt: string;
};

const UUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_REGEX = new RegExp(`^${UUID_PATTERN}$`, 'i');
const SAME_PROJECT_ATTACHMENT_URL_REGEX = new RegExp(
  `^\\/projects\\/(${UUID_PATTERN})\\/attachments\\/(${UUID_PATTERN})$`,
  'i',
);

const INLINE_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export function buildAttachmentUrl(projectId: Id, attachmentId: Id): string {
  return `/projects/${projectId}/attachments/${attachmentId}`;
}

export function parseSameProjectAttachmentUrl(
  rawUrl: string,
  projectId: Id,
): { projectId: Id; attachmentId: Id } | null {
  if (!UUID_REGEX.test(projectId)) return null;
  const match = SAME_PROJECT_ATTACHMENT_URL_REGEX.exec(rawUrl);
  if (!match) return null;
  const [, urlProjectId, attachmentId] = match;
  if (urlProjectId.toLowerCase() !== projectId.toLowerCase()) return null;
  return { projectId: urlProjectId, attachmentId };
}

export function isInlineImageMime(mimeType: string): boolean {
  return INLINE_IMAGE_MIME_TYPES.has(mimeType.trim().toLowerCase());
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

export function formatMarkdownImageInsert(filename: string, url: string): string {
  const escapedAlt = filename
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .replace(/([\\[\]()])/g, '\\$1');
  const safeUrl = url.replace(/[\r\n]/g, '');
  return `![${escapedAlt}](${safeUrl})`;
}
