import type { PoolClient } from 'pg';
import { z } from 'zod';
import { type Actor, type Id, type ItemType, itemTypeSchema, parse, postgresText } from '@/shared/contracts';
import { emptyProjectItemTemplates, type ProjectItemTemplatesMap } from '@/shared/item-templates';
import { db, transaction } from '../db';
import { lockProject, requireProject } from './access';

type Queryer = Pick<typeof db, 'query'>;

const templateSchema = z.object({
  itemType: itemTypeSchema,
  templateMarkdown: postgresText.max(10000),
});

async function readTemplates(sql: Queryer, projectId: Id): Promise<ProjectItemTemplatesMap> {
  const { rows } = await sql.query<{ item_type: ItemType; template_markdown: string }>(
    'select item_type, template_markdown from project_item_templates where project_id=$1',
    [projectId],
  );
  const result: ProjectItemTemplatesMap = { ...emptyProjectItemTemplates };
  for (const row of rows) {
    result[row.item_type] = row.template_markdown;
  }
  return result;
}

export async function listProjectItemTemplates(actor: Actor, projectId: Id): Promise<ProjectItemTemplatesMap> {
  await requireProject(actor, projectId, 'read');
  return readTemplates(db, projectId);
}

export async function saveProjectItemTemplate(
  actor: Actor,
  projectId: Id,
  itemType: ItemType,
  templateMarkdown: string,
): Promise<ProjectItemTemplatesMap> {
  const input = parse(templateSchema, { itemType, templateMarkdown });
  return transaction(async (client) => {
    await lockProject(client, actor, projectId, 'admin');
    if (input.templateMarkdown.trim().length === 0) {
      await client.query('delete from project_item_templates where project_id=$1 and item_type=$2', [
        projectId,
        input.itemType,
      ]);
    } else {
      await client.query(
        `insert into project_item_templates(project_id, item_type, template_markdown, updated_at)
         values ($1, $2, $3, clock_timestamp())
         on conflict (project_id, item_type)
         do update set template_markdown=excluded.template_markdown, updated_at=clock_timestamp()`,
        [projectId, input.itemType, input.templateMarkdown],
      );
    }
    return readTemplates(client, projectId);
  });
}

export async function getItemDescriptionTemplateInTx(
  client: PoolClient,
  projectId: Id,
  itemType: ItemType,
): Promise<string> {
  const {
    rows: [row],
  } = await client.query<{ template_markdown: string }>(
    'select template_markdown from project_item_templates where project_id=$1 and item_type=$2',
    [projectId, itemType],
  );
  return row?.template_markdown ?? '';
}
