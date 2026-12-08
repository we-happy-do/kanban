import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { DomainError, parse, postgresText, type Actor, type Id } from '@/shared/contracts';
import { db, transaction } from '../db';
import {
  lockProject,
  lockWorkspace,
  requireProject,
  requireWorkspaceAdmin,
  withProjectWriteTx,
} from '../projects/access';
import { assertWorkflowInvariants, readProjectWorkflowConfig } from './workflows';
import {
  existingStatuses,
  mapTemplate,
  planTemplate,
  templateColumns,
  visibleTemplate,
  workflowTemplateDefSchema,
  writeTemplate,
  type TemplateRow,
  type WorkflowTemplate,
  type TemplateApplyPreview,
} from './template-definition';
export type { WorkflowTemplate, WorkflowTemplateDefinition, TemplateApplyPreview } from './template-definition';
const metadata = z.object({
  name: postgresText.trim().min(1).max(120),
  description: postgresText.trim().max(2000).optional(),
});

export async function listWorkflowTemplates(actor: Actor, projectId?: Id): Promise<WorkflowTemplate[]> {
  if (projectId !== undefined) await requireProject(actor, projectId, 'admin');
  else await requireWorkspaceAdmin(actor);
  return (
    await db.query<TemplateRow>(
      `select ${templateColumns} from workflow_templates
    where project_id is null or project_id=$1 order by is_builtin desc,project_id nulls first,name,id`,
      [projectId ?? null],
    )
  ).rows.map(mapTemplate);
}
export async function saveWorkflowTemplate(
  actor: Actor,
  projectId: Id,
  raw: { name: string; description?: string; shared?: boolean },
): Promise<WorkflowTemplate> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  const input = parse(metadata.extend({ shared: z.boolean().optional() }), raw);
  return transaction(async (c) => {
    if (input.shared) {
      await lockWorkspace(c);
      await requireWorkspaceAdmin(actor, c);
    }
    await lockProject(c, actor, projectId, 'admin');
    const active = (await existingStatuses(c, projectId)).filter((s) => s.enabled);
    if (new Set(active.map((s) => s.name)).size !== active.length)
      throw new DomainError('conflict', '启用的状态存在重名，请先改名再保存模板');
    const config = await readProjectWorkflowConfig(c, projectId);
    const names = new Map(active.map((s) => [s.id, s.name]));
    const definition = parse(workflowTemplateDefSchema, {
      statuses: active,
      typeDefaults: Object.fromEntries(Object.entries(config.typeDefaults).map(([type, id]) => [type, names.get(id)])),
      rules: config.rules,
      transitions: config.transitions.map((e) => ({
        itemType: e.itemType,
        fromName: names.get(e.fromStatusId),
        toName: names.get(e.toStatusId),
      })),
    });
    const {
      rows: [row],
    } = await c.query<TemplateRow>(
      `insert into workflow_templates(id,project_id,created_by,name,description,definition)
      values($1,$2,$3,$4,$5,$6) on conflict(project_id,name) do nothing returning ${templateColumns}`,
      [randomUUID(), input.shared ? null : projectId, actor.userId, input.name, input.description ?? '', definition],
    );
    if (!row) throw new DomainError('conflict', '同一范围内已存在同名模板');
    return mapTemplate(row);
  });
}
async function lockEditableTemplate(c: PoolClient, actor: Actor, templateId: Id, projectId?: Id) {
  if (projectId !== undefined) await requireProject(actor, projectId, 'admin', c);
  else await requireWorkspaceAdmin(actor, c);
  const template = await visibleTemplate(c, projectId ?? null, templateId);
  if (template.isBuiltin) throw new DomainError('forbidden', '内置流程模板不可修改');
  if (template.projectId === null) {
    await lockWorkspace(c);
    await requireWorkspaceAdmin(actor, c);
  }
  if (projectId !== undefined) await lockProject(c, actor, projectId, 'admin');
  return visibleTemplate(c, projectId ?? null, templateId);
}
export async function updateWorkflowTemplate(
  actor: Actor,
  templateId: Id,
  raw: { name: string; description?: string },
  projectId?: Id,
): Promise<WorkflowTemplate> {
  const input = parse(metadata, raw);
  return transaction(async (c) => {
    const template = await lockEditableTemplate(c, actor, templateId, projectId);
    const {
      rows: [row],
    } = await c.query<TemplateRow>(
      `update workflow_templates set name=$2,description=coalesce($3,description)
      where id=$1 and not exists(select 1 from workflow_templates where id<>$1 and project_id is not distinct from $4::uuid and name=$2)
      returning ${templateColumns}`,
      [template.id, input.name, input.description, template.projectId],
    );
    if (!row) throw new DomainError('conflict', '同一范围内已存在同名模板');
    return mapTemplate(row);
  });
}
export async function deleteWorkflowTemplate(actor: Actor, templateId: Id, projectId?: Id): Promise<void> {
  await transaction(async (c) => {
    await lockEditableTemplate(c, actor, templateId, projectId);
    await c.query('delete from workflow_templates where id=$1', [templateId]);
  });
}
export async function previewApplyWorkflowTemplate(
  actor: Actor,
  projectId: Id,
  templateId: Id,
): Promise<TemplateApplyPreview> {
  await requireProject(actor, projectId, 'admin');
  const template = await visibleTemplate(db, projectId, templateId);
  return planTemplate(template, await existingStatuses(db, projectId)).preview;
}
export async function applyWorkflowTemplate(
  actor: Actor,
  projectId: Id,
  templateId: Id,
): Promise<TemplateApplyPreview> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  return withProjectWriteTx(actor, projectId, 'admin', async (c) => {
    const template = await visibleTemplate(c, projectId, templateId);
    const plan = planTemplate(template, await existingStatuses(c, projectId));
    await writeTemplate(c, projectId, template.definition, plan);
    await assertWorkflowInvariants(c, projectId);
    await c.query(
      `insert into project_audit_events(id,project_id,actor_id,kind,payload)
      values($1,$2,$3,'workflow_template_applied',$4)`,
      [randomUUID(), projectId, actor.userId, plan.preview],
    );
    return plan.preview;
  });
}
export type ProjectAuditEvent = {
  id: Id;
  projectId: Id;
  actorId: Id;
  actorName: string;
  kind: 'workflow_template_applied';
  payload: Record<string, unknown>;
  occurredAt: string;
};
export async function listProjectAuditEvents(actor: Actor, projectId: Id): Promise<ProjectAuditEvent[]> {
  await requireProject(actor, projectId, 'admin');
  const { rows } = await db.query<Omit<ProjectAuditEvent, 'occurredAt'> & { occurredAt: Date }>(
    `select e.id,e.project_id as "projectId",e.actor_id as "actorId",a.display_name as "actorName",e.kind,e.payload,e.occurred_at as "occurredAt"
    from project_audit_events e join accounts a on a.id=e.actor_id where e.project_id=$1 order by e.occurred_at desc,e.id desc limit 50`,
    [projectId],
  );
  return rows.map((r) => ({ ...r, occurredAt: r.occurredAt.toISOString() }));
}
