'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { parse, type ErrorCode, type Id } from '@/shared/contracts';
import type { WorkItem } from '@/shared/work-item-types';
import { editItem } from '@/server/work-items/commands';
import { withProtectedAction } from './session';

const scheduleDatesSchema = z.strictObject({
  startDate: z.iso.date().nullable(),
  dueDate: z.iso.date().nullable(),
});

const scheduleErrorText: Record<ErrorCode, string> = {
  conflict: '工作项或项目状态已变更，请刷新后重试。',
  not_found: '工作项不存在或已无权查看。',
  forbidden: '无权编辑此工作项排期。',
  unauthenticated: '请先登录。',
  invalid: '排期日期无效，请检查后重试。',
};

/**
 * Updates `startDate` / `dueDate` for a work item from the timeline view using optimistic `version` locking.
 */
export async function updateTimelineScheduleAction(
  projectId: Id,
  itemId: Id,
  version: number,
  dates: { startDate: string | null; dueDate: string | null },
): Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      const parsed = parse(scheduleDatesSchema, dates);
      const item = await editItem(actor, projectId, itemId, version, {
        startDate: parsed.startDate,
        dueDate: parsed.dueDate,
      });
      revalidatePath(`/projects/${projectId}`);
      revalidatePath(`/projects/${projectId}/stats`);
      revalidatePath('/workload');
      revalidatePath('/my-tasks');
      return { ok: true, item };
    },
    (error) => {
      if ((error.code === 'invalid' || error.code === 'conflict') && error.message !== error.code) {
        return { ok: false, error: error.message };
      }
      return { ok: false, error: scheduleErrorText[error.code] };
    },
  );
}
