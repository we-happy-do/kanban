'use server';

import { revalidatePath } from 'next/cache';
import { parse, tokenScopeSchema, type Id } from '@/shared/contracts';
import { issueToken, revokeToken } from '@/server/integrations/tokens';
import { withProtectedAction } from './session';

export type TokenState = { secret?: string; error?: string; revoked?: boolean };

export async function issueProjectToken(projectId: Id, _state: TokenState, form: FormData): Promise<TokenState> {
  return withProtectedAction(
    async (actor) => {
      const rawScope = String(form.get('scope') ?? 'read_only');
      const scope = parse(tokenScopeSchema, rawScope);
      const secret = await issueToken(actor, projectId, {
        name: String(form.get('name') ?? ''),
        expiresAt: String(form.get('expiresAt') ?? ''),
        allowComments: form.get('allowComments') === 'on',
        scope,
      });
      revalidatePath(`/projects/${projectId}/settings/tokens`);
      return { secret: secret.secret };
    },
    () => ({ error: '无法签发，请检查权限、名称和带时区的未来到期时间。' }),
  );
}

export async function revokeProjectToken(projectId: Id, tokenId: Id): Promise<TokenState> {
  return withProtectedAction(
    async (actor) => {
      await revokeToken(actor, projectId, tokenId);
      revalidatePath(`/projects/${projectId}/settings/tokens`);
      return { revoked: true };
    },
    () => ({ error: '无法撤销，请检查权限或刷新页面。' }),
  );
}
