import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DomainError, idSchema, parse, scopeSchema, type Actor, type Id, type Scope } from '@/shared/contracts';
import { db, transaction } from '../db';
import { lockProject, requireProject } from '../projects/access';
import { requireScope } from '../work-items/settings';
import { scopeId } from '../work-items/types';
import { configFromQuery, defaultView, viewConfigSchema, type ViewConfig } from './queries';

const backlog: Scope = { kind: 'backlog' };
export function urlScope(raw: string | undefined): Scope | undefined {
  if (raw === undefined) return;
  if (raw === 'backlog') return backlog;
  if (!idSchema.safeParse(raw).success) throw new DomainError('not_found');
  return { kind: 'iteration', iterationId: raw.toLowerCase() };
}

export async function resolveScope(actor: Actor, projectId: Id, explicit?: Scope): Promise<Scope> {
  await requireProject(actor, projectId, 'read');
  if (explicit) {
    await requireScope(projectId, explicit);
    return explicit;
  }
  if (actor.kind === 'token') return backlog;
  const {
    rows: [row],
  } = await db.query<{ iteration_id: Id }>(
    `select i.id as iteration_id from range_preferences r join iterations i
    on i.project_id=r.project_id and i.id=r.iteration_id where r.project_id=$1 and r.user_id=$2 and i.archived_at is null`,
    [projectId, actor.userId],
  );
  return row ? { kind: 'iteration', iterationId: row.iteration_id } : backlog;
}

export async function rememberScope(actor: Actor, projectId: Id, raw: Scope) {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  const scope = parse(scopeSchema, raw);
  await transaction(async (client) => {
    await requireProject(actor, projectId, 'read', client);
    const {
      rows: [project],
    } = await client.query<{ archived_at: Date | null }>('select archived_at from projects where id=$1', [projectId]);
    if (!project) throw new DomainError('not_found');
    if (project.archived_at) {
      await requireScope(projectId, scope, { sql: client });
      return;
    }
    await lockProject(client, actor, projectId, 'write');
    await requireScope(projectId, scope, { sql: client });
    await client.query(
      `insert into range_preferences(project_id,user_id,iteration_id) values($1,$2,$3)
      on conflict (project_id,user_id) do update set iteration_id=excluded.iteration_id`,
      [projectId, actor.userId, scopeId(scope)],
    );
  });
}

export type SavedView = { id: Id; name: string; kind: 'team' | 'personal'; config: ViewConfig };
const fields = `id,name,case when owner_id is null then 'team' else 'personal' end as kind,config`;
const saveSchema = z.object({
  id: idSchema.optional(),
  name: z.string().trim().min(1).max(100),
  kind: z.enum(['team', 'personal']),
  config: viewConfigSchema,
});
export async function listViews(actor: Actor, projectId: Id): Promise<SavedView[]> {
  await requireProject(actor, projectId, 'read');
  return (
    await db.query<SavedView>(
      `select ${fields} from saved_views where project_id=$1 and (owner_id is null or owner_id=$2)
    order by owner_id nulls first,name,id`,
      [projectId, actor.kind === 'user' ? actor.userId : null],
    )
  ).rows;
}

export function viewSelection(views: SavedView[], chosen?: string, override?: string) {
  const selected = views.find((v) => v.id === chosen);
  const unavailable = !!chosen && !selected;
  const custom = configFromQuery(override);
  return {
    selected,
    unavailable,
    custom,
    config: unavailable ? defaultView : (custom ?? selected?.config ?? defaultView),
  };
}

export async function saveView(
  actor: Actor,
  projectId: Id,
  raw: { id?: Id; name: string; kind: SavedView['kind']; config: ViewConfig },
): Promise<SavedView> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  const input = parse(saveSchema, raw);
  return transaction(async (client) => {
    await lockProject(client, actor, projectId, input.kind === 'team' ? 'admin' : 'write');
    const owner = input.kind === 'team' ? null : actor.userId;
    const duplicate = await client.query(
      `select id from saved_views where project_id=$1 and owner_id is not distinct from $2::uuid
      and name=$3 and id is distinct from $4::uuid`,
      [projectId, owner, input.name, input.id ?? null],
    );
    if (duplicate.rowCount) throw new DomainError('conflict');
    const data = [projectId, input.id ?? randomUUID(), owner, input.name, input.config];
    const {
      rows: [row],
    } = await client.query<SavedView>(
      input.id
        ? `update saved_views set name=$4,config=$5 where project_id=$1 and id=$2 and owner_id is not distinct from $3::uuid returning ${fields}`
        : `insert into saved_views(project_id,id,owner_id,name,config) values($1,$2,$3,$4,$5) returning ${fields}`,
      data,
    );
    if (!row) throw new DomainError('not_found');
    return row;
  });
}

export async function deleteView(actor: Actor, projectId: Id, id: Id) {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  return transaction(async (client) => {
    await lockProject(client, actor, projectId, 'write');
    const {
      rows: [row],
    } = await client.query<{ owner_id: Id | null }>(
      `select owner_id from saved_views where project_id=$1 and id=$2
      and (owner_id is null or owner_id=$3)`,
      [projectId, parse(idSchema, id), actor.userId],
    );
    if (!row) throw new DomainError('not_found');
    if (!row.owner_id) await requireProject(actor, projectId, 'admin', client);
    await client.query('delete from saved_views where project_id=$1 and id=$2', [projectId, id]);
  });
}
