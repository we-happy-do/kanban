import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  type Actor,
  type Id,
  type Scope,
  type StatusCategory,
  type StatusColor,
  DomainError,
  idSchema,
  parse,
  statusCategorySchema,
  statusColorSchema,
} from '../contracts';
import { db, transaction } from '../db';
import { lockProject, requireProject } from '../projects/access';
import type { Iteration, Status } from './types';

const label = z.string().trim().min(1).max(120);
const iterationSchema = z
  .object({ id: idSchema.optional(), name: label, startsOn: z.iso.date(), endsOn: z.iso.date() })
  .refine((x) => x.endsOn >= x.startsOn);
const iterationColumns = `id,name,starts_on::text as "startsOn",ends_on::text as "endsOn",archived_at as "archivedAt"`;
type IterationRow = Omit<Iteration, 'archivedAt'> & { archivedAt: Date | null };
const mapIteration = (row: IterationRow): Iteration => ({ ...row, archivedAt: row.archivedAt?.toISOString() ?? null });
const statusColumns = 'id,name,category,color,position,enabled,is_default as "isDefault"';
const statusInputSchema = z.object({
  id: idSchema.optional(),
  name: label,
  category: statusCategorySchema.optional(),
  color: statusColorSchema.nullable().optional(),
});

export async function requireScope(
  projectId: Id,
  scope: Scope,
  { sql = db, writable = false }: { sql?: Pick<typeof db, 'query'>; writable?: boolean } = {},
) {
  if (scope.kind === 'backlog') return;
  if (!idSchema.safeParse(scope.iterationId).success) throw new DomainError('not_found');
  const {
    rows: [row],
  } = await sql.query<{ archived_at: Date | null }>(
    'select archived_at from iterations where project_id=$1 and id=$2',
    [projectId, scope.iterationId],
  );
  if (!row) throw new DomainError('not_found');
  if (writable && row.archived_at) throw new DomainError('conflict');
}

export async function listIterations(actor: Actor, projectId: Id): Promise<Iteration[]> {
  await requireProject(actor, projectId, 'read');
  return (
    await db.query<IterationRow>(
      `select ${iterationColumns} from iterations where project_id=$1 order by archived_at nulls first,starts_on desc,id`,
      [projectId],
    )
  ).rows.map(mapIteration);
}

export async function saveIteration(
  actor: Actor,
  projectId: Id,
  raw: { id?: Id; name: string; startsOn: string; endsOn: string },
): Promise<Iteration> {
  const input = parse(iterationSchema, raw);
  return transaction(async (client) => {
    await lockProject(client, actor, projectId, 'admin');
    const values = [projectId, input.id ?? randomUUID(), input.name, input.startsOn, input.endsOn];
    const {
      rows: [row],
    } = await client.query<IterationRow>(
      input.id
        ? `update iterations set name=$3,starts_on=$4,ends_on=$5 where project_id=$1 and id=$2 returning ${iterationColumns}`
        : `insert into iterations(project_id,id,name,starts_on,ends_on) values ($1,$2,$3,$4,$5) returning ${iterationColumns}`,
      values,
    );
    if (!row) throw new DomainError('not_found');
    return mapIteration(row);
  });
}

export async function setIterationArchived(actor: Actor, projectId: Id, id: Id, archived: boolean) {
  return transaction(async (client) => {
    await lockProject(client, actor, projectId, 'admin');
    const { rowCount } = await client.query(
      `update iterations set archived_at=case when $3 then coalesce(archived_at,clock_timestamp()) end where project_id=$1 and id=$2`,
      [projectId, parse(idSchema, id), archived],
    );
    if (!rowCount) throw new DomainError('not_found');
  });
}

export async function listStatuses(actor: Actor, projectId: Id): Promise<Status[]> {
  await requireProject(actor, projectId, 'read');
  return (
    await db.query<Status>(`select ${statusColumns} from statuses where project_id=$1 order by position,id`, [
      projectId,
    ])
  ).rows;
}

export async function saveStatus(
  actor: Actor,
  projectId: Id,
  raw: { id?: Id; name: string; category?: StatusCategory; color?: StatusColor | null },
): Promise<Status> {
  const input = parse(statusInputSchema, raw);
  const hasColor = input.color !== undefined;
  const colorValue = input.color ?? null;
  return transaction(async (client) => {
    await lockProject(client, actor, projectId, 'admin');
    if (!input.id && !input.category) throw new DomainError('invalid');
    const {
      rows: [row],
    } = input.id
      ? await client.query<Status>(
          `update statuses set name=$3, color=case when $4::boolean then $5::text else color end where project_id=$1 and id=$2 returning ${statusColumns}`,
          [projectId, input.id, input.name, hasColor, colorValue],
        )
      : await client.query<Status>(
          `insert into statuses(project_id,id,name,category,color,position) values
          ($1,$2,$3,$4,$5::text,(select coalesce(max(position),0)+1 from statuses where project_id=$1)) returning ${statusColumns}`,
          [projectId, randomUUID(), input.name, input.category, colorValue],
        );
    if (!row) throw new DomainError('not_found');
    return row;
  });
}

async function status(client: PoolClient, projectId: Id, id: Id) {
  const {
    rows: [row],
  } = await client.query<Status>(`select ${statusColumns} from statuses where project_id=$1 and id=$2`, [
    projectId,
    parse(idSchema, id),
  ]);
  if (!row) throw new DomainError('not_found');
  return row;
}

export async function setStatusEnabled(actor: Actor, projectId: Id, id: Id, enabled: boolean) {
  return transaction(async (client) => {
    await lockProject(client, actor, projectId, 'admin');
    const row = await status(client, projectId, id);
    if (row.enabled === enabled) return;
    if (!enabled) {
      if (
        row.isDefault ||
        !(
          await client.query(`select 1 from statuses where project_id=$1 and category=$2 and enabled and id<>$3`, [
            projectId,
            row.category,
            id,
          ])
        ).rowCount ||
        (
          await client.query(
            `select 1 from work_items where project_id=$1 and status_id=$2 and archived_at is null limit 1`,
            [projectId, id],
          )
        ).rowCount
      )
        throw new DomainError('conflict');
    }
    await client.query('update statuses set enabled=$3 where project_id=$1 and id=$2', [projectId, id, enabled]);
  });
}

export async function setDefaultStatus(actor: Actor, projectId: Id, id: Id) {
  return transaction(async (client) => {
    await lockProject(client, actor, projectId, 'admin');
    const row = await status(client, projectId, id);
    if (!row.enabled || row.category !== 'unstarted') throw new DomainError('invalid');
    await client.query('update statuses set is_default=false where project_id=$1 and is_default', [projectId]);
    await client.query('update statuses set is_default=true where project_id=$1 and id=$2', [projectId, id]);
  });
}

export async function reorderStatus(actor: Actor, projectId: Id, id: Id, direction: 'up' | 'down') {
  return transaction(async (client) => {
    await lockProject(client, actor, projectId, 'admin');
    const all = (
      await client.query<Status>(`select ${statusColumns} from statuses where project_id=$1 order by position,id`, [
        projectId,
      ])
    ).rows;
    const index = all.findIndex((row) => row.id === parse(idSchema, id));
    if (index < 0) throw new DomainError('not_found');
    const other = all[index + (direction === 'up' ? -1 : 1)];
    if (other)
      await client.query(
        `update statuses set position=case when id=$2 then $3 else $4 end where project_id=$1 and id in ($2,$5)`,
        [projectId, id, other.position, all[index].position, other.id],
      );
  });
}
