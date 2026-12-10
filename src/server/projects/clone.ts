import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  DomainError,
  itemTypeSchema,
  parse,
  type Id,
  type ItemType,
  type StatusCategory,
  type StatusColor,
} from '@/shared/contracts';
import { remapClonedViewConfig } from '@/shared/item-templates';
import { viewConfigSchema, type ViewConfig } from '@/shared/view-config';
import { assertWorkflowInvariants } from '../work-items/workflow-invariants';

export const projectCloneOptionsSchema = z.object({
  workflow: z.boolean().optional(),
  customFields: z.boolean().optional(),
  itemTemplates: z.boolean().optional(),
  teamViews: z.boolean().optional(),
});

export type ProjectCloneOptions = z.infer<typeof projectCloneOptionsSchema>;

type SourceStatusRow = {
  id: Id;
  name: string;
  category: StatusCategory;
  color: StatusColor | null;
  isDefault: boolean;
  applicableTypes: ItemType[];
};

type SourceCustomFieldRow = {
  id: Id;
  name: string;
  fieldType: string;
  options: unknown;
  showInTable: boolean;
  showInBoard: boolean;
  required: boolean;
};

async function seedDefaultThreeStatusesInTx(client: PoolClient, projectId: Id): Promise<void> {
  const defaultId = randomUUID();
  await client.query(
    `insert into statuses(id,project_id,name,category,position,is_default) values
    ($2,$1,'未开始','unstarted',1,true),($3,$1,'进行中','started',2,false),($4,$1,'已完成','completed',3,false)`,
    [projectId, defaultId, randomUUID(), randomUUID()],
  );
  await client.query(
    `insert into project_type_defaults(project_id,item_type,status_id)
    select $1,t,$2 from unnest($3::text[]) t`,
    [projectId, defaultId, itemTypeSchema.options],
  );
}

export async function cloneProjectConfigurationInTx(
  client: PoolClient,
  sourceProjectId: Id,
  targetProjectId: Id,
  rawOptions: ProjectCloneOptions = {},
): Promise<void> {
  const {
    rows: [sourceProject],
  } = await client.query<{ id: Id; required_builtin_fields: string[] }>(
    'select id, required_builtin_fields from projects where id=$1',
    [sourceProjectId],
  );
  if (!sourceProject) throw new DomainError('not_found');

  const cloneWorkflow = rawOptions.workflow ?? true;
  const cloneCustomFields = rawOptions.customFields ?? true;
  const cloneItemTemplates = rawOptions.itemTemplates ?? true;
  const cloneTeamViews = rawOptions.teamViews ?? true;

  const statusIdMap = new Map<Id, Id>();
  const customFieldIdMap = new Map<Id, Id>();

  if (cloneWorkflow) {
    const { rows: sourceStatuses } = await client.query<SourceStatusRow>(
      `select id, name, category, color, is_default as "isDefault", applicable_types as "applicableTypes"
       from statuses
       where project_id=$1 and enabled=true
       order by position asc, id asc`,
      [sourceProjectId],
    );

    if (sourceStatuses.length === 0) {
      await seedDefaultThreeStatusesInTx(client, targetProjectId);
    } else {
      let position = 1;
      for (const s of sourceStatuses) {
        const newId = randomUUID();
        statusIdMap.set(s.id, newId);
        await client.query(
          `insert into statuses(id, project_id, name, category, color, position, enabled, is_default, applicable_types)
           values ($1, $2, $3, $4, $5, $6, true, $7, $8)`,
          [newId, targetProjectId, s.name, s.category, s.color, position, s.isDefault, s.applicableTypes],
        );
        position += 1;
      }

      const { rows: typeDefaults } = await client.query<{ item_type: ItemType; status_id: Id }>(
        'select item_type, status_id from project_type_defaults where project_id=$1',
        [sourceProjectId],
      );
      for (const def of typeDefaults) {
        const mappedStatusId = statusIdMap.get(def.status_id);
        if (mappedStatusId) {
          await client.query(
            'insert into project_type_defaults(project_id, item_type, status_id) values ($1, $2, $3)',
            [targetProjectId, def.item_type, mappedStatusId],
          );
        }
      }

      const { rows: rules } = await client.query<{ item_type: ItemType; enforce_transitions: boolean }>(
        'select item_type, enforce_transitions from project_workflow_rules where project_id=$1',
        [sourceProjectId],
      );
      for (const rule of rules) {
        await client.query(
          'insert into project_workflow_rules(project_id, item_type, enforce_transitions) values ($1, $2, $3)',
          [targetProjectId, rule.item_type, rule.enforce_transitions],
        );
      }

      const { rows: transitions } = await client.query<{
        item_type: ItemType;
        from_status_id: Id;
        to_status_id: Id;
      }>('select item_type, from_status_id, to_status_id from status_transitions where project_id=$1', [
        sourceProjectId,
      ]);
      for (const edge of transitions) {
        const mappedFrom = statusIdMap.get(edge.from_status_id);
        const mappedTo = statusIdMap.get(edge.to_status_id);
        if (mappedFrom && mappedTo) {
          await client.query(
            `insert into status_transitions(project_id, item_type, from_status_id, to_status_id)
             values ($1, $2, $3, $4) on conflict do nothing`,
            [targetProjectId, edge.item_type, mappedFrom, mappedTo],
          );
        }
      }

      await assertWorkflowInvariants(client, targetProjectId);
    }
  } else {
    await seedDefaultThreeStatusesInTx(client, targetProjectId);
  }

  if (cloneCustomFields) {
    await client.query('update projects set required_builtin_fields=$2::text[] where id=$1', [
      targetProjectId,
      sourceProject.required_builtin_fields ?? [],
    ]);
    const { rows: fields } = await client.query<SourceCustomFieldRow>(
      `select id, name, field_type as "fieldType", options,
              show_in_table as "showInTable", show_in_board as "showInBoard", required
       from custom_fields
       where project_id=$1 and enabled=true
       order by position asc, id asc`,
      [sourceProjectId],
    );
    let position = 1;
    for (const f of fields) {
      const newId = randomUUID();
      customFieldIdMap.set(f.id, newId);
      const hasEnabledOption =
        Array.isArray(f.options) &&
        f.options.some((opt) => {
          if (!opt || typeof opt !== 'object') return false;
          const record = opt as { id?: unknown; label?: unknown; enabled?: unknown };
          return typeof record.id === 'string' && typeof record.label === 'string' && record.enabled !== false;
        });
      const nextRequired = f.required && (f.fieldType === 'number' || hasEnabledOption);
      await client.query(
        `insert into custom_fields(id, project_id, name, field_type, options, position, show_in_table, show_in_board, enabled, required)
         values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, true, $9)`,
        [
          newId,
          targetProjectId,
          f.name,
          f.fieldType,
          JSON.stringify(f.options),
          position,
          f.showInTable,
          f.showInBoard,
          nextRequired,
        ],
      );
      position += 1;
    }
  }

  if (cloneItemTemplates) {
    const { rows: templates } = await client.query<{ item_type: ItemType; template_markdown: string }>(
      `select item_type, template_markdown
       from project_item_templates
       where project_id=$1 and length(btrim(template_markdown)) > 0`,
      [sourceProjectId],
    );
    for (const tpl of templates) {
      await client.query(
        `insert into project_item_templates(project_id, item_type, template_markdown, updated_at)
         values ($1, $2, $3, clock_timestamp())`,
        [targetProjectId, tpl.item_type, tpl.template_markdown],
      );
    }
  }

  if (cloneTeamViews) {
    const { rows: views } = await client.query<{ name: string; config: ViewConfig }>(
      `select name, config
       from saved_views
       where project_id=$1 and owner_id is null
       order by name asc, id asc`,
      [sourceProjectId],
    );
    for (const view of views) {
      const remapped = parse(
        viewConfigSchema,
        remapClonedViewConfig(view.config, {
          statusIds: statusIdMap,
          customFieldIds: customFieldIdMap,
        }),
      );
      await client.query(
        `insert into saved_views(id, project_id, owner_id, name, config)
         values ($1, $2, null, $3, $4::jsonb)`,
        [randomUUID(), targetProjectId, view.name, JSON.stringify(remapped)],
      );
    }
  }
}
