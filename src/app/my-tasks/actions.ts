'use server';

import { revalidatePath } from 'next/cache';
import { DomainError, idSchema, parse, type ErrorCode, type Id } from '@/shared/contracts';
import { archiveItem, editItem, restoreItem } from '@/server/work-items/commands';
import { loadItemDetailPayload, type ItemDetailPayload } from '@/server/work-items/detail';
import { updateMyTaskStatus } from '@/server/work-items/my-tasks';
import type { WorkItem, WorkItemEditPatch } from '@/server/work-items/types';
import { requirePageActor, requireSameOrigin } from '../login/session';

const statusErrorText: Record<ErrorCode, string> = {
  conflict: '工作项已变更、被转派或所在迭代已归档，请刷新后重试。',
  not_found: '工作项不存在或已无权查看。',
  forbidden: '无权修改此工作项状态。',
  unauthenticated: '请先登录。',
  invalid: '无法修改状态，请检查目标状态。',
};

const saveErrorText: Record<ErrorCode, string> = {
  conflict: '工作项已更改，请检查当前版本后重试。',
  not_found: '工作项不存在或已无权查看。',
  forbidden: '无权编辑此工作项。',
  unauthenticated: '请先登录。',
  invalid: '无法保存，请检查字段或选择有效状态与负责人。',
};

const archiveErrorText: Record<ErrorCode, string> = {
  conflict: '工作项已更改，请刷新后重试。',
  not_found: '工作项不存在或已无权查看。',
  forbidden: '无权操作此工作项。',
  unauthenticated: '请先登录。',
  invalid: '请选择启用的恢复状态后再恢复。',
};

export async function updateMyTaskStatusAction(
  projectId: Id,
  itemId: Id,
  version: number,
  statusId: Id,
): Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }> {
  const actor = await requirePageActor();
  try {
    await requireSameOrigin();
    const item = await updateMyTaskStatus(actor, projectId, itemId, version, parse(idSchema, statusId));
    revalidatePath('/my-tasks');
    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/items/${itemId}`);
    return { ok: true, item };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    if ((error.code === 'invalid' || error.code === 'conflict') && error.message !== error.code) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: statusErrorText[error.code] };
  }
}

export async function getMyTaskDetailAction(
  projectId: Id,
  itemId: Id,
): Promise<{ ok: true; data: ItemDetailPayload } | { ok: false; code: ErrorCode }> {
  const actor = await requirePageActor();
  try {
    await requireSameOrigin();
    return { ok: true, data: await loadItemDetailPayload(actor, projectId, itemId) };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { ok: false, code: error.code };
  }
}

export async function saveMyTaskDetailAction(
  projectId: Id,
  itemId: Id,
  version: number,
  raw: WorkItemEditPatch,
): Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }> {
  const actor = await requirePageActor();
  try {
    await requireSameOrigin();
    if (!raw || typeof raw !== 'object') throw new DomainError('invalid');
    const item = await editItem(actor, projectId, itemId, version, raw);
    revalidatePath('/my-tasks');
    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/items/${itemId}`);
    return { ok: true, item };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    if ((error.code === 'invalid' || error.code === 'conflict') && error.message !== error.code) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: saveErrorText[error.code] };
  }
}

export async function changeMyTaskArchiveAction(
  projectId: Id,
  itemId: Id,
  version: number,
  restore: boolean,
  statusId?: Id,
): Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }> {
  const actor = await requirePageActor();
  try {
    await requireSameOrigin();
    const item = restore
      ? await restoreItem(actor, projectId, itemId, version, statusId || undefined)
      : await archiveItem(actor, projectId, itemId, version);
    revalidatePath('/my-tasks');
    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/items/${itemId}`);
    return { ok: true, item };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    if (error.code === 'invalid' && error.message !== error.code) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: archiveErrorText[error.code] };
  }
}
