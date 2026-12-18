import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  DomainError,
  idSchema,
  parse,
  postgresText,
  tokenScopeSchema,
  type Actor,
  type Id,
  type TokenScope,
} from '@/shared/contracts';
import { digest, opaque, validSecret } from '../accounts/passwords';
import { db } from '../db';
import { requireWorkspaceAdmin, withWorkspaceAdminTx } from '../projects/access';

export type WorkspaceTokenRecord = {
  id: Id;
  name: string;
  issuedBy: string;
  issuedByLogin: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  allowComments: boolean;
  scope: TokenScope;
};

export type WorkspaceTokenAuth = {
  kind: 'workspace';
  tokenId: Id;
  scope: TokenScope;
  allowComments: boolean;
  issuerUserId: Id;
  issuerLogin: string;
};

const workspaceTokenInput = z.object({
  name: postgresText.trim().min(1).max(120),
  expiresAt: z.iso.datetime({ offset: true }),
  allowComments: z.boolean().default(false),
  scope: tokenScopeSchema.default('read_only'),
});

export async function issueWorkspaceToken(
  actor: Actor,
  raw: { name: string; expiresAt: string; allowComments?: boolean; scope?: TokenScope },
): Promise<{ id: Id; secret: string; scope: TokenScope; allowComments: boolean }> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  const input = parse(workspaceTokenInput, raw);
  return withWorkspaceAdminTx(actor, async (client) => {
    const id = randomUUID();
    const secret = opaque();
    const result = await client.query(
      `insert into workspace_tokens(id,name,digest,issued_by,created_at,expires_at,allow_comments,scope)
       select $1,$2,$3,$4,t,$5::timestamptz,$6,$7 from (select clock_timestamp() as t) stamp where $5::timestamptz>t`,
      [id, input.name, digest(secret), actor.userId, input.expiresAt, input.allowComments, input.scope],
    );
    if (!result.rowCount) throw new DomainError('invalid');
    return { id, secret, scope: input.scope, allowComments: input.allowComments };
  });
}

export async function listWorkspaceTokens(actor: Actor): Promise<WorkspaceTokenRecord[]> {
  await requireWorkspaceAdmin(actor);
  return (
    await db.query<WorkspaceTokenRecord>(
      `select t.id,
              t.name,
              a.display_name as "issuedBy",
              a.login as "issuedByLogin",
              t.created_at as "createdAt",
              t.expires_at as "expiresAt",
              t.revoked_at as "revokedAt",
              t.allow_comments as "allowComments",
              t.scope
       from workspace_tokens t
       join accounts a on a.id = t.issued_by
       order by t.created_at desc, t.id`,
    )
  ).rows;
}

export async function revokeWorkspaceToken(actor: Actor, tokenId: Id): Promise<void> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  return withWorkspaceAdminTx(actor, async (client) => {
    const { rowCount } = await client.query(
      `update workspace_tokens set revoked_at=coalesce(revoked_at,clock_timestamp()) where id=$1`,
      [parse(idSchema, tokenId)],
    );
    if (!rowCount) throw new DomainError('not_found');
  });
}

export async function authenticateWorkspaceToken(secret: string): Promise<WorkspaceTokenAuth | null> {
  if (!validSecret(secret)) return null;
  const {
    rows: [row],
  } = await db.query<{
    tokenId: Id;
    scope: TokenScope;
    allowComments: boolean;
    issuerUserId: Id;
    issuerLogin: string;
    issuerActiveWorkspaceAdmin: boolean;
  }>(
    `select t.id as "tokenId",
            t.scope,
            t.allow_comments as "allowComments",
            t.issued_by as "issuerUserId",
            a.login as "issuerLogin",
            (a.workspace_admin and a.disabled_at is null and a.password_hash is not null) as "issuerActiveWorkspaceAdmin"
     from workspace_tokens t
     join accounts a on a.id = t.issued_by
     where t.digest = $1
       and t.revoked_at is null
       and t.expires_at > clock_timestamp()`,
    [digest(secret)],
  );
  if (!row) return null;
  if (!row.issuerActiveWorkspaceAdmin) {
    throw new DomainError('forbidden', '全局令牌签发者已不再是活跃工作区管理员');
  }
  return {
    kind: 'workspace',
    tokenId: row.tokenId,
    scope: row.scope,
    allowComments: row.allowComments,
    issuerUserId: row.issuerUserId,
    issuerLogin: row.issuerLogin,
  };
}
