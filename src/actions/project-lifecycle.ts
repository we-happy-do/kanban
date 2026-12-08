'use server';

import { revalidatePath } from 'next/cache';
import { type ErrorCode, type Id, type ItemType } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import { updateWorkspaceProjectAdmin } from '@/server/accounts/admin';
import type { ProjectRef } from '@/server/projects/access';
import { setProjectFavorite } from '@/server/projects/favorites';
import { saveProjectItemTemplate } from '@/server/projects/item-templates';
import {
  deleteProject,
  getProjectDeletionSummary,
  setProjectArchived,
  updateProjectProfile,
  type ProjectDeletionSummary,
  type ProjectProfileInput,
} from '@/server/projects/lifecycle';
import { withProtectedAction } from './session';

const fallbackErrors: Record<ErrorCode, string> = {
  invalid: '输入无效，请检查后重试。',
  not_found: '项目或目标账户不存在或不可见。',
  forbidden: '无权执行此操作。',
  unauthenticated: '请先登录。',
  conflict: '操作冲突，请刷新后重试。',
};

function formatDomainError(error: { code: ErrorCode; message: string }): string {
  if (error.message && error.message !== error.code) {
    return error.message;
  }
  return fallbackErrors[error.code];
}

function revalidateProjectSurfaces(projectId: Id) {
  revalidatePath('/admin');
  revalidatePath('/projects');
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/settings`);
  revalidatePath(`/projects/${projectId}/settings/tokens`);
  revalidatePath('/my-tasks');
  revalidatePath('/workload');
}

export async function updateProjectProfileAction(
  projectId: Id,
  input: ProjectProfileInput,
): Promise<{ ok: true; project: ProjectRef } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      const project = await updateProjectProfile(actor, projectId, input);
      revalidateProjectSurfaces(projectId);
      return { ok: true, project };
    },
    (error) => ({ ok: false, error: formatDomainError(error) }),
  );
}

export async function setProjectArchivedAction(
  projectId: Id,
  archived: boolean,
): Promise<{ ok: true; project: ProjectRef } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      const project = await setProjectArchived(actor, projectId, archived);
      revalidateProjectSurfaces(projectId);
      return { ok: true, project };
    },
    (error) => ({ ok: false, error: formatDomainError(error) }),
  );
}

export async function loadProjectDeletionSummaryAction(
  projectId: Id,
): Promise<{ ok: true; data: ProjectDeletionSummary } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => ({ ok: true, data: await getProjectDeletionSummary(actor, projectId) }),
    (error) => ({ ok: false, error: formatDomainError(error) }),
  );
}

export async function deleteProjectAction(
  projectId: Id,
  confirmCode: string,
): Promise<{ ok: true; deleted: { id: Id; code: string; name: string } } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      const deleted = await deleteProject(actor, projectId, confirmCode);
      revalidateProjectSurfaces(projectId);
      return { ok: true, deleted };
    },
    (error) => ({ ok: false, error: formatDomainError(error) }),
  );
}

export async function toggleProjectFavoriteAction(
  projectId: Id,
  favorite: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      await setProjectFavorite(actor, projectId, favorite);
      revalidatePath('/projects');
      return { ok: true };
    },
    (error) => ({ ok: false, error: formatDomainError(error) }),
  );
}

export async function updateWorkspaceProjectAdminAction(
  projectId: Id,
  userId: Id,
  targetRole: 'member' | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      await updateWorkspaceProjectAdmin(actor, projectId, userId, targetRole);
      revalidatePath('/admin');
      revalidatePath('/projects');
      revalidatePath(`/projects/${projectId}`);
      revalidatePath(`/projects/${projectId}/settings`);
      return { ok: true };
    },
    (error) => ({ ok: false, error: formatDomainError(error) }),
  );
}

export async function saveProjectItemTemplateAction(
  projectId: Id,
  itemType: ItemType,
  templateMarkdown: string,
): Promise<{ ok: true; templates: ProjectItemTemplatesMap } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      const templates = await saveProjectItemTemplate(actor, projectId, itemType, templateMarkdown);
      revalidatePath(`/projects/${projectId}`);
      revalidatePath(`/projects/${projectId}/settings`);
      return { ok: true, templates };
    },
    (error) => ({ ok: false, error: formatDomainError(error) }),
  );
}
