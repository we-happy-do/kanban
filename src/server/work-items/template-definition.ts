import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  DomainError,
  idSchema,
  itemTypeSchema,
  parse,
  statusCategorySchema,
  statusColorSchema,
  type Id,
  type ItemType,
  type StatusCategory,
} from '@/shared/contracts';
import type { db } from '../db';

const name = z.string().trim().min(1).max(120);
export const workflowTemplateDefSchema = z
  .object({
    statuses: z.array(
      z.object({
        name,
        category: statusCategorySchema,
        color: statusColorSchema.nullable(),
        applicableTypes: z
          .array(itemTypeSchema)
          .min(1)
          .refine((types) => new Set(types).size === types.length),
      }),
    ),
    typeDefaults: z.record(itemTypeSchema, name),
    rules: z.record(itemTypeSchema, z.boolean()),
    transitions: z.array(z.object({ itemType: itemTypeSchema, fromName: name, toName: name })),
  })
  .refine((def) => {
    const byName = new Map(def.statuses.map((s) => [s.name, s]));
    return (
      byName.size === def.statuses.length &&
      itemTypeSchema.options.every((type) => {
        const d = byName.get(def.typeDefaults[type]);
        return (
          d?.category === 'unstarted' &&
          d.applicableTypes.includes(type) &&
          statusCategorySchema.options.every((category) =>
            def.statuses.some((s) => s.category === category && s.applicableTypes.includes(type)),
          )
        );
      }) &&
      def.transitions.every((e) =>
        [e.fromName, e.toName].every((n) => byName.get(n)?.applicableTypes.includes(e.itemType)),
      )
    );
  });
export type WorkflowTemplateDefinition = z.infer<typeof workflowTemplateDefSchema>;
type TemplateStatus = WorkflowTemplateDefinition['statuses'][number];
export type WorkflowTemplate = {
  id: Id;
  projectId: Id | null;
  name: string;
  description: string;
  isBuiltin: boolean;
  definition: WorkflowTemplateDefinition;
  createdAt: string;
};
export type TemplateApplyPreview = {
  templateId: Id;
  templateName: string;
  conflicts: Array<{ name: string; existingCategory: StatusCategory; templateCategory: StatusCategory }>;
  toAdd: Array<Omit<TemplateStatus, 'color'>>;
  toDisable: Array<{ id: Id; name: string }>;
  retainedActive: Array<{ id: Id; name: string; retainedTypes: ItemType[] }>;
  enforceTypes: ItemType[];
  escapeEdgeCount: number;
};
export const templateColumns =
  'id,project_id as "projectId",name,description,is_builtin as "isBuiltin",definition,created_at as "createdAt"';
export type TemplateRow = Omit<WorkflowTemplate, 'createdAt' | 'definition'> & { createdAt: Date; definition: unknown };
export function mapTemplate(row: TemplateRow): WorkflowTemplate {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    definition: parse(workflowTemplateDefSchema, row.definition),
  };
}
export async function visibleTemplate(sql: Pick<typeof db, 'query'>, projectId: Id | null, templateId: Id) {
  const {
    rows: [row],
  } = await sql.query<TemplateRow>(
    `select ${templateColumns} from workflow_templates where id=$1 and (project_id is null or project_id=$2)`,
    [parse(idSchema, templateId), projectId],
  );
  if (!row) throw new DomainError('not_found');
  return mapTemplate(row);
}
type ExistingStatus = TemplateStatus & { id: Id; enabled: boolean; occupied: ItemType[] };
type PlannedStatus = TemplateStatus & { id: Id; enabled: boolean };
type Edge = { itemType: ItemType; from: Id; to: Id };
export async function existingStatuses(sql: Pick<typeof db, 'query'>, projectId: Id) {
  return (
    await sql.query<ExistingStatus>(
      `select s.id,s.name,s.category,s.color,s.enabled,s.applicable_types as "applicableTypes",
    coalesce(used.types,'{}') as occupied from statuses s left join (
    select status_id,array_agg(distinct type order by type) as types from work_items
    where project_id=$1 and archived_at is null group by status_id) used on used.status_id=s.id
    where s.project_id=$1 order by s.position,s.id`,
      [projectId],
    )
  ).rows;
}
export function planTemplate(template: WorkflowTemplate, existing: ExistingStatus[]) {
  const { definition } = template;
  const preview: TemplateApplyPreview = {
    templateId: template.id,
    templateName: template.name,
    conflicts: [],
    toAdd: [],
    toDisable: [],
    retainedActive: [],
    enforceTypes: itemTypeSchema.options.filter((t) => definition.rules[t]),
    escapeEdgeCount: 0,
  };
  const ids = new Map<string, Id>();
  const statuses: PlannedStatus[] = [];
  const matched = new Set<Id>();
  for (const s of definition.statuses) {
    const candidates = existing.filter((old) => old.name === s.name);
    for (const old of candidates.filter((old) => old.category !== s.category))
      preview.conflicts.push({ name: s.name, existingCategory: old.category, templateCategory: s.category });
    const matches = candidates.filter((old) => old.category === s.category);
    const old = matches.find((row) => row.enabled) ?? matches[0];
    const id = old?.id ?? randomUUID();
    ids.set(s.name, id);
    const retainedTypes = old?.occupied.filter((t) => !s.applicableTypes.includes(t)) ?? [];
    if (old) matched.add(id);
    else preview.toAdd.push({ name: s.name, category: s.category, applicableTypes: s.applicableTypes });
    if (retainedTypes.length) preview.retainedActive.push({ id, name: s.name, retainedTypes });
    statuses.push({ ...s, id, enabled: true, applicableTypes: [...s.applicableTypes, ...retainedTypes] });
  }
  const remaining = existing.filter((s) => !matched.has(s.id));
  for (const s of remaining.filter((s) => s.occupied.length)) {
    statuses.push({ ...s, enabled: true, applicableTypes: s.occupied });
    preview.retainedActive.push({ id: s.id, name: s.name, retainedTypes: s.occupied });
  }
  for (const s of remaining.filter((s) => !s.occupied.length)) {
    statuses.push({ ...s, enabled: false });
    if (s.enabled) preview.toDisable.push({ id: s.id, name: s.name });
  }
  const edges: Edge[] = definition.transitions.map((e) => ({
    itemType: e.itemType,
    from: ids.get(e.fromName)!,
    to: ids.get(e.toName)!,
  }));
  for (const s of preview.retainedActive) {
    for (const t of s.retainedTypes.filter((t) => definition.rules[t])) {
      for (const target of definition.statuses.filter((status) => status.applicableTypes.includes(t))) {
        edges.push({ itemType: t, from: s.id, to: ids.get(target.name)! });
        preview.escapeEdgeCount++;
      }
    }
  }
  return { preview, statuses, edges, ids };
}
export async function writeTemplate(
  client: PoolClient,
  projectId: Id,
  definition: WorkflowTemplateDefinition,
  plan: ReturnType<typeof planTemplate>,
) {
  if (plan.preview.conflicts.length)
    throw new DomainError('conflict', `状态「${plan.preview.conflicts[0].name}」的语义分类与模板冲突，请先改名`);
  await client.query('update statuses set is_default=false where project_id=$1 and is_default', [projectId]);
  for (const [index, s] of plan.statuses.entries()) {
    await client.query(
      `insert into statuses(project_id,id,name,category,color,position,enabled,applicable_types,is_default)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict(project_id,id) do update set
      color=excluded.color,position=excluded.position,enabled=excluded.enabled,applicable_types=excluded.applicable_types,is_default=excluded.is_default`,
      [
        projectId,
        s.id,
        s.name,
        s.category,
        s.color,
        index + 1,
        s.enabled,
        s.applicableTypes,
        s.id === plan.ids.get(definition.typeDefaults.task),
      ],
    );
  }
  for (const t of itemTypeSchema.options) {
    await client.query(
      `insert into project_type_defaults(project_id,item_type,status_id) values($1,$2,$3)
      on conflict(project_id,item_type) do update set status_id=excluded.status_id`,
      [projectId, t, plan.ids.get(definition.typeDefaults[t])],
    );
    await client.query(
      `insert into project_workflow_rules(project_id,item_type,enforce_transitions) values($1,$2,$3)
      on conflict(project_id,item_type) do update set enforce_transitions=excluded.enforce_transitions`,
      [projectId, t, definition.rules[t]],
    );
  }
  await client.query('delete from status_transitions where project_id=$1', [projectId]);
  await client.query(
    `insert into status_transitions(project_id,item_type,from_status_id,to_status_id)
    select distinct $1::uuid,t,f,d from unnest($2::text[],$3::uuid[],$4::uuid[]) e(t,f,d)`,
    [projectId, plan.edges.map((e) => e.itemType), plan.edges.map((e) => e.from), plan.edges.map((e) => e.to)],
  );
}
