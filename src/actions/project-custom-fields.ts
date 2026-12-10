'use server';

import { revalidatePath } from 'next/cache';
import type { Id, StatusColor } from '@/shared/contracts';
import type { BuiltinRequiredFieldKey } from '@/shared/work-item-types';
import {
  reorderCustomField,
  reorderCustomFields,
  saveCustomField,
  saveRequiredBuiltinFields,
} from '@/server/work-items/custom-fields';
import type { CustomFieldDef, CustomFieldType } from '@/server/work-items/types';
import { withProtectedAction, type UserActor } from './session';

export type CustomFieldActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

export type SaveCustomFieldInput = {
  id?: Id;
  name: string;
  fieldType?: CustomFieldType;
  options?: Array<{ id?: Id; label: string; color?: StatusColor | null; enabled?: boolean }>;
  showInTable?: boolean;
  showInBoard?: boolean;
  enabled?: boolean;
  required?: boolean;
};

async function execute<T>(
  projectId: Id,
  operation: (actor: UserActor) => Promise<T>,
): Promise<CustomFieldActionResult<T>> {
  return withProtectedAction(
    async (actor) => {
      const data = await operation(actor);
      revalidatePath(`/projects/${projectId}`);
      revalidatePath(`/projects/${projectId}/settings`);
      return { ok: true, data };
    },
    (error) => {
      const messages = {
        invalid: '请检查自定义字段名称、类型和选项配置。',
        forbidden: '无项目管理员权限，无法管理自定义字段。',
        not_found: '项目或自定义字段不存在或不可见。',
        conflict: '自定义字段配置存在冲突，请检查启用数量上限后重试。',
        unauthenticated: '请先登录。',
      };
      return { ok: false, error: error.message === error.code ? messages[error.code] : error.message };
    },
  );
}

export async function saveCustomFieldAction(
  projectId: Id,
  input: SaveCustomFieldInput,
): Promise<CustomFieldActionResult<CustomFieldDef>> {
  return execute(projectId, (actor) => saveCustomField(actor, projectId, input));
}

export async function reorderCustomFieldAction(
  projectId: Id,
  fieldId: Id,
  direction: 'up' | 'down',
): Promise<CustomFieldActionResult<void>> {
  return execute(projectId, (actor) => reorderCustomField(actor, projectId, fieldId, direction));
}

export async function reorderCustomFieldsAction(
  projectId: Id,
  orderedIds: Id[],
): Promise<CustomFieldActionResult<CustomFieldDef[]>> {
  return execute(projectId, (actor) => reorderCustomFields(actor, projectId, orderedIds));
}

export async function saveRequiredBuiltinFieldsAction(
  projectId: Id,
  fields: BuiltinRequiredFieldKey[],
): Promise<CustomFieldActionResult<BuiltinRequiredFieldKey[]>> {
  return execute(projectId, (actor) => saveRequiredBuiltinFields(actor, projectId, fields));
}
