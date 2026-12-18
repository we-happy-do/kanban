import { issueWorkspaceToken, listWorkspaceTokens, revokeWorkspaceToken } from '@/server/integrations/workspace-tokens';
import { parseTokenScope, resolveTokenExpiresAt } from './resolve';
import {
  assertAllowedFlags,
  getBoolFlag,
  getStringFlag,
  requireStringFlag,
  TbError,
  type TbCommandContext,
  type TbCommandResult,
} from './types';

/** Handles local CLI management of workspace-wide OpenCode tokens (`tokens list|create|revoke`). */
export async function runTokensCommand(action: string | undefined, ctx: TbCommandContext): Promise<TbCommandResult> {
  if (ctx.remote) {
    throw new TbError('FORBIDDEN', '远程令牌不允许管理工作区全局令牌');
  }
  switch (action) {
    case 'list': {
      assertAllowedFlags(ctx.flags, []);
      const tokens = await listWorkspaceTokens(ctx.actor);
      return { command: 'tokens list', data: { tokens }, summary: `共 ${tokens.length} 个工作区全局令牌` };
    }
    case 'create': {
      assertAllowedFlags(ctx.flags, ['name', 'scope', 'allow-comments', 'expires-in-days', 'expires-at']);
      const name = requireStringFlag(ctx.flags, 'name');
      const scope = parseTokenScope(getStringFlag(ctx.flags, 'scope'));
      const allowComments = getBoolFlag(ctx.flags, 'allow-comments');
      const expiresAt = resolveTokenExpiresAt(ctx.flags);
      const token = await issueWorkspaceToken(ctx.actor, { name, expiresAt, allowComments, scope });
      const scopeLabel = scope === 'read_write' ? '读写令牌' : '仅读令牌';
      return {
        command: 'tokens create',
        data: { token },
        summary: `已签发工作区全局${scopeLabel} ${name} (${token.id})，一次性令牌（仅显示一次）：${token.secret}`,
      };
    }
    case 'revoke': {
      assertAllowedFlags(ctx.flags, ['id']);
      const tokenId = requireStringFlag(ctx.flags, 'id');
      await revokeWorkspaceToken(ctx.actor, tokenId);
      return { command: 'tokens revoke', data: { revokedId: tokenId }, summary: `已吊销工作区全局令牌 ${tokenId}` };
    }
    default:
      throw new TbError('INVALID_INPUT', `不支持的 tokens 子命令：${action ?? '(空)'}（支持 list | create | revoke）`);
  }
}
