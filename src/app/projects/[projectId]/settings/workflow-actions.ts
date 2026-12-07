'use server';

import { revalidatePath } from 'next/cache';
import { requirePageActor, requireSameOrigin } from '@/app/login/session';
import { DomainError, type Id, type ItemType } from '@/shared/contracts';
import {
  applyWorkflowTemplate,
  deleteWorkflowTemplate,
  previewApplyWorkflowTemplate,
  saveWorkflowTemplate,
  updateWorkflowTemplate,
} from '@/server/work-items/templates';
import { saveWorkflowRules, setTypeDefaultStatus } from '@/server/work-items/workflows';

type PageActor = Awaited<ReturnType<typeof requirePageActor>>;
export type WorkflowActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function execute<T>(
  projectId: Id,
  operation: (actor: PageActor) => Promise<T>,
  write = true,
): Promise<WorkflowActionResult<T>> {
  const actor = await requirePageActor();
  try {
    await requireSameOrigin();
    const data = await operation(actor);
    if (write) {
      revalidatePath(`/projects/${projectId}`);
      revalidatePath(`/projects/${projectId}/settings`);
      revalidatePath('/admin');
    }
    return { ok: true, data };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    const messages = {
      invalid: '请检查流程配置。',
      forbidden: '无权管理此流程配置。',
      not_found: '项目、状态或流程模板不存在或不可见。',
      conflict: '流程配置存在冲突，请刷新后重试。',
      unauthenticated: '请先登录。',
    };
    return { ok: false, error: error.message === error.code ? messages[error.code] : error.message };
  }
}

export async function setTypeDefaultAction(projectId: Id, type: ItemType, statusId: Id) {
  return execute(projectId, (actor) => setTypeDefaultStatus(actor, projectId, type, statusId));
}

export async function saveWorkflowRulesAction(
  projectId: Id,
  type: ItemType,
  input: Parameters<typeof saveWorkflowRules>[3],
) {
  return execute(projectId, (actor) => saveWorkflowRules(actor, projectId, type, input));
}

export async function previewTemplateAction(projectId: Id, templateId: Id) {
  return execute(projectId, (actor) => previewApplyWorkflowTemplate(actor, projectId, templateId), false);
}

export async function applyTemplateAction(projectId: Id, templateId: Id) {
  return execute(projectId, (actor) => applyWorkflowTemplate(actor, projectId, templateId));
}

export async function saveTemplateAction(projectId: Id, form: FormData) {
  return execute(projectId, (actor) =>
    saveWorkflowTemplate(actor, projectId, {
      name: String(form.get('name') ?? ''),
      description: String(form.get('description') ?? ''),
      shared: form.get('shared') === 'on',
    }),
  );
}

export async function updateTemplateAction(projectId: Id, templateId: Id, form: FormData) {
  return execute(projectId, (actor) =>
    updateWorkflowTemplate(
      actor,
      templateId,
      {
        name: String(form.get('name') ?? ''),
        description: String(form.get('description') ?? ''),
      },
      projectId,
    ),
  );
}

export async function deleteTemplateAction(projectId: Id, templateId: Id) {
  return execute(projectId, (actor) => deleteWorkflowTemplate(actor, templateId, projectId));
}
