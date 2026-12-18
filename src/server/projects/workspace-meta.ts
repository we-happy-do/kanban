import {
  DomainError,
  idSchema,
  itemTypeSchema,
  statusColorSchema,
  type Actor,
  type Id,
  type ItemType,
} from '@/shared/contracts';
import { emptyProjectItemTemplates, type ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { CustomFieldDef, CustomFieldOption, Iteration, Status } from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { db } from '../db';
import type { SavedView } from '../views/preferences';
import { typeDefaultsFrom } from '../work-items/workflow-invariants';
import {
  isWorkspaceRemoteTx,
  LOCAL_ADMIN_LOGIN,
  type ProjectMember,
  type ProjectRef,
  type ProjectRole,
} from './access';

type RawProjectJson = Omit<ProjectRef, 'archivedAt' | 'requiredBuiltinFields'> & {
  archivedAt: string | null;
  requiredBuiltinFields: ProjectRef['requiredBuiltinFields'] | null;
};

type RawIterationJson = Omit<Iteration, 'archivedAt'> & { archivedAt: string | null };
type RawCustomFieldJson = Omit<CustomFieldDef, 'options'> & { options: unknown };
type RawTemplateJson = { itemType: ItemType; templateMarkdown: string };

type MetaRow = {
  role: ProjectRole;
  workspaceAdmin: boolean;
  project: RawProjectJson | null;
  iterations: RawIterationJson[];
  statuses: Status[];
  members: ProjectMember[];
  customFields: RawCustomFieldJson[];
  workflow: ProjectWorkflowConfig;
  itemTemplates: RawTemplateJson[];
  views: SavedView[];
};

export type ProjectWorkspaceMeta = {
  project: ProjectRef;
  iterations: Iteration[];
  statuses: Status[];
  members: ProjectMember[];
  customFields: CustomFieldDef[];
  workflow: ProjectWorkflowConfig;
  itemTemplates: ProjectItemTemplatesMap;
  views: SavedView[];
  isProjectAdmin: boolean;
  isWorkspaceAdmin: boolean;
};

function toIsoOrNull(value: string | null | undefined): string | null {
  if (!value) return null;
  return new Date(value).toISOString();
}

function parseStoredOptions(raw: unknown): CustomFieldOption[] {
  if (!Array.isArray(raw)) return [];
  const result: CustomFieldOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string' || typeof record.label !== 'string') continue;
    const color =
      record.color === null || record.color === undefined
        ? null
        : (statusColorSchema.safeParse(record.color).data ?? null);
    result.push({
      id: record.id,
      label: record.label,
      color,
      enabled: typeof record.enabled === 'boolean' ? record.enabled : true,
    });
  }
  return result;
}

/**
 * Loads project access check + all project-level workspace metadata in a single
 * PostgreSQL round-trip, avoiding 8-10 sequential/parallel small queries per SSR page.
 */
export async function loadProjectWorkspaceMeta(
  actor: Extract<Actor, { kind: 'user' }>,
  projectId: Id,
  options: { includeViews?: boolean; includeItemTemplates?: boolean } = {},
): Promise<ProjectWorkspaceMeta> {
  if (!idSchema.safeParse(projectId).success) throw new DomainError('not_found');
  const includeViews = options.includeViews ?? false;
  const includeItemTemplates = options.includeItemTemplates ?? false;
  const workspaceRemote = isWorkspaceRemoteTx();

  const {
    rows: [row],
  } = await db.query<MetaRow>(
    `with access as (
       select
         case when $7::boolean and a.workspace_admin then 'admin'::text else m.role end as role,
         a.workspace_admin as "workspaceAdmin"
       from accounts a
       left join project_members m
         on m.project_id = $1
        and m.user_id = a.id
        and m.exited_at is null
       where a.id = $2
         and a.disabled_at is null
         and a.password_hash is not null
         and (
           ($7::boolean and a.workspace_admin)
           or (not $7::boolean and m.role is not null)
         )
     )
     select
       access.role,
       access."workspaceAdmin",
       (
         select jsonb_build_object(
           'id', p.id,
           'code', p.code,
           'name', p.name,
           'description', p.description,
           'color', p.color,
           'archivedAt', p.archived_at,
           'requiredBuiltinFields', p.required_builtin_fields
         )
         from projects p
         where p.id = $1
       ) as project,
       coalesce((
         select jsonb_agg(
           jsonb_build_object(
             'id', i.id,
             'name', i.name,
             'startsOn', i.starts_on::text,
             'endsOn', i.ends_on::text,
             'archivedAt', i.archived_at
           )
           order by i.archived_at nulls first, i.starts_on desc, i.id
         )
         from iterations i
         where i.project_id = $1
       ), '[]'::jsonb) as iterations,
       coalesce((
         select jsonb_agg(
           jsonb_build_object(
             'id', s.id,
             'name', s.name,
             'category', s.category,
             'color', s.color,
             'position', s.position,
             'enabled', s.enabled,
             'isDefault', s.is_default,
             'applicableTypes', s.applicable_types
           )
           order by s.position, s.id
         )
         from statuses s
         where s.project_id = $1
       ), '[]'::jsonb) as statuses,
       coalesce((
         select jsonb_agg(
           jsonb_build_object(
             'id', a.id,
             'displayName', a.display_name,
             'role', m.role,
             'active', (m.exited_at is null and a.disabled_at is null),
             'assignable', (a.login <> $3)
           )
           order by a.display_name, a.id
         )
         from project_members m
         join accounts a on a.id = m.user_id
         where m.project_id = $1
       ), '[]'::jsonb) as members,
       coalesce((
         select jsonb_agg(
           jsonb_build_object(
             'id', cf.id,
             'projectId', cf.project_id,
             'name', cf.name,
             'fieldType', cf.field_type,
             'options', cf.options,
             'position', cf.position,
             'showInTable', cf.show_in_table,
             'showInBoard', cf.show_in_board,
             'enabled', cf.enabled,
             'required', cf.required
           )
           order by cf.position, cf.id
         )
         from custom_fields cf
         where cf.project_id = $1
       ), '[]'::jsonb) as "customFields",
       (
         select jsonb_build_object(
           'typeDefaults', jsonb_object_agg(types.item_type, coalesce(d.status_id, legacy.id)),
           'rules', jsonb_object_agg(types.item_type, coalesce(r.enforce_transitions, false)),
           'transitions', coalesce((
             select jsonb_agg(
               jsonb_build_object(
                 'itemType', e.item_type,
                 'fromStatusId', e.from_status_id,
                 'toStatusId', e.to_status_id
               )
               order by e.item_type, f.position, t.position, f.id, t.id
             )
             from status_transitions e
             join statuses f on f.project_id = e.project_id and f.id = e.from_status_id and f.enabled and e.item_type = any(f.applicable_types)
             join statuses t on t.project_id = e.project_id and t.id = e.to_status_id and t.enabled and e.item_type = any(t.applicable_types)
             where e.project_id = $1
           ), '[]'::jsonb)
         )
         ${typeDefaultsFrom.replace('$2', '$4')}
         left join project_workflow_rules r on r.project_id = $1 and r.item_type = types.item_type
       ) as workflow,
       case when $5::boolean then coalesce((
         select jsonb_agg(
           jsonb_build_object('itemType', t.item_type, 'templateMarkdown', t.template_markdown)
         )
         from project_item_templates t
         where t.project_id = $1
       ), '[]'::jsonb) else '[]'::jsonb end as "itemTemplates",
       case when $6::boolean then coalesce((
         select jsonb_agg(
           jsonb_build_object(
             'id', v.id,
             'name', v.name,
             'kind', case when v.owner_id is null then 'team' else 'personal' end,
             'config', v.config
           )
           order by v.owner_id nulls first, v.name, v.id
         )
         from saved_views v
         where v.project_id = $1 and (v.owner_id is null or v.owner_id = $2)
       ), '[]'::jsonb) else '[]'::jsonb end as views
     from access`,
    [
      projectId,
      actor.userId,
      LOCAL_ADMIN_LOGIN,
      itemTypeSchema.options,
      includeItemTemplates,
      includeViews,
      workspaceRemote,
    ],
  );

  if (!row || !row.project) throw new DomainError('not_found');

  const itemTemplates: ProjectItemTemplatesMap = { ...emptyProjectItemTemplates };
  for (const tpl of row.itemTemplates) {
    itemTemplates[tpl.itemType] = tpl.templateMarkdown;
  }

  return {
    project: {
      ...row.project,
      archivedAt: toIsoOrNull(row.project.archivedAt),
      requiredBuiltinFields: row.project.requiredBuiltinFields ?? [],
    },
    iterations: row.iterations.map((iter) => ({
      ...iter,
      archivedAt: toIsoOrNull(iter.archivedAt),
    })),
    statuses: row.statuses,
    members: row.members,
    customFields: row.customFields.map((cf) => ({
      ...cf,
      options: parseStoredOptions(cf.options),
    })),
    workflow: row.workflow,
    itemTemplates,
    views: row.views,
    isProjectAdmin: row.role === 'admin',
    isWorkspaceAdmin: row.workspaceAdmin,
  };
}
