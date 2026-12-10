'use server';

import { revalidatePath } from 'next/cache';
import { parse, type DomainError, type ErrorCode, type Id } from '@/shared/contracts';
import {
  createWorkItemLinkSchema,
  deleteWorkItemLinkSchema,
  type CreateWorkItemLinkInput,
  type DeleteWorkItemLinkInput,
  type LinkCandidate,
  type WorkItemLinkDirection,
  type WorkItemLinkItem,
} from '@/shared/work-item-links';
import { createWorkItemLink, deleteWorkItemLink, listLinkCandidates } from '@/server/work-items/links';
import { withProtectedAction } from './session';

export type SearchLinkCandidatesInput = {
  itemId: Id;
  direction: WorkItemLinkDirection;
  search?: string;
  cursor?: string;
};

const fallbackErrors: Record<ErrorCode, string> = {
  invalid: '请求参数无效，请检查后重试。',
  not_found: '工作项或关联记录不存在或不可见。',
  forbidden: '无权操作工作项关联。',
  unauthenticated: '请先登录。',
  conflict: '操作冲突，请刷新后重试。',
};

function formatDomainError(error: DomainError): string {
  if (error.message && error.message !== error.code) {
    return error.message;
  }
  return fallbackErrors[error.code];
}

export async function searchLinkCandidatesAction(
  projectId: Id,
  raw: SearchLinkCandidatesInput,
): Promise<{ ok: true; candidates: LinkCandidate[]; nextCursor: string | null } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      const page = await listLinkCandidates(actor, projectId, raw);
      return { ok: true, candidates: page.items, nextCursor: page.nextCursor };
    },
    (error) => ({
      ok: false,
      error: error.code === 'not_found' ? '项目或工作项不可见。' : formatDomainError(error),
    }),
  );
}

export async function createWorkItemLinkAction(
  projectId: Id,
  raw: CreateWorkItemLinkInput,
): Promise<{ ok: true; link: WorkItemLinkItem } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      const input = parse(createWorkItemLinkSchema, raw);
      const link = await createWorkItemLink(actor, projectId, input);
      revalidatePath(`/projects/${projectId}`);
      revalidatePath(`/projects/${projectId}/items/${input.itemId}`);
      revalidatePath(`/projects/${projectId}/items/${link.target.id}`);
      revalidatePath('/my-tasks');
      return { ok: true, link };
    },
    (error) => ({ ok: false, error: formatDomainError(error) }),
  );
}

export async function deleteWorkItemLinkAction(
  projectId: Id,
  raw: DeleteWorkItemLinkInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      const input = parse(deleteWorkItemLinkSchema, raw);
      await deleteWorkItemLink(actor, projectId, input);
      revalidatePath(`/projects/${projectId}`);
      revalidatePath(`/projects/${projectId}/items/${input.itemId}`);
      revalidatePath('/my-tasks');
      return { ok: true };
    },
    (error) => ({ ok: false, error: formatDomainError(error) }),
  );
}
