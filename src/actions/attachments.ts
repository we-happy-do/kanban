'use server';

import { revalidatePath } from 'next/cache';
import type { DomainError, ErrorCode, Id } from '@/shared/contracts';
import { deleteItemAttachment } from '@/server/work-items/attachments';
import { withProtectedAction } from './session';

const fallbackErrors: Record<ErrorCode, string> = {
  invalid: '请求参数无效，请检查后重试。',
  not_found: '附件或工作项不存在或不可见。',
  forbidden: '无权删除此附件。',
  unauthenticated: '请先登录。',
  conflict: '工作项或项目已归档，无法删除附件。',
};

function formatDomainError(error: DomainError): string {
  if (error.message && error.message !== error.code) {
    return error.message;
  }
  return fallbackErrors[error.code];
}

export async function deleteAttachmentAction(
  projectId: Id,
  itemId: Id,
  attachmentId: Id,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      await deleteItemAttachment(actor, projectId, itemId, attachmentId);
      revalidatePath(`/projects/${projectId}`);
      revalidatePath(`/projects/${projectId}/items/${itemId}`);
      return { ok: true };
    },
    (error) => ({ ok: false, error: formatDomainError(error) }),
  );
}
