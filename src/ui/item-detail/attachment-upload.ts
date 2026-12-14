import { ATTACHMENT_MAX_BYTES, type WorkItemAttachment } from '@/shared/attachments';
import type { Id } from '@/shared/contracts';
import { zhT, type DetailT } from './detail-i18n';

export type AttachmentUploadResult = { ok: true; attachment: WorkItemAttachment } | { ok: false; error: string };

/**
 * Validates file size client-side and uploads a single attachment via the multipart Route Handler.
 */
export async function uploadItemAttachment(
  projectId: Id,
  itemId: Id,
  file: File,
  t: DetailT = zhT,
): Promise<AttachmentUploadResult> {
  if (file.size === 0) {
    return { ok: false, error: t('dtl.upload.empty') };
  }
  if (file.size > ATTACHMENT_MAX_BYTES) {
    return { ok: false, error: t('dtl.upload.tooLarge') };
  }

  const formData = new FormData();
  formData.append('file', file);

  let response: Response;
  try {
    response = await fetch(`/projects/${projectId}/items/${itemId}/attachments`, {
      method: 'POST',
      body: formData,
    });
  } catch {
    return { ok: false, error: t('dtl.upload.networkFailed') };
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (
    response.ok &&
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { ok?: unknown }).ok === true &&
    typeof (payload as { attachment?: unknown }).attachment === 'object' &&
    (payload as { attachment?: unknown }).attachment !== null
  ) {
    return { ok: true, attachment: (payload as { attachment: WorkItemAttachment }).attachment };
  }

  const serverError =
    typeof payload === 'object' && payload !== null && typeof (payload as { error?: unknown }).error === 'string'
      ? (payload as { error: string }).error
      : '';
  if (serverError) {
    return { ok: false, error: serverError };
  }
  if (response.status === 413) {
    return { ok: false, error: t('dtl.upload.tooLarge') };
  }
  return { ok: false, error: t('dtl.upload.failed') };
}

/**
 * Extracts image files from clipboard/drag DataTransfer items, falling back to DataTransfer.files.
 */
export function extractClipboardImages(data: DataTransfer | null): File[] {
  if (!data) return [];

  const fromItems: File[] = [];
  if (data.items) {
    for (const item of Array.from(data.items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) fromItems.push(file);
      }
    }
  }
  if (fromItems.length > 0) return fromItems;

  if (!data.files) return [];
  return Array.from(data.files).filter((file) => file.type.startsWith('image/'));
}

/**
 * Extracts all dropped files from a DataTransfer object.
 */
export function extractDroppedFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  if (data.files && data.files.length > 0) {
    return Array.from(data.files);
  }
  const fromItems: File[] = [];
  if (data.items) {
    for (const item of Array.from(data.items)) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) fromItems.push(file);
      }
    }
  }
  return fromItems;
}

export function hasTransferFiles(data: DataTransfer | null): boolean {
  return Boolean(data && Array.from(data.types ?? []).includes('Files'));
}

/**
 * Replaces the [start, end] selection range with `insert` and returns the updated text + caret offset.
 */
export function insertTextAtSelection(
  current: string,
  insert: string,
  start: number,
  end: number,
): { value: string; cursor: number } {
  const from = Math.max(0, Math.min(start, current.length));
  const to = Math.max(from, Math.min(end, current.length));
  return {
    value: current.slice(0, from) + insert + current.slice(to),
    cursor: from + insert.length,
  };
}

/**
 * Wraps Markdown image syntax with newline boundaries so it remains separated from surrounding text.
 */
export function formatDescriptionImageBlock(current: string, markdown: string, start: number, end: number): string {
  const from = Math.max(0, Math.min(start, current.length));
  const to = Math.max(from, Math.min(end, current.length));
  const before = current.slice(0, from);
  const after = current.slice(to);
  const prefix = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
  const suffix = after.length === 0 || !after.startsWith('\n') ? '\n' : '';
  return `${prefix}${markdown}${suffix}`;
}

export function mergeUploadedAttachment(
  items: readonly WorkItemAttachment[],
  attachment: WorkItemAttachment,
): WorkItemAttachment[] {
  return items.some((entry) => entry.id === attachment.id) ? [...items] : [...items, attachment];
}

export function removeAttachmentById(items: readonly WorkItemAttachment[], attachmentId: Id): WorkItemAttachment[] {
  return items.filter((entry) => entry.id !== attachmentId);
}
