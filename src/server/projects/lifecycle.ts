import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  type Actor,
  type Id,
  type ProjectColor,
  DomainError,
  idSchema,
  parse,
  postgresText,
  projectColorSchema,
} from '@/shared/contracts';
import { ensureProjectAdmin } from '../accounts/admin';
import { db, transaction } from '../db';
import {
  type ProjectDbRow,
  type ProjectRef,
  assertTbRemoteWriteTokenInTx,
  lockProject,
  lockWorkspace,
  mapProjectRow,
  projectColumns,
  requireProject,
  requireWorkspaceAdmin,
  withWorkspaceAdminTx,
  withWorkspaceWriteTx,
} from './access';

export type ProjectProfileInput = {
  name: string;
  description?: string;
  color?: ProjectColor | null;
};

export type ProjectDeletionSummary = {
  project: ProjectRef;
  counts: {
    activeItems: number;
    archivedItems: number;
    iterations: number;
    activeMembers: number;
    activeTokens: number;
  };
};

const projectProfileSchema = z.object({
  name: postgresText.trim().min(1).max(120),
  description: postgresText.trim().max(500).optional(),
  color: projectColorSchema.nullable().optional(),
});

async function isWorkspaceAdmin(actor: Actor, client?: PoolClient): Promise<boolean> {
  try {
    await requireWorkspaceAdmin(actor, client ?? db);
    return true;
  } catch (error) {
    if (error instanceof DomainError && error.code === 'forbidden') return false;
    throw error;
  }
}

export async function updateProjectProfile(actor: Actor, projectId: Id, raw: ProjectProfileInput): Promise<ProjectRef> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  if (!idSchema.safeParse(projectId).success) throw new DomainError('not_found');
  const input = parse(projectProfileSchema, raw);
  const hasDescription = raw.description !== undefined;
  const hasColor = raw.color !== undefined;

  return transaction(async (client) => {
    const wsHint = await isWorkspaceAdmin(actor, client);
    let authorizedAsWorkspace = false;
    if (wsHint) {
      await lockWorkspace(client);
      authorizedAsWorkspace = await isWorkspaceAdmin(actor, client);
    }
    if (authorizedAsWorkspace) {
      const {
        rows: [existing],
      } = await client.query<{ id: Id; archived_at: Date | null }>(
        'select id, archived_at from projects where id=$1 for update',
        [projectId],
      );
      if (!existing) throw new DomainError('not_found');
      if (existing.archived_at) {
        throw new DomainError('conflict', '项目已归档，请先恢复后再编辑基本信息');
      }
      await assertTbRemoteWriteTokenInTx(client, projectId);
    } else {
      await lockProject(client, actor, projectId, 'admin');
    }

    const {
      rows: [updated],
    } = await client.query<ProjectDbRow>(
      `update projects
       set name = $2,
           description = case when $3 then $4 else description end,
           color = case when $5 then $6 else color end
       where id = $1
       returning ${projectColumns}`,
      [projectId, input.name, hasDescription, input.description ?? '', hasColor, input.color ?? null],
    );
    if (!updated) throw new DomainError('not_found');
    return mapProjectRow(updated);
  });
}

export async function setProjectArchived(actor: Actor, projectId: Id, archived: boolean): Promise<ProjectRef> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  if (!idSchema.safeParse(projectId).success) throw new DomainError('not_found');

  return withWorkspaceWriteTx(async (client) => {
    const wsAdmin = await isWorkspaceAdmin(actor, client);
    if (!wsAdmin) {
      await requireProject(actor, projectId, 'admin', client);
    }
    await assertTbRemoteWriteTokenInTx(client, projectId);

    const {
      rows: [existing],
    } = await client.query<{ id: Id }>('select id from projects where id=$1 for update', [projectId]);
    if (!existing) throw new DomainError('not_found');

    if (!wsAdmin) {
      await requireProject(actor, projectId, 'admin', client);
    }
    await assertTbRemoteWriteTokenInTx(client, projectId);

    const {
      rows: [updated],
    } = await client.query<ProjectDbRow>(
      archived
        ? `update projects set archived_at = coalesce(archived_at, clock_timestamp()) where id=$1 returning ${projectColumns}`
        : `update projects set archived_at = null where id=$1 returning ${projectColumns}`,
      [projectId],
    );
    if (!updated) throw new DomainError('not_found');

    if (!archived) {
      try {
        await ensureProjectAdmin(client, projectId);
      } catch (error) {
        if (error instanceof DomainError && error.code === 'conflict') {
          throw new DomainError('conflict', '该项目暂无有效管理员，请先在工作区管理补位项目管理员后再恢复');
        }
        throw error;
      }
    }

    return mapProjectRow(updated);
  });
}

export async function getProjectDeletionSummary(actor: Actor, projectId: Id): Promise<ProjectDeletionSummary> {
  await requireWorkspaceAdmin(actor);
  if (!idSchema.safeParse(projectId).success) throw new DomainError('not_found');

  const {
    rows: [project],
  } = await db.query<ProjectDbRow>(`select ${projectColumns} from projects where id=$1`, [projectId]);
  if (!project) throw new DomainError('not_found');

  const {
    rows: [counts],
  } = await db.query<{
    activeItems: number;
    archivedItems: number;
    iterations: number;
    activeMembers: number;
    activeTokens: number;
  }>(
    `select
       (select count(*)::int from work_items where project_id=$1 and archived_at is null) as "activeItems",
       (select count(*)::int from work_items where project_id=$1 and archived_at is not null) as "archivedItems",
       (select count(*)::int from iterations where project_id=$1) as "iterations",
       (select count(*)::int from project_members m join accounts a on a.id=m.user_id
         where m.project_id=$1 and m.exited_at is null and a.disabled_at is null) as "activeMembers",
       (select count(*)::int from project_tokens
         where project_id=$1 and revoked_at is null and expires_at > clock_timestamp()) as "activeTokens"`,
    [projectId],
  );

  return { project: mapProjectRow(project), counts };
}

export async function deleteProject(
  actor: Actor,
  projectId: Id,
  confirmCode: string,
): Promise<{ id: Id; code: string; name: string }> {
  if (typeof confirmCode !== 'string' || confirmCode.trim().length === 0) {
    throw new DomainError('invalid', '请输入项目代号以确认删除');
  }
  if (!idSchema.safeParse(projectId).success) throw new DomainError('not_found');

  return withWorkspaceAdminTx(actor, async (client) => {
    const {
      rows: [row],
    } = await client.query<{ id: Id; code: string; name: string }>(
      'select id, code, name from projects where id=$1 for update',
      [projectId],
    );
    if (!row) throw new DomainError('not_found');
    if (confirmCode.trim() !== row.code) {
      throw new DomainError('invalid', '输入的项目代号不匹配，请核对后重试');
    }

    await client.query(
      'delete from attachment_blobs where attachment_id in (select id from work_item_attachments where project_id=$1)',
      [projectId],
    );
    await client.query('delete from work_item_attachments where project_id=$1', [projectId]);
    await client.query('delete from work_item_comments where project_id=$1', [projectId]);
    await client.query('delete from work_item_checklists where project_id=$1', [projectId]);
    await client.query('delete from work_item_events where project_id=$1', [projectId]);
    await client.query('delete from work_item_field_values where project_id=$1', [projectId]);
    await client.query('delete from work_item_links where project_id=$1', [projectId]);
    await client.query('update work_items set parent_id=null where project_id=$1 and parent_id is not null', [
      projectId,
    ]);
    await client.query('delete from work_items where project_id=$1', [projectId]);
    await client.query('delete from custom_fields where project_id=$1', [projectId]);
    await client.query('delete from status_transitions where project_id=$1', [projectId]);
    await client.query('delete from project_type_defaults where project_id=$1', [projectId]);
    await client.query('delete from project_workflow_rules where project_id=$1', [projectId]);
    await client.query('delete from workflow_templates where project_id=$1', [projectId]);
    await client.query('delete from project_audit_events where project_id=$1', [projectId]);
    await client.query('delete from project_tokens where project_id=$1', [projectId]);
    await client.query('delete from saved_views where project_id=$1', [projectId]);
    await client.query('delete from range_preferences where project_id=$1', [projectId]);
    await client.query('delete from project_favorites where project_id=$1', [projectId]);
    await client.query('delete from project_item_templates where project_id=$1', [projectId]);
    await client.query('delete from statuses where project_id=$1', [projectId]);
    await client.query('delete from iterations where project_id=$1', [projectId]);
    await client.query('delete from project_counters where project_id=$1', [projectId]);
    await client.query('delete from project_members where project_id=$1', [projectId]);
    await client.query('delete from projects where id=$1', [projectId]);

    return row;
  });
}
