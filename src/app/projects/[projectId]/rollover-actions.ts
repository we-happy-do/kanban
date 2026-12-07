'use server';

import { revalidatePath } from 'next/cache';
import { DomainError, type ErrorCode, type Id } from '@/shared/contracts';
import {
  getRolloverPreview,
  rolloverIteration,
  type RolloverInput,
  type RolloverPreview,
  type RolloverResult,
} from '@/server/work-items/rollover';
import { requirePageActor, requireSameOrigin } from '../../login/session';

const rolloverErrorText: Record<ErrorCode, string> = {
  forbidden: '仅项目管理员可执行迭代结转。',
  not_found: '迭代或部分所选工作项不存在，请刷新后重试。',
  conflict: '迭代或部分工作项已被修改（如已完成、迁移或归档），未执行结转，请刷新后重试。',
  invalid: '结转参数无效，请检查所选工作项、目标迭代与日期。',
  unauthenticated: '请先登录。',
};

function mapRolloverError(error: DomainError): string {
  if ((error.code === 'invalid' || error.code === 'conflict') && error.message !== error.code) {
    return error.message;
  }
  return rolloverErrorText[error.code];
}

export async function loadRolloverPreviewAction(
  projectId: Id,
  sourceIterationId: Id,
): Promise<{ ok: true; data: RolloverPreview } | { ok: false; error: string }> {
  const actor = await requirePageActor();
  try {
    await requireSameOrigin();
    const data = await getRolloverPreview(actor, projectId, sourceIterationId);
    return { ok: true, data };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { ok: false, error: mapRolloverError(error) };
  }
}

export async function executeRolloverAction(
  projectId: Id,
  input: RolloverInput,
): Promise<{ ok: true; data: RolloverResult } | { ok: false; error: string }> {
  const actor = await requirePageActor();
  try {
    await requireSameOrigin();
    if (!input || typeof input !== 'object') throw new DomainError('invalid');
    const data = await rolloverIteration(actor, projectId, input);
    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/settings`);
    revalidatePath(`/projects/${projectId}/stats`);
    revalidatePath(`/projects/${projectId}/changes`);
    return { ok: true, data };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { ok: false, error: mapRolloverError(error) };
  }
}
