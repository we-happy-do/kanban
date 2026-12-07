import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { type Actor, type Id, DomainError, idSchema, itemTypeSchema, parse } from '@/shared/contracts';
import { db, transaction } from '../db';
import { planTemplate, visibleTemplate, writeTemplate } from '../work-items/template-definition';

export type ProjectRef = { id: Id; code: string; name: string };
export type Permission = 'read' | 'write' | 'admin';
export type ProjectRole = 'admin' | 'member';
export type ProjectMember = { id: Id; displayName: string; role: ProjectRole; active: boolean };
type Queryer = Pick<typeof db, 'query'>;
const projectInput = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Z0-9]{1,12}$/),
  name: z.string().trim().min(1).max(120),
  adminUserId: idSchema,
  templateId: idSchema.optional(),
});

export async function requireProject(
  actor: Actor,
  projectId: Id,
  permission: Permission,
  sql: Queryer = db,
): Promise<void> {
  if (!idSchema.safeParse(projectId).success) throw new DomainError('not_found');
  if (actor.kind === 'token') {
    if (actor.projectId !== projectId) throw new DomainError('not_found');
    if (permission !== 'read') throw new DomainError('forbidden');
    return;
  }
  const {
    rows: [member],
  } = await sql.query<{ role: ProjectRole }>(
    `select m.role from project_members m join accounts a on a.id=m.user_id
    where m.project_id=$1 and m.user_id=$2 and m.exited_at is null and a.disabled_at is null and a.password_hash is not null`,
    [projectId, actor.userId],
  );
  if (!member) throw new DomainError('not_found');
  if (permission === 'admin' && member.role !== 'admin') throw new DomainError('forbidden');
}

export async function lockProject(client: PoolClient, actor: Actor, projectId: Id, permission: 'write' | 'admin') {
  await requireProject(actor, projectId, permission, client);
  await client.query('select id from projects where id=$1 for update', [projectId]);
  await requireProject(actor, projectId, permission, client);
}

export async function listVisibleProjects(actor: Actor): Promise<ProjectRef[]> {
  const query =
    actor.kind === 'token'
      ? db.query<ProjectRef>('select id,code,name from projects where id=$1 order by code', [actor.projectId])
      : db.query<ProjectRef>(
          `select p.id,p.code,p.name from projects p join project_members m on m.project_id=p.id join accounts a on a.id=m.user_id
      where m.user_id=$1 and m.exited_at is null and a.disabled_at is null and a.password_hash is not null order by p.code`,
          [actor.userId],
        );
  return (await query).rows;
}

export async function getProject(actor: Actor, projectId: Id): Promise<ProjectRef> {
  await requireProject(actor, projectId, 'read');
  const {
    rows: [project],
  } = await db.query<ProjectRef>('select id,code,name from projects where id=$1', [projectId]);
  if (!project) throw new DomainError('not_found');
  return project;
}

export async function listProjectMembers(actor: Actor, projectId: Id): Promise<ProjectMember[]> {
  await requireProject(actor, projectId, 'read');
  return (
    await db.query<ProjectMember>(
      `select a.id, a.display_name as "displayName", m.role,
    m.exited_at is null and a.disabled_at is null as active from project_members m join accounts a on a.id=m.user_id
    where m.project_id=$1 order by a.display_name, a.id`,
      [projectId],
    )
  ).rows;
}

export async function requireWorkspaceAdmin(actor: Actor, sql: Queryer = db) {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  const { rowCount } = await sql.query(
    'select 1 from accounts where id=$1 and workspace_admin and disabled_at is null and password_hash is not null',
    [actor.userId],
  );
  if (!rowCount) throw new DomainError('forbidden');
}

export async function lockWorkspace(client: PoolClient) {
  await client.query('select id from workspace for update');
}

export async function requireActiveAccount(client: PoolClient, userId: Id) {
  const id = parse(idSchema, userId);
  if (!(await client.query('select 1 from accounts where id=$1 and disabled_at is null', [id])).rowCount)
    throw new DomainError('not_found');
}

export async function createProject(
  actor: Actor,
  raw: { code: string; name: string; adminUserId: Id; templateId?: Id },
): Promise<ProjectRef> {
  const input = parse(projectInput, raw);
  return transaction(async (client) => {
    await lockWorkspace(client);
    await requireWorkspaceAdmin(actor, client);
    await requireActiveAccount(client, input.adminUserId);
    if (
      !(await client.query('select 1 from accounts where id=$1 and password_hash is not null', [input.adminUserId]))
        .rowCount
    )
      throw new DomainError('conflict');
    const id = randomUUID();
    const {
      rows: [project],
    } = await client.query<ProjectRef>(
      `insert into projects(id,code,name) values ($1,$2,$3)
      on conflict (code) do nothing returning id,code,name`,
      [id, input.code, input.name],
    );
    if (!project) throw new DomainError('conflict');
    await client.query(`insert into project_members(project_id,user_id,role) values ($1,$2,'admin')`, [
      id,
      input.adminUserId,
    ]);
    await client.query('insert into project_counters(project_id) values ($1)', [id]);
    if (input.templateId) {
      const template = await visibleTemplate(client, null, input.templateId);
      await writeTemplate(client, id, template.definition, planTemplate(template, []));
    } else {
      const defaultId = randomUUID();
      await client.query(
        `insert into statuses(id,project_id,name,category,position,is_default) values
      ($2,$1,'未开始','unstarted',1,true),($3,$1,'进行中','started',2,false),($4,$1,'已完成','completed',3,false)`,
        [id, defaultId, randomUUID(), randomUUID()],
      );
      await client.query(
        `insert into project_type_defaults(project_id,item_type,status_id)
      select $1,t,$2 from unnest($3::text[]) t`,
        [id, defaultId, itemTypeSchema.options],
      );
    }
    return project;
  });
}
