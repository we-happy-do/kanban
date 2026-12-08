import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { type Actor, type Id, DomainError, idSchema, parse } from '@/shared/contracts';
import { db, transaction } from '../db';
import {
  type ProjectDbRow,
  type ProjectRef,
  type ProjectRole,
  lockProject,
  lockWorkspace,
  mapProjectRow,
  projectColumnsWithAlias,
  requireActiveAccount,
  requireWorkspaceAdmin,
} from '../projects/access';
import { digest, displayNameSchema, hashPassword, loginSchema, opaque, passwordSchema } from './passwords';

const accountSchema = z.object({
  login: loginSchema,
  displayName: displayNameSchema,
  email: z.email().max(254).optional(),
});
type AccountInput = z.input<typeof accountSchema>;

export async function bootstrapAdmin(raw: AccountInput & { password: string }) {
  const input = parse(accountSchema.extend({ password: passwordSchema }), raw);
  const hash = await hashPassword(input.password);
  return transaction(async (client) => {
    await lockWorkspace(client);
    if ((await client.query('select 1 from accounts limit 1')).rowCount) throw new DomainError('conflict');
    const userId = randomUUID();
    await client.query(
      `insert into accounts(id,login,display_name,email,password_hash,workspace_admin)
      values ($1,$2,$3,$4,$5,true)`,
      [userId, input.login, input.displayName, input.email ?? null, hash],
    );
    return { userId };
  });
}

export async function createAccount(actor: Actor, raw: AccountInput) {
  const input = parse(accountSchema, raw);
  return transaction(async (client) => {
    await lockWorkspace(client);
    await requireWorkspaceAdmin(actor, client);
    const userId = randomUUID();
    const credential = opaque();
    const { rowCount } = await client.query(
      `insert into accounts(id,login,display_name,email,temp_digest,temp_expires)
      values ($1,$2,$3,$4,$5,clock_timestamp()+interval '24 hours') on conflict (login) do nothing`,
      [userId, input.login, input.displayName, input.email ?? null, digest(credential)],
    );
    if (!rowCount) throw new DomainError('conflict');
    return { userId, credential };
  });
}

export async function resetAccount(actor: Actor, userId: Id) {
  return transaction(async (client) => {
    await lockWorkspace(client);
    await requireWorkspaceAdmin(actor, client);
    await requireActiveAccount(client, userId);
    const affected = await lockAccountProjects(client, userId);
    const credential = opaque();
    await client.query(
      `update accounts set password_hash=null,temp_digest=$2,temp_expires=clock_timestamp()+interval '24 hours',
      failed_logins=0,first_failure_at=null where id=$1`,
      [userId, digest(credential)],
    );
    await ensureWorkspaceAdmin(client);
    for (const { id } of affected) await ensureProjectAdmin(client, id);
    await client.query('delete from user_sessions where user_id=$1', [userId]);
    return { credential };
  });
}

export type WorkspaceAccount = {
  id: Id;
  login: string;
  displayName: string;
  email: string | null;
  active: boolean;
  ready: boolean;
  workspaceAdmin: boolean;
};
export async function listWorkspaceAccounts(actor: Actor): Promise<WorkspaceAccount[]> {
  await requireWorkspaceAdmin(actor);
  return (
    await db.query<WorkspaceAccount>(`select id,login,display_name as "displayName",email,disabled_at is null as active,
    password_hash is not null as ready, workspace_admin as "workspaceAdmin" from accounts order by login`)
  ).rows;
}

export async function canAdministerWorkspace(actor: Actor): Promise<boolean> {
  try {
    await requireWorkspaceAdmin(actor);
    return true;
  } catch (error) {
    if (error instanceof DomainError && error.code === 'forbidden') return false;
    throw error;
  }
}

export async function listWorkspaceProjects(
  actor: Actor,
): Promise<Array<ProjectRef & { administrators: Array<{ id: Id; displayName: string }> }>> {
  await requireWorkspaceAdmin(actor);
  const { rows } = await db.query<
    ProjectDbRow & { administrators: Array<{ id: Id; displayName: string }> }
  >(`select ${projectColumnsWithAlias('p')},
    coalesce((select json_agg(json_build_object('id',a.id,'displayName',a.display_name) order by a.display_name,a.id)
      from project_members m join accounts a on a.id=m.user_id where m.project_id=p.id and m.role='admin'
      and m.exited_at is null and a.disabled_at is null),'[]') as administrators
    from projects p order by p.archived_at is not null asc, p.code asc`);
  return rows.map((row) => ({ ...mapProjectRow(row), administrators: row.administrators }));
}

async function ensureWorkspaceAdmin(client: PoolClient) {
  if (
    !(
      await client.query(
        'select 1 from accounts where workspace_admin and disabled_at is null and password_hash is not null limit 1',
      )
    ).rowCount
  )
    throw new DomainError('conflict');
}

export async function ensureProjectAdmin(client: PoolClient, projectId: Id) {
  if (
    !(
      await client.query(
        `select 1 from project_members m join accounts a on a.id=m.user_id where m.project_id=$1
    and m.role='admin' and m.exited_at is null and a.disabled_at is null and a.password_hash is not null limit 1`,
        [projectId],
      )
    ).rowCount
  )
    throw new DomainError('conflict');
}

export async function setWorkspaceAdmin(actor: Actor, userId: Id, admin: boolean) {
  return transaction(async (client) => {
    await lockWorkspace(client);
    await requireWorkspaceAdmin(actor, client);
    await requireActiveAccount(client, userId);
    await client.query('update accounts set workspace_admin=$2 where id=$1', [userId, admin]);
    await ensureWorkspaceAdmin(client);
  });
}

async function lockAccountProjects(client: PoolClient, userId: Id) {
  return (
    await client.query<{ id: Id }>(
      `select p.id from projects p join project_members m on m.project_id=p.id
    where m.user_id=$1 and m.exited_at is null and p.archived_at is null order by p.id for update of p`,
      [userId],
    )
  ).rows;
}

export async function disableAccount(actor: Actor, userId: Id) {
  return transaction(async (client) => {
    await lockWorkspace(client);
    await requireWorkspaceAdmin(actor, client);
    await requireActiveAccount(client, userId);
    const affected = await lockAccountProjects(client, userId);
    await client.query(
      `update accounts set disabled_at=clock_timestamp(), temp_digest=null,temp_expires=null where id=$1`,
      [userId],
    );
    await client.query('delete from user_sessions where user_id=$1', [userId]);
    await ensureWorkspaceAdmin(client);
    for (const { id } of affected) await ensureProjectAdmin(client, id);
  });
}

async function upsertMember(client: PoolClient, projectId: Id, userId: Id, role: ProjectRole) {
  await client.query(
    `insert into project_members(project_id,user_id,role) values ($1,$2,$3)
    on conflict (project_id,user_id) do update set role=excluded.role,exited_at=null`,
    [projectId, userId, role],
  );
}

export async function supplementProjectAdmin(actor: Actor, projectId: Id, userId: Id) {
  return transaction(async (client) => {
    await lockWorkspace(client);
    await requireWorkspaceAdmin(actor, client);
    if (!(await client.query('select id from projects where id=$1 for update', [parse(idSchema, projectId)])).rowCount)
      throw new DomainError('not_found');
    await requireActiveAccount(client, userId);
    await upsertMember(client, projectId, userId, 'admin');
  });
}

export async function updateWorkspaceProjectAdmin(
  actor: Actor,
  projectId: Id,
  userId: Id,
  targetRole: 'member' | null,
): Promise<void> {
  if (!idSchema.safeParse(projectId).success) throw new DomainError('not_found');
  const parsedUserId = parse(idSchema, userId);
  await transaction(async (client) => {
    await lockWorkspace(client);
    await requireWorkspaceAdmin(actor, client);
    const {
      rows: [project],
    } = await client.query<{ id: Id; archived_at: Date | null }>(
      'select id, archived_at from projects where id=$1 for update',
      [projectId],
    );
    if (!project) throw new DomainError('not_found');

    const { rowCount: isCurrentAdmin } = await client.query(
      `select 1 from project_members
       where project_id=$1 and user_id=$2 and role='admin' and exited_at is null`,
      [projectId, parsedUserId],
    );
    if (!isCurrentAdmin) throw new DomainError('not_found');

    if (targetRole === 'member') {
      await client.query(
        `update project_members set role='member'
         where project_id=$1 and user_id=$2 and exited_at is null`,
        [projectId, parsedUserId],
      );
    } else {
      await client.query(
        `update project_members set exited_at=clock_timestamp()
         where project_id=$1 and user_id=$2 and exited_at is null`,
        [projectId, parsedUserId],
      );
    }

    if (project.archived_at === null) {
      try {
        await ensureProjectAdmin(client, projectId);
      } catch (error) {
        if (error instanceof DomainError && error.code === 'conflict') {
          throw new DomainError('conflict', '活跃项目至少保留一位已设置密码的有效管理员，请先补位后再操作');
        }
        throw error;
      }
    }
  });
}

export async function addProjectMember(actor: Actor, projectId: Id, rawLogin: string) {
  const login = parse(loginSchema, rawLogin);
  return transaction(async (client) => {
    await lockWorkspace(client);
    await lockProject(client, actor, projectId, 'admin');
    const {
      rows: [account],
    } = await client.query<{ id: Id }>('select id from accounts where login=$1 and disabled_at is null', [login]);
    if (!account) throw new DomainError('not_found');
    await client.query(
      `insert into project_members(project_id,user_id,role) values ($1,$2,'member')
      on conflict (project_id,user_id) do update set role='member',exited_at=null where project_members.exited_at is not null`,
      [projectId, account.id],
    );
  });
}

export async function setProjectMembership(actor: Actor, projectId: Id, userId: Id, role: ProjectRole | null) {
  return transaction(async (client) => {
    await lockWorkspace(client);
    await lockProject(client, actor, projectId, 'admin');
    parse(idSchema, userId);
    if (role === null) {
      const { rowCount } = await client.query(
        `update project_members set exited_at=clock_timestamp()
        where project_id=$1 and user_id=$2 and exited_at is null`,
        [projectId, userId],
      );
      if (!rowCount) throw new DomainError('not_found');
    } else {
      await requireActiveAccount(client, userId);
      await upsertMember(client, projectId, userId, role);
    }
    await ensureProjectAdmin(client, projectId);
  });
}
