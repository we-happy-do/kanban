import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  type Actor,
  type Id,
  type ProjectColor,
  type TokenScope,
  DomainError,
  idSchema,
  itemTypeSchema,
  parse,
  postgresText,
  projectColorSchema,
} from '@/shared/contracts';
import type { BuiltinRequiredFieldKey } from '@/shared/work-item-types';
import { db, transaction } from '../db';
import { planTemplate, visibleTemplate, writeTemplate } from '../work-items/template-definition';
import { cloneProjectConfigurationInTx, projectCloneOptionsSchema, type ProjectCloneOptions } from './clone';

export type ProjectRef = {
  id: Id;
  code: string;
  name: string;
  description: string;
  color: ProjectColor | null;
  archivedAt: string | null;
  requiredBuiltinFields: BuiltinRequiredFieldKey[];
};
export type ProjectDbRow = Omit<ProjectRef, 'archivedAt'> & { archivedAt: Date | null };
export const projectColumns =
  'id,code,name,description,color,archived_at as "archivedAt",required_builtin_fields as "requiredBuiltinFields"';
export const projectColumnsWithAlias = (alias: string) =>
  `${alias}.id,${alias}.code,${alias}.name,${alias}.description,${alias}.color,${alias}.archived_at as "archivedAt",${alias}.required_builtin_fields as "requiredBuiltinFields"`;
export function mapProjectRow(row: ProjectDbRow): ProjectRef {
  return {
    ...row,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    requiredBuiltinFields: row.requiredBuiltinFields ?? [],
  };
}
export type Permission = 'read' | 'write' | 'admin';
export type ProjectRole = 'admin' | 'member';
export const LOCAL_ADMIN_LOGIN = 'admin';
export type ProjectMember = { id: Id; displayName: string; role: ProjectRole; active: boolean; assignable: boolean };
type Queryer = Pick<typeof db, 'query'>;
const projectInput = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[A-Z0-9]{1,12}$/),
    name: postgresText.trim().min(1).max(120),
    description: postgresText.trim().max(500).optional(),
    color: projectColorSchema.nullable().optional(),
    adminUserId: idSchema,
    templateId: idSchema.optional(),
    cloneFromProjectId: idSchema.optional(),
    cloneOptions: projectCloneOptionsSchema.optional(),
  })
  .refine((data) => !(data.templateId && data.cloneFromProjectId), {
    message: '流程模板与克隆项目不能同时指定',
  });

const projectRoleScope = new AsyncLocalStorage<Map<string, Promise<ProjectRole | null>>>();

export type TbRemoteTxContext =
  | { kind: 'workspace'; tokenId: Id; scope: TokenScope; issuerUserId: Id }
  | { kind: 'project'; tokenId: Id; projectId: Id; issuerUserId: Id };

const tbRemoteTxScope = new AsyncLocalStorage<TbRemoteTxContext>();

export function withTbRemoteTxContext<T>(ctx: TbRemoteTxContext, fn: () => Promise<T>): Promise<T> {
  return tbRemoteTxScope.run(ctx, fn);
}

export function isWorkspaceRemoteTx(): boolean {
  return tbRemoteTxScope.getStore()?.kind === 'workspace';
}

async function assertWorkspaceRemoteWriteTokenInTx(
  client: PoolClient,
  remote: Extract<TbRemoteTxContext, { kind: 'workspace' }>,
): Promise<void> {
  const {
    rows: [row],
  } = await client.query<{
    scope: TokenScope;
    issuerActiveWorkspaceAdmin: boolean;
  }>(
    `select t.scope,
            (a.workspace_admin and a.disabled_at is null and a.password_hash is not null) as "issuerActiveWorkspaceAdmin"
     from workspace_tokens t
     join accounts a on a.id = t.issued_by
     where t.id = $1
       and t.issued_by = $2
       and t.revoked_at is null
       and t.expires_at > clock_timestamp()
     for share of t, a`,
    [remote.tokenId, remote.issuerUserId],
  );
  if (!row) {
    throw new DomainError('unauthenticated', '全局令牌已吊销或过期');
  }
  if (row.scope !== 'read_write') {
    throw new DomainError('forbidden', '当前令牌为仅读权限，不允许执行写操作');
  }
  if (!row.issuerActiveWorkspaceAdmin) {
    throw new DomainError('forbidden', '全局令牌签发者已不再是活跃工作区管理员');
  }
}

async function assertProjectRemoteWriteTokenInTx(
  client: PoolClient,
  remote: Extract<TbRemoteTxContext, { kind: 'project' }>,
  projectId?: Id,
): Promise<void> {
  if (projectId !== undefined && remote.projectId !== projectId) {
    throw new DomainError('forbidden', '单项目远程令牌不允许写入其他项目');
  }
  const {
    rows: [row],
  } = await client.query<{
    scope: TokenScope;
    issuerActive: boolean;
    issuerIsAdmin: boolean;
  }>(
    `select t.scope,
            (a.disabled_at is null and a.password_hash is not null) as "issuerActive",
            (m.role = 'admin' and m.exited_at is null) as "issuerIsAdmin"
     from project_tokens t
     join accounts a on a.id = t.issued_by
     left join project_members m on m.project_id = t.project_id and m.user_id = t.issued_by
     where t.id = $1
       and t.project_id = $2
       and t.issued_by = $3
       and t.revoked_at is null
       and t.expires_at > clock_timestamp()
     for share of t`,
    [remote.tokenId, remote.projectId, remote.issuerUserId],
  );
  if (!row) {
    throw new DomainError('unauthenticated', '项目令牌已吊销或过期');
  }
  if (row.scope !== 'read_write') {
    throw new DomainError('forbidden', '当前令牌为仅读权限，不允许执行写操作');
  }
  if (!row.issuerActive || !row.issuerIsAdmin) {
    throw new DomainError('forbidden', '令牌签发者已不再是该项目的活跃管理员');
  }
}

export async function assertTbRemoteWriteTokenInTx(client: PoolClient, projectId?: Id): Promise<void> {
  const remote = tbRemoteTxScope.getStore();
  if (!remote) return;
  if (remote.kind === 'workspace') {
    await assertWorkspaceRemoteWriteTokenInTx(client, remote);
    return;
  }
  await assertProjectRemoteWriteTokenInTx(client, remote, projectId);
}

/**
 * Deduplicates read-only `requireProject` membership lookups within a single
 * request / server action execution without caching across requests.
 */
export function withProjectAccessScope<T>(fn: () => Promise<T>): Promise<T> {
  if (projectRoleScope.getStore()) return fn();
  return projectRoleScope.run(new Map(), fn);
}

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
  if (tbRemoteTxScope.getStore()?.kind === 'workspace') {
    const { rowCount } = await sql.query('select 1 from projects where id=$1', [projectId]);
    if (!rowCount) throw new DomainError('not_found');
    return;
  }
  const store = sql === db ? projectRoleScope.getStore() : undefined;
  let role: ProjectRole | null;
  if (store) {
    const key = `${actor.userId}:${projectId}`;
    let pending = store.get(key);
    if (!pending) {
      pending = sql
        .query<{ role: ProjectRole }>(
          `select m.role from project_members m join accounts a on a.id=m.user_id
    where m.project_id=$1 and m.user_id=$2 and m.exited_at is null and a.disabled_at is null and a.password_hash is not null`,
          [projectId, actor.userId],
        )
        .then(({ rows: [member] }) => member?.role ?? null)
        .catch((err) => {
          store.delete(key);
          throw err;
        });
      store.set(key, pending);
    }
    role = await pending;
  } else {
    const {
      rows: [member],
    } = await sql.query<{ role: ProjectRole }>(
      `select m.role from project_members m join accounts a on a.id=m.user_id
    where m.project_id=$1 and m.user_id=$2 and m.exited_at is null and a.disabled_at is null and a.password_hash is not null`,
      [projectId, actor.userId],
    );
    role = member?.role ?? null;
  }
  if (!role) throw new DomainError('not_found');
  if (permission === 'admin' && role !== 'admin') throw new DomainError('forbidden');
}

export async function lockProject(
  client: PoolClient,
  actor: Actor,
  projectId: Id,
  permission: 'write' | 'admin',
  options?: { allowArchived?: boolean },
): Promise<void> {
  await requireProject(actor, projectId, permission, client);
  const {
    rows: [row],
  } = await client.query<{ archived_at: Date | null }>('select archived_at from projects where id=$1 for update', [
    projectId,
  ]);
  if (!row) throw new DomainError('not_found');
  if (row.archived_at && !options?.allowArchived) {
    throw new DomainError('conflict', '项目已归档，当前为只读状态');
  }
  await requireProject(actor, projectId, permission, client);
  await assertTbRemoteWriteTokenInTx(client, projectId);
}

export async function listVisibleProjects(
  actor: Actor,
  options?: { includeArchived?: boolean },
): Promise<ProjectRef[]> {
  if (actor.kind === 'token') {
    const { rows } = await db.query<ProjectDbRow>(`select ${projectColumns} from projects where id=$1 order by code`, [
      actor.projectId,
    ]);
    return rows.map(mapProjectRow);
  }
  const includeArchived = options?.includeArchived ?? false;
  if (tbRemoteTxScope.getStore()?.kind === 'workspace') {
    const { rows } = await db.query<ProjectDbRow>(
      `select ${projectColumns}
       from projects
       ${includeArchived ? '' : 'where archived_at is null'}
       order by archived_at is not null asc, code asc`,
    );
    return rows.map(mapProjectRow);
  }
  const { rows } = await db.query<ProjectDbRow>(
    `select ${projectColumnsWithAlias('p')}
     from projects p
     join project_members m on m.project_id=p.id
     join accounts a on a.id=m.user_id
     where m.user_id=$1
       and m.exited_at is null
       and a.disabled_at is null
       and a.password_hash is not null
       ${includeArchived ? '' : 'and p.archived_at is null'}
     order by p.archived_at is not null asc, p.code asc`,
    [actor.userId],
  );
  return rows.map(mapProjectRow);
}

export async function getProject(actor: Actor, projectId: Id): Promise<ProjectRef> {
  await requireProject(actor, projectId, 'read');
  const {
    rows: [project],
  } = await db.query<ProjectDbRow>(`select ${projectColumns} from projects where id=$1`, [projectId]);
  if (!project) throw new DomainError('not_found');
  return mapProjectRow(project);
}

export async function listProjectMembers(actor: Actor, projectId: Id): Promise<ProjectMember[]> {
  await requireProject(actor, projectId, 'read');
  return (
    await db.query<ProjectMember>(
      `select a.id, a.display_name as "displayName", m.role,
    m.exited_at is null and a.disabled_at is null as active,
    a.login <> $2 as assignable from project_members m join accounts a on a.id=m.user_id
    where m.project_id=$1 order by a.display_name, a.id`,
      [projectId, LOCAL_ADMIN_LOGIN],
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
  await assertTbRemoteWriteTokenInTx(client);
}

export async function requireActiveAccount(client: PoolClient, userId: Id) {
  const id = parse(idSchema, userId);
  if (!(await client.query('select 1 from accounts where id=$1 and disabled_at is null', [id])).rowCount)
    throw new DomainError('not_found');
}

export async function withProjectWriteTx<T>(
  actor: Actor,
  projectId: Id,
  permission: 'write' | 'admin',
  run: (client: PoolClient) => Promise<T>,
  options?: { allowArchived?: boolean },
): Promise<T> {
  return transaction(async (client) => {
    await lockProject(client, actor, projectId, permission, options);
    return run(client);
  });
}

export async function withWorkspaceWriteTx<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
  return transaction(async (client) => {
    await lockWorkspace(client);
    return run(client);
  });
}

export async function withWorkspaceAdminTx<T>(actor: Actor, run: (client: PoolClient) => Promise<T>): Promise<T> {
  return withWorkspaceWriteTx(async (client) => {
    await requireWorkspaceAdmin(actor, client);
    return run(client);
  });
}

export async function createProject(
  actor: Actor,
  raw: {
    code: string;
    name: string;
    description?: string;
    color?: ProjectColor | null;
    adminUserId: Id;
    templateId?: Id;
    cloneFromProjectId?: Id;
    cloneOptions?: ProjectCloneOptions;
  },
): Promise<ProjectRef> {
  const input = parse(projectInput, raw);
  return withWorkspaceAdminTx(actor, async (client) => {
    await requireActiveAccount(client, input.adminUserId);
    if (
      !(await client.query('select 1 from accounts where id=$1 and password_hash is not null', [input.adminUserId]))
        .rowCount
    )
      throw new DomainError('conflict');
    const id = randomUUID();
    const {
      rows: [project],
    } = await client.query<ProjectDbRow>(
      `insert into projects(id,code,name,description,color) values ($1,$2,$3,$4,$5)
      on conflict (code) do nothing returning ${projectColumns}`,
      [id, input.code, input.name, input.description ?? '', input.color ?? null],
    );
    if (!project) throw new DomainError('conflict');
    await client.query(`insert into project_members(project_id,user_id,role) values ($1,$2,'admin')`, [
      id,
      input.adminUserId,
    ]);
    await client.query('insert into project_counters(project_id) values ($1)', [id]);
    if (input.cloneFromProjectId) {
      await cloneProjectConfigurationInTx(client, input.cloneFromProjectId, id, input.cloneOptions);
    } else if (input.templateId) {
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
    return mapProjectRow(project);
  });
}
