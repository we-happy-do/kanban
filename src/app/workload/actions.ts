'use server';

import { revalidatePath } from 'next/cache';
import { DomainError, type ErrorCode, type Id } from '@/server/contracts';
import { saveCapacityConfig, type SaveCapacityConfigInput } from '@/server/reporting/capacity';
import { archiveItem, editItem, restoreItem } from '@/server/work-items/commands';
import { loadItemDetailPayload, type ItemDetailPayload } from '@/server/work-items/detail';
import type { WorkItem, WorkItemEditPatch } from '@/server/work-items/types';
import { requirePageActor, requireSameOrigin } from '../login/session';

export type { SaveCapacityConfigInput };

const capacityErrorText: Record<ErrorCode, string> = {
  conflict: '容量配置发生冲突，请刷新后重试。',
  not_found: '目标成员不存在或已停用。',
  forbidden: '无权修改所选容量配置。',
  unauthenticated: '请先登录。',
  invalid: '容量数值不合法：月标准须为 0–31、周标准须为 0–7、个人上限须为 0–31（最多两位小数），备注不超过 120 字。',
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

export async function saveCapacityConfigAction(
  input: SaveCapacityConfigInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await requirePageActor();
  try {
    await requireSameOrigin();
    await saveCapacityConfig(actor, input);
    revalidatePath('/workload');
    revalidatePath('/projects', 'layout');
    return { ok: true };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    if ((error.code === 'invalid' || error.code === 'conflict') && error.message !== error.code) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: capacityErrorText[error.code] };
  }
}

export async function getWorkloadItemDetailAction(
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

export async function saveWorkloadItemAction(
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
    revalidatePath('/workload');
    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/stats`);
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

export async function changeWorkloadItemArchiveAction(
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
    revalidatePath('/workload');
    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/stats`);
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
