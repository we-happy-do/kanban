import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DomainError, idSchema, parse, type Actor, type Id } from '@/shared/contracts';
import { db, transaction } from '../db';
import { digest, opaque, validSecret } from '../accounts/passwords';
import { lockProject, requireProject } from '../projects/access';

const tokenInput = z.object({
  name: z.string().trim().min(1).max(120),
  expiresAt: z.iso.datetime({ offset: true }),
  allowComments: z.boolean().default(false),
});
export async function issueToken(
  actor: Actor,
  projectId: Id,
  raw: { name: string; expiresAt: string; allowComments?: boolean },
): Promise<{ id: Id; secret: string }> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  const input = parse(tokenInput, raw);
  return transaction(async (client) => {
    await lockProject(client, actor, projectId, 'admin');
    const id = randomUUID(),
      secret = opaque();
    const result = await client.query(
      `insert into project_tokens(id,project_id,name,digest,issued_by,created_at,expires_at,allow_comments)
      select $1,$2,$3,$4,$5,t,$6::timestamptz,$7 from (select clock_timestamp() as t) stamp where $6::timestamptz>t`,
      [id, projectId, input.name, digest(secret), actor.userId, input.expiresAt, input.allowComments],
    );
    if (!result.rowCount) throw new DomainError('invalid');
    return { id, secret };
  });
}

export async function revokeToken(actor: Actor, projectId: Id, tokenId: Id): Promise<void> {
  return transaction(async (client) => {
    await lockProject(client, actor, projectId, 'admin', { allowArchived: true });
    const { rowCount } = await client.query(
      `update project_tokens set revoked_at=coalesce(revoked_at,clock_timestamp()) where project_id=$1 and id=$2`,
      [projectId, parse(idSchema, tokenId)],
    );
    if (!rowCount) throw new DomainError('not_found');
  });
}

export async function listTokens(actor: Actor, projectId: Id) {
  await requireProject(actor, projectId, 'admin');
  return (
    await db.query<{
      id: Id;
      name: string;
      issuedBy: string;
      createdAt: Date;
      expiresAt: Date;
      revokedAt: Date | null;
      allowComments: boolean;
    }>(
      `select t.id,t.name,
    a.display_name as "issuedBy",t.created_at as "createdAt",t.expires_at as "expiresAt",t.revoked_at as "revokedAt",
    t.allow_comments as "allowComments"
    from project_tokens t join accounts a on a.id=t.issued_by where t.project_id=$1 order by t.created_at desc,t.id`,
      [projectId],
    )
  ).rows;
}

export async function authenticateToken(secret: string): Promise<Extract<Actor, { kind: 'token' }> | null> {
  if (!validSecret(secret)) return null;
  const {
    rows: [token],
  } = await db.query<Omit<Extract<Actor, { kind: 'token' }>, 'kind'>>(
    `select id as "tokenId",project_id as "projectId",allow_comments as "allowComments" from project_tokens
    where digest=$1 and revoked_at is null and expires_at>clock_timestamp()`,
    [digest(secret)],
  );
  return token ? { kind: 'token', ...token } : null;
}

export async function requireBearer(request: Request) {
  const secret = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1];
  const actor = secret ? await authenticateToken(secret) : null;
  if (!actor) throw new DomainError('unauthenticated');
  return actor;
}
