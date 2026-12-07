'use server';

import { revalidatePath } from 'next/cache';
import { requirePageActor, requireSameOrigin } from '@/app/login/session';
import { DomainError, type Actor, type ErrorCode, type Id } from '@/shared/contracts';
import {
  addChecklistItem,
  createComment,
  deleteChecklistItem,
  deleteComment,
  listItemChecklists,
  listItemComments,
  reorderChecklistItem,
  reorderChecklists,
  updateChecklistItem,
  updateComment,
} from '@/server/work-items/comments';

export type CollaborationResult<T> = { ok: true; data: T } | { ok: false; error: string };

const errors: Record<ErrorCode, string> = {
  invalid: '输入无效，请检查内容后重试。',
  not_found: '工作项或协作记录不存在或不可见。',
  conflict: '工作项已归档，无法修改评论或验收清单。',
  forbidden: '无权进行此操作。',
  unauthenticated: '请先登录。',
};

async function withActor<T>(run: (actor: Actor) => Promise<T>): Promise<CollaborationResult<T>> {
  const actor = await requirePageActor();
  try {
    await requireSameOrigin();
    return { ok: true, data: await run(actor) };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { ok: false, error: errors[error.code] };
  }
}

async function mutate<T>(projectId: Id, itemId: Id, run: (actor: Actor) => Promise<T>) {
  return withActor(async (actor) => {
    const data = await run(actor);
    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/items/${itemId}`);
    return data;
  });
}

export async function createCommentAction(projectId: Id, itemId: Id, input: Parameters<typeof createComment>[3]) {
  return mutate(projectId, itemId, (actor) => createComment(actor, projectId, itemId, input));
}

export async function updateCommentAction(
  projectId: Id,
  itemId: Id,
  commentId: Id,
  input: Parameters<typeof updateComment>[4],
) {
  return mutate(projectId, itemId, (actor) => updateComment(actor, projectId, itemId, commentId, input));
}

export async function deleteCommentAction(projectId: Id, itemId: Id, commentId: Id) {
  return mutate(projectId, itemId, async (actor) => {
    await deleteComment(actor, projectId, itemId, commentId);
    return null;
  });
}

export async function loadMoreCommentsAction(projectId: Id, itemId: Id, cursor: string) {
  return withActor((actor) => listItemComments(actor, projectId, itemId, { cursor }));
}

async function mutateChecklist(projectId: Id, itemId: Id, run: (actor: Actor) => Promise<unknown>) {
  return mutate(projectId, itemId, async (actor) => {
    await run(actor);
    return listItemChecklists(actor, projectId, itemId);
  });
}

export async function addChecklistAction(projectId: Id, itemId: Id, title: string) {
  return mutateChecklist(projectId, itemId, (actor) => addChecklistItem(actor, projectId, itemId, { title }));
}

export async function updateChecklistAction(
  projectId: Id,
  itemId: Id,
  checklistId: Id,
  patch: Parameters<typeof updateChecklistItem>[4],
) {
  return mutateChecklist(projectId, itemId, (actor) =>
    updateChecklistItem(actor, projectId, itemId, checklistId, patch),
  );
}

export async function reorderChecklistAction(projectId: Id, itemId: Id, checklistId: Id, direction: 'up' | 'down') {
  return mutateChecklist(projectId, itemId, (actor) =>
    reorderChecklistItem(actor, projectId, itemId, checklistId, direction),
  );
}

export async function reorderChecklistsAction(projectId: Id, itemId: Id, orderedIds: Id[]) {
  return mutate(projectId, itemId, (actor) => reorderChecklists(actor, projectId, itemId, orderedIds));
}

export async function deleteChecklistAction(projectId: Id, itemId: Id, checklistId: Id) {
  return mutateChecklist(projectId, itemId, (actor) => deleteChecklistItem(actor, projectId, itemId, checklistId));
}
