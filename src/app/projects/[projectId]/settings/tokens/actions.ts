'use server';

import { revalidatePath } from 'next/cache';
import { requirePageActor, requireSameOrigin } from '@/app/login/session';
import { DomainError, type Id } from '@/shared/contracts';
import { issueToken, revokeToken } from '@/server/integrations/tokens';

export type TokenState = { secret?: string; error?: string; revoked?: boolean };
export async function issueProjectToken(projectId: Id, _state: TokenState, form: FormData): Promise<TokenState> {
  const actor = await requirePageActor();
  try {
    await requireSameOrigin();
    const secret = await issueToken(actor, projectId, {
      name: String(form.get('name') ?? ''),
      expiresAt: String(form.get('expiresAt') ?? ''),
      allowComments: form.get('allowComments') === 'on',
    });
    revalidatePath(`/projects/${projectId}/settings/tokens`);
    return { secret: secret.secret };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { error: '无法签发，请检查权限、名称和带时区的未来到期时间。' };
  }
}
export async function revokeProjectToken(projectId: Id, tokenId: Id): Promise<TokenState> {
  const actor = await requirePageActor();
  try {
    await requireSameOrigin();
    await revokeToken(actor, projectId, tokenId);
    revalidatePath(`/projects/${projectId}/settings/tokens`);
    return { revoked: true };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { error: '无法撤销，请检查权限或刷新页面。' };
  }
}
