import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  DomainError,
  idSchema,
  parse,
  tokenScopeSchema,
  type Actor,
  type Id,
  type TokenScope,
} from '@/shared/contracts';
import { db } from '../db';
import { digest, opaque, validSecret } from '../accounts/passwords';
import { requireProject, withProjectWriteTx } from '../projects/access';
import { authenticateWorkspaceToken, type WorkspaceTokenAuth } from './workspace-tokens';

const tokenInput = z.object({
  name: z.string().trim().min(1).max(120),
  expiresAt: z.iso.datetime({ offset: true }),
  allowComments: z.boolean().default(false),
  scope: tokenScopeSchema.default('read_only'),
});
export async function issueToken(
  actor: Actor,
  projectId: Id,
  raw: { name: string; expiresAt: string; allowComments?: boolean; scope?: TokenScope },
): Promise<{ id: Id; secret: string; scope: TokenScope }> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  const input = parse(tokenInput, raw);
  return withProjectWriteTx(actor, projectId, 'admin', async (client) => {
    const id = randomUUID(),
      secret = opaque();
    const result = await client.query(
      `insert into project_tokens(id,project_id,name,digest,issued_by,created_at,expires_at,allow_comments,scope)
      select $1,$2,$3,$4,$5,t,$6::timestamptz,$7,$8 from (select clock_timestamp() as t) stamp where $6::timestamptz>t`,
      [id, projectId, input.name, digest(secret), actor.userId, input.expiresAt, input.allowComments, input.scope],
    );
    if (!result.rowCount) throw new DomainError('invalid');
    return { id, secret, scope: input.scope };
  });
}

export async function revokeToken(actor: Actor, projectId: Id, tokenId: Id): Promise<void> {
  return withProjectWriteTx(
    actor,
    projectId,
    'admin',
    async (client) => {
      const { rowCount } = await client.query(
        `update project_tokens set revoked_at=coalesce(revoked_at,clock_timestamp()) where project_id=$1 and id=$2`,
        [projectId, parse(idSchema, tokenId)],
      );
      if (!rowCount) throw new DomainError('not_found');
    },
    { allowArchived: true },
  );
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
      scope: TokenScope;
    }>(
      `select t.id,t.name,
    a.display_name as "issuedBy",t.created_at as "createdAt",t.expires_at as "expiresAt",t.revoked_at as "revokedAt",
    t.allow_comments as "allowComments",t.scope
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
    `select id as "tokenId",project_id as "projectId",allow_comments as "allowComments",scope from project_tokens
    where digest=$1 and revoked_at is null and expires_at>clock_timestamp()`,
    [digest(secret)],
  );
  return token ? { kind: 'token', ...token } : null;
}

export type TbTokenAuth =
  | WorkspaceTokenAuth
  | {
      kind: 'project';
      tokenId: Id;
      projectId: Id;
      scope: TokenScope;
      allowComments: boolean;
      issuerUserId: Id;
      issuerLogin: string;
    };

export async function authenticateTbToken(secret: string): Promise<TbTokenAuth> {
  if (!validSecret(secret)) throw new DomainError('unauthenticated');
  const workspaceAuth = await authenticateWorkspaceToken(secret);
  if (workspaceAuth) return workspaceAuth;
  const {
    rows: [row],
  } = await db.query<{
    tokenId: Id;
    projectId: Id;
    scope: TokenScope;
    allowComments: boolean;
    issuerUserId: Id;
    issuerLogin: string;
    issuerActive: boolean;
    issuerIsAdmin: boolean;
  }>(
    `select t.id as "tokenId",
            t.project_id as "projectId",
            t.scope,
            t.allow_comments as "allowComments",
            t.issued_by as "issuerUserId",
            a.login as "issuerLogin",
            (a.disabled_at is null and a.password_hash is not null) as "issuerActive",
            (m.role = 'admin' and m.exited_at is null) as "issuerIsAdmin"
     from project_tokens t
     join accounts a on a.id = t.issued_by
     left join project_members m on m.project_id = t.project_id and m.user_id = t.issued_by
     where t.digest = $1
       and t.revoked_at is null
       and t.expires_at > clock_timestamp()`,
    [digest(secret)],
  );
  if (!row) throw new DomainError('unauthenticated');
  if (!row.issuerActive || !row.issuerIsAdmin) {
    throw new DomainError('forbidden', '令牌签发者已不再是该项目的活跃管理员');
  }
  return {
    kind: 'project',
    tokenId: row.tokenId,
    projectId: row.projectId,
    scope: row.scope,
    allowComments: row.allowComments,
    issuerUserId: row.issuerUserId,
    issuerLogin: row.issuerLogin,
  };
}

export function extractBearerSecret(request: Request): string | null {
  return request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1] ?? null;
}

export async function requireBearer(request: Request) {
  const secret = extractBearerSecret(request);
  const actor = secret ? await authenticateToken(secret) : null;
  if (!actor) throw new DomainError('unauthenticated');
  return actor;
}

export async function requireTbBearer(request: Request): Promise<TbTokenAuth> {
  const secret = extractBearerSecret(request);
  if (!secret) throw new DomainError('unauthenticated');
  return authenticateTbToken(secret);
}
