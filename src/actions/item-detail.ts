'use server';

import type { ErrorCode, Id } from '@/shared/contracts';
import {
  loadItemDetailDynamic,
  type ItemDetailDynamicPayload,
  type ItemDetailSharedContext,
} from '@/server/work-items/detail';
import { withProtectedAction } from './session';

export type { ItemDetailDynamicPayload, ItemDetailSharedContext };

export async function getItemDetailFastAction(
  projectId: Id,
  itemId: Id,
): Promise<{ ok: true; data: ItemDetailDynamicPayload } | { ok: false; code: ErrorCode }> {
  return withProtectedAction(
    async (actor) => ({ ok: true, data: await loadItemDetailDynamic(actor, projectId, itemId) }),
    (error) => ({ ok: false, code: error.code }),
  );
}
